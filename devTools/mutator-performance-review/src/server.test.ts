import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test, vi } from "vitest";

let createApp: typeof import("./server.ts").createApp;

let dir: string;
let reportPath: string;
let reviewsPath: string;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
    // Load the server inside the test so Stryker can attribute startup failures to the active mutant.
    ({ createApp } = await import("./server.ts"));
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

test.each([null, 1, { classification: "actionable — tests" }, { mutationId: 1 }, { mutationId: "" }])(
    "POST /api/reviews rejects %j without changing the file",
    async (body) => {
        await writeFile(reviewsPath, "{}");

        const response = await postReview(body);

        assert.equal(response.status, 400);
        assert.equal(await response.text(), "Expected an object with a non-empty string mutationId");
        assert.equal(await readFile(reviewsPath, "utf8"), "{}");
    },
);

test("POST /api/reviews rejects a non-JSON body", async () => {
    const response = await app.request("/api/reviews", { method: "POST", body: "not json" });

    assert.equal(response.status, 400);
    assert.equal(await response.text(), "Invalid JSON body");
});

test.each(["GET", "POST"])("%s /api/reviews reports corruption and preserves the file", async (method) => {
    await writeFile(reviewsPath, "not json");
    const body =
        method === "POST" ? JSON.stringify({ mutationId: "m1", classification: "actionable — tests" }) : undefined;

    const response = await app.request("/api/reviews", { method, body });

    assert.equal(response.status, 500);
    assert.match(await response.text(), /^Reviews file is corrupt:/);
    assert.equal(await readFile(reviewsPath, "utf8"), "not json");
});

test("rejects unsupported methods", async () => {
    const response = await app.request("/api/reviews", { method: "PUT" });

    assert.equal(response.status, 404);
});

test("whitespace-only reviews files can receive their first classification", async () => {
    await writeFile(reviewsPath, "  \n");
    const record = { mutationId: "m1", classification: "cannot determine" };

    const response = await postReview(record);

    assert.equal(response.status, 204);
    const saved = await app.request("/api/reviews");
    assert.deepEqual(await saved.json(), { m1: record });
});

test.each(["/api/report", "/api/reviews"])(
    "%s logs unexpected read failures without exposing filesystem details",
    async (route) => {
        await writeFile(reportPath, "");
        const invalidPath = join(reportPath, "child");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        try {
            const response = await createApp(invalidPath, invalidPath).request(route);

            assert.equal(response.status, 500);
            assert.equal(await response.text(), "Internal server error");
            assert.equal(log.mock.calls[0][0].code, "ENOTDIR");
        } finally {
            log.mockRestore();
        }
    },
);
