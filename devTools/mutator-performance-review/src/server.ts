import { mkdir, readdir, stat, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Hono } from "hono";
import { parseJsonl } from "./shared/parse.ts";
import type { ReportEntry, ReviewRecord } from "./shared/types.ts";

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

async function pilotSummary(directory: string) {
    const manifest = await readFile(resolve(directory, "runs.jsonl"), "utf8");
    const { records, errors } = parseJsonl<{ series?: unknown; round?: number }>(manifest);
    const series = new Set<string>();
    for (const { series: key } of records) {
        if (typeof key !== "string" || !/^[\w-]+\/[\w-]+\/[\w-]+$/.test(key)) {
            throw new SyntaxError("Expected project/testFramework/mutator in runs.jsonl");
        }
        series.add(key);
    }
    if (errors.length) throw new SyntaxError(errors[0]);
    return { series: [...series], rounds: new Set(records.map((record) => record.round)).size };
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
                reports.push({ name, modified, ...(await pilotSummary(path)) });
            } catch (error) {
                if (isMissing(error)) continue;
                if (!(error instanceof SyntaxError)) throw error;
                reports.push({ name, modified: 0, error: "Invalid pilot manifest" });
            }
        }
    }
    return reports.sort((a, b) => b.modified - a.modified);
}

async function findReport(directory: string, name: string | undefined) {
    const entry = (await entries(directory)).find((entry) => entry.name === name);
    if (!entry) return;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return { pilotPath: path };
    if (entry.isFile() && path.endsWith(".jsonl"))
        return { reportPath: path, reviewsPath: path.replace(/\.jsonl$/, "-reviews.json") };
}

export function createApp(source: string | Paths | { pilotPath: string }) {
    const app = new Hono<{ Variables: { paths: Paths } }>();

    if (typeof source === "string") app.get("/api/reports", async (c) => c.json(await listReports(source)));

    app.use("/api/*", async (c, next) => {
        const report = typeof source === "string" ? await findReport(source, c.req.query("report")) : source;
        if (!report) return c.text("Report not found", 404);
        if (!("pilotPath" in report)) {
            if (c.req.path === "/api/pilot") return c.json(null);
            if (c.req.query("series") !== undefined) return c.text("No pilot configured", 400);
            c.set("paths", report);
        } else {
            const { pilotPath } = report;
            let series: string[];
            try {
                series = (await pilotSummary(pilotPath)).series;
            } catch (error) {
                if (isMissing(error)) return c.text("Pilot runs.jsonl not found", 404);
                if (error instanceof SyntaxError) return c.text(`Invalid pilot manifest: ${error.message}`, 500);
                throw error;
            }
            if (c.req.path === "/api/pilot") return c.json(series);
            const key = c.req.query("series");
            if (!key || !series.includes(key)) return c.text("Unknown pilot series", 404);
            c.set("paths", {
                reportPath: resolve(pilotPath, key, "observations.jsonl"),
                reviewsPath: resolve(pilotPath, key, "reviews.json"),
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
