import { mkdir, readdir, stat, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Hono } from "hono";
import { parseJsonl } from "./shared/parse.ts";
import type { EvaluationRun, ReportEntry, ReviewRecord, RunDetails } from "./shared/types.ts";

type Reviews = Record<string, ReviewRecord>;

function isMissing(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readReviews(path: string): Promise<Reviews> {
    const text = await readFile(path, "utf8").catch((error) => {
        if (isMissing(error)) return "";
        throw error;
    });

    return text.trim() === "" ? {} : JSON.parse(text);
}

function serializeReviews(reviews: Reviews): string {
    return `${JSON.stringify(reviews, null, 2)}\n`;
}

// Rename within the same directory so a crash cannot leave a truncated reviews file.
async function writeReviews(path: string, reviews: Reviews): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    const tmpPath = `${path}.tmp-${crypto.randomUUID()}`;
    await writeFile(tmpPath, serializeReviews(reviews));
    await rename(tmpPath, path);
}

interface Paths {
    reportPath: string;
    reviewsPath: string;
}

async function readRuns(directory: string) {
    const manifest = await readFile(resolve(directory, "runs.jsonl"), "utf8");
    const { records, errors } = parseJsonl<EvaluationRun>(manifest);
    for (const { series: key } of records) {
        if (typeof key !== "string" || !/^[\w-]+\/[\w-]+\/[\w-]+$/.test(key)) {
            throw new SyntaxError("Expected project/testFramework/mutator in runs.jsonl");
        }
    }
    if (errors.length) throw new SyntaxError(errors[0]);
    return records;
}

function seriesKeys(runs: EvaluationRun[]): string[] {
    return [...new Set(runs.map((run) => run.series))];
}

async function readMetadata<T>(path: string): Promise<T | undefined> {
    try {
        return JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
        if (isMissing(error) || error instanceof SyntaxError) return undefined;
        throw error;
    }
}

async function runDetails(directory: string, run: EvaluationRun): Promise<RunDetails> {
    const [projectName] = run.series.split("/");
    const [settings, project, configuration] = await Promise.all([
        readMetadata<RunDetails["settings"]>(resolve(directory, "settings.json")),
        readMetadata<RunDetails["project"]>(resolve(directory, `${projectName}.json`)),
        readMetadata<RunDetails["configuration"]>(resolve(directory, run.series, "infection.json")),
    ]);
    return { run, settings, project, configuration };
}

async function entries(directory: string) {
    return readdir(directory, { withFileTypes: true }).catch((error) => {
        if (isMissing(error)) return [];
        throw error;
    });
}

async function listReports(directory: string): Promise<ReportEntry[]> {
    const reports: ReportEntry[] = [];
    for (const entry of await entries(directory)) {
        const name = entry.name;
        const path = resolve(directory, name);
        if (entry.isFile() && name.endsWith(".jsonl")) {
            reports.push({ name, modified: (await stat(path)).mtimeMs });
        } else if (entry.isDirectory()) {
            try {
                const modified = (await stat(resolve(path, "runs.jsonl"))).mtimeMs;
                const runs = await readRuns(path);
                const rounds = new Set(runs.map((run) => run.round)).size;
                reports.push({ name, modified, series: seriesKeys(runs), rounds });
            } catch (error) {
                if (isMissing(error)) continue;
                if (!(error instanceof SyntaxError)) throw error;
                reports.push({ name, modified: 0, error: "Invalid evaluation manifest" });
            }
        }
    }
    return reports.sort((a, b) => b.modified - a.modified);
}

async function findReport(directory: string, name: string | undefined) {
    const entry = (await entries(directory)).find((entry) => entry.name === name);
    if (!entry) return;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return { evaluationPath: path };
    if (entry.isFile() && path.endsWith(".jsonl"))
        return { reportPath: path, reviewsPath: path.replace(/\.jsonl$/, "-reviews.json") };
}

export function createApp(source: string | Paths | { evaluationPath: string }) {
    const app = new Hono<{ Variables: { paths: Paths } }>();

    if (typeof source === "string") app.get("/api/reports", async (c) => c.json(await listReports(source)));

    app.use("/api/*", async (c, next) => {
        const report = typeof source === "string" ? await findReport(source, c.req.query("report")) : source;
        if (!report) return c.text("Report not found", 404);
        if (!("evaluationPath" in report)) {
            if (c.req.path === "/api/evaluation") return c.json(null);
            if (c.req.query("series") !== undefined) return c.text("No evaluation configured", 400);
            c.set("paths", report);
        } else {
            const { evaluationPath } = report;
            let runs: EvaluationRun[];
            try {
                runs = await readRuns(evaluationPath);
            } catch (error) {
                if (isMissing(error)) return c.text("Evaluation manifest runs.jsonl not found", 404);
                if (error instanceof SyntaxError) return c.text(`Invalid evaluation manifest: ${error.message}`, 500);
                throw error;
            }
            if (c.req.path === "/api/evaluation") return c.json(seriesKeys(runs));
            const key = c.req.query("series");
            if (!key || !runs.some((run) => run.series === key)) return c.text("Unknown evaluation series", 404);
            if (c.req.path === "/api/run" && c.req.method === "GET") {
                const id = c.req.query("runId");
                const run = runs.find((run) => run.series === key && run.runId === id);
                if (!id || !run) return c.text("Unknown evaluation run", 404);
                return c.json(await runDetails(evaluationPath, run));
            }
            c.set("paths", {
                reportPath: resolve(evaluationPath, key, "observations.jsonl"),
                reviewsPath: resolve(evaluationPath, key, "reviews.json"),
            });
        }
        await next();
    });

    app.onError((error, c) => {
        if (error instanceof SyntaxError) return c.text(`Reviews file is corrupt: ${error.message}`, 500);
        console.error(error);
        return c.text("Internal server error", 500);
    });

    app.get("/api/report", async (c) => {
        const { reportPath } = c.get("paths");
        try {
            return c.body(await readFile(reportPath), 200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
        } catch (error) {
            if (isMissing(error)) return c.text(`Report not found at ${reportPath}`, 404);
            throw error;
        }
    });

    app.get("/api/reviews", async (c) => {
        const { reviewsPath } = c.get("paths");
        return c.body(serializeReviews(await readReviews(reviewsPath)), 200, {
            "Content-Type": "application/json; charset=utf-8",
        });
    });

    app.post("/api/reviews", async (c) => {
        let record: unknown;
        try {
            record = await c.req.json();
        } catch {
            return c.text("Invalid JSON body", 400);
        }

        if (
            typeof record !== "object" ||
            record === null ||
            !("mutationId" in record) ||
            typeof record.mutationId !== "string" ||
            record.mutationId === ""
        ) {
            return c.text("Expected an object with a non-empty string mutationId", 400);
        }

        const { reviewsPath } = c.get("paths");
        const reviews = await readReviews(reviewsPath);
        const review = record as ReviewRecord;
        if (review.classification === "") {
            delete reviews[review.mutationId];
        } else {
            reviews[review.mutationId] = review;
        }
        await writeReviews(reviewsPath, reviews);

        return c.body(null, 204);
    });

    return app;
}

export default createApp(resolve("var/reports"));
