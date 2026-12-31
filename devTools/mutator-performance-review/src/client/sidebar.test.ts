import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { indexMutations, parseJsonl, parseReviewsJson } from "../shared/parse.ts";
import type { ObservationRecord } from "../shared/types.ts";
import { selectSidebar } from "./sidebar.ts";

const sample = readFileSync(new URL("../../testdata/sample-report.jsonl", import.meta.url), "utf8");
const { mutations } = indexMutations(parseJsonl<ObservationRecord>(sample).records);
const { reviews } = parseReviewsJson(
    JSON.stringify({
        "mutation-2": { classification: "actionable — tests" },
        "mutation-1": { classification: "unknown" },
        stale: { classification: "cannot determine" },
    }),
);

test.each([
    { status: "unreviewed", query: "", expected: ["Plus", "FalseValue"] },
    { status: "reviewed", query: "", expected: ["TrueValue"] },
    { status: "unstable", query: "", expected: ["Plus"] },
    { status: "unstable", query: "other.php", expected: [] },
    { status: "all", query: "other.php", expected: ["TrueValue"] },
    { status: "all", query: "  faLSeValue ", expected: ["FalseValue"] },
    { status: "all", query: "MUTATION-1", expected: ["Plus"] },
])("filters $status mutations by '$query'", ({ status, query, expected }) => {
    const { visible, reviewedCount } = selectSidebar(mutations, reviews, query, status);

    expect(visible.map(({ meta }) => meta.mutatorName)).toEqual(expected);
    expect(reviewedCount).toBe(1);
});

test("sidebar flags reviews and changes in detection status independently", () => {
    const { visible } = selectSidebar(mutations, reviews, "", "all");

    expect(visible.map(({ id, reviewed, unstable }) => ({ id, reviewed, unstable }))).toEqual([
        { id: "mutation-1", reviewed: false, unstable: true },
        { id: "mutation-2", reviewed: true, unstable: false },
        { id: "mutation-3", reviewed: false, unstable: false },
    ]);
});
