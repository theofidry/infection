import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { Hono } from "hono";
import type { ReviewRecord } from "./shared/types.ts";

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

export function createApp(reportPath: string, reviewsPath: string) {
    const app = new Hono();

    app.onError((error, c) => {
        if (error instanceof SyntaxError) return c.text(`Reviews file is corrupt: ${error.message}`, 500);
        console.error(error);
        return c.text("Internal server error", 500);
    });

    app.get("/api/report", async (c) => {
        try {
            return c.body(await readFile(reportPath), 200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
        } catch (error) {
            if (isMissing(error)) return c.text(`Report not found at ${reportPath}`, 404);
            throw error;
        }
    });

    app.get("/api/reviews", async (c) => {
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

// Resolve overrides relative to the repository root, just like Infection's report paths.
export default createApp(
    resolve("../..", process.env.REPORT_PATH ?? "var/mutator-performance.jsonl"),
    resolve("../..", process.env.REVIEWS_PATH ?? "var/mutator-performance-reviews.json"),
);
