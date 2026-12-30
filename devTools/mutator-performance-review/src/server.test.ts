import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "vitest";
import { createApp } from "./server.ts";

let dir: string;
let reportPath: string;
let reviewsPath: string;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mutator-performance-review-"));
    reportPath = join(dir, "report.jsonl");
    reviewsPath = join(dir, "reviews.json");
    app = createApp(reportPath, reviewsPath);

    return () => rm(dir, { recursive: true, force: true });
});

function postReview(body: unknown) {
    return app.request("/api/reviews", { method: "POST", body: JSON.stringify(body) });
}

test("GET /api/report returns 404 with a helpful message when the report file does not exist", async () => {
    const response = await app.request("/api/report");

    assert.equal(response.status, 404);
    assert.ok((await response.text()).includes("report.jsonl"));
});

test("GET /api/report returns the raw file bytes unmodified", async () => {
    await writeFile(reportPath, '{"a":1}\n{"a":2}\n');

    const response = await app.request("/api/report");

    assert.equal(response.status, 200);
    assert.equal(await response.text(), '{"a":1}\n{"a":2}\n');
});

test("GET /api/reviews returns an empty JSON object when no reviews have been written yet", async () => {
    const response = await app.request("/api/reviews");

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.deepEqual(JSON.parse(await response.text()), {});
});

test("POST /api/reviews creates the file (and its parent directory) and stores one entry per mutation id", async () => {
    reviewsPath = join(dir, "nested", "reviews.json");
    app = createApp(reportPath, reviewsPath);

    const first = await postReview({ mutationId: "m1", classification: "actionable — tests" });
    const second = await postReview({ mutationId: "m2", classification: "cannot determine" });

    assert.equal(first.status, 204);
    assert.equal(second.status, 204);

    const stored = JSON.parse(await readFile(reviewsPath, "utf8"));
    assert.deepEqual(stored, {
        m1: { mutationId: "m1", classification: "actionable — tests" },
        m2: { mutationId: "m2", classification: "cannot determine" },
    });
});

test("POST /api/reviews replaces (does not duplicate) the entry for an already-reviewed mutation", async () => {
    await postReview({ mutationId: "m1", classification: "actionable — tests", rationale: "first pass" });
    await postReview({ mutationId: "m1", classification: "cannot determine", rationale: "changed my mind" });

    const stored = JSON.parse(await readFile(reviewsPath, "utf8"));
    assert.deepEqual(Object.keys(stored), ["m1"]);
    assert.equal(stored.m1.classification, "cannot determine");
    assert.equal(stored.m1.rationale, "changed my mind");
});

test("POST /api/reviews leaves other mutations' reviews untouched when one is updated", async () => {
    await postReview({ mutationId: "m1", classification: "actionable — tests" });
    await postReview({ mutationId: "m2", classification: "non-actionable — equivalent" });
    await postReview({ mutationId: "m1", classification: "non-actionable — redundant" });

    const stored = JSON.parse(await readFile(reviewsPath, "utf8"));
    assert.equal(stored.m1.classification, "non-actionable — redundant");
    assert.equal(stored.m2.classification, "non-actionable — equivalent");
});

test("POST /api/reviews removes the entry when posted with an empty classification (un-reviewing)", async () => {
    await postReview({ mutationId: "m1", classification: "actionable — tests" });
    await postReview({ mutationId: "m2", classification: "non-actionable — equivalent" });
    await postReview({ mutationId: "m1", classification: "", rationale: "leftover notes, still not classified" });

    const stored = JSON.parse(await readFile(reviewsPath, "utf8"));
    assert.deepEqual(Object.keys(stored), ["m2"]);
});

test("POST /api/reviews un-reviewing a mutation with no stored review is a harmless no-op", async () => {
    const response = await postReview({ mutationId: "m1", classification: "" });

    assert.equal(response.status, 204);
    assert.deepEqual(JSON.parse(await readFile(reviewsPath, "utf8")), {});
});

test("POST /api/reviews does not leave a temp file behind after a successful write", async () => {
    await postReview({ mutationId: "m1", classification: "actionable — tests" });

    const entries = await readdir(dir);
    assert.deepEqual(entries, ["reviews.json"]);
});

test("POST /api/reviews rejects a record without a mutationId", async () => {
    const response = await postReview({ classification: "actionable — tests" });

    assert.equal(response.status, 400);
});

test("POST /api/reviews rejects a non-JSON body", async () => {
    const response = await app.request("/api/reviews", { method: "POST", body: "not json" });

    assert.equal(response.status, 400);
});

test("GET /api/reviews reports an error for a corrupt reviews file", async () => {
    await writeFile(reviewsPath, "not json");

    const response = await app.request("/api/reviews");

    assert.equal(response.status, 500);
});

test("POST /api/reviews refuses to overwrite a corrupt reviews file", async () => {
    await writeFile(reviewsPath, "not json");

    const response = await postReview({ mutationId: "m1", classification: "actionable — tests" });

    assert.equal(response.status, 500);
    assert.equal(await readFile(reviewsPath, "utf8"), "not json"); // untouched, not clobbered with just the new record
});

test("rejects unsupported methods", async () => {
    const response = await app.request("/api/reviews", { method: "PUT" });

    assert.equal(response.status, 404);
});
