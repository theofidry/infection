import { test } from "vitest";
import assert from "node:assert/strict";
import { filterByMutator, indexMutations, parseJsonl, parseReviewsJson, summariseMutators } from "./parse.ts";
import type { ObservationRecord, ReviewRecord } from "./types.ts";

test("parseJsonl skips blank lines and reports malformed ones with their line number", () => {
    const { records, errors } = parseJsonl<{ a: number }>('{"a":1}\n\nnot json\n{"a":2}\n');

    assert.deepEqual(records, [{ a: 1 }, { a: 2 }]);
    assert.equal(errors.length, 1);
    assert.ok(errors[0].startsWith("Line 3:"), errors[0]);
});

test.each(["[1,2,3]", '"a string"', "null", "42"])("parseJsonl rejects %s", (input) => {
    const { records, errors } = parseJsonl(input);

    assert.deepEqual(records, []);
    assert.deepEqual(errors, ["Line 1: expected a JSON object"]);
});

function observation(overrides: Partial<ObservationRecord> = {}): ObservationRecord {
    return {
        runId: "run-1",
        mutation: {
            id: "m1",
            mutatorName: "Plus",
            mutatorClass: "Infection\\Mutator\\Arithmetic\\Plus",
            source: { file: "src/Example.php", startLine: 1, endLine: 1 },
            diff: "- a;\n+ b;",
        },
        tests: [],
        detectionStatus: "escaped",
        decisiveProcess: null,
        ...overrides,
    };
}

test("indexMutations groups repeated observations of the same mutation", () => {
    const first = observation();
    const second = observation({ runId: "run-2", detectionStatus: "killed by tests" });

    const { mutations, order, runIds, warnings } = indexMutations([first, second]);

    assert.deepEqual(order, ["m1"]);
    assert.equal(mutations.get("m1")?.observations.length, 2);
    assert.equal(runIds.size, 2);
    assert.deepEqual(warnings, []);
});

test.each([{ diff: "different diff" }, { mutatorName: "Minus" }])(
    "indexMutations keeps the first metadata when a later record changes %j",
    (changes) => {
        const first = observation();
        const second = observation({ runId: "run-2", mutation: { ...first.mutation, ...changes } });

        const { mutations, warnings } = indexMutations([first, second]);

        assert.deepEqual(mutations.get("m1")?.meta, first.mutation);
        assert.equal(mutations.get("m1")?.observations.length, 2);
        assert.equal(warnings.length, 1);
        assert.ok(warnings[0].includes("m1"));
    },
);

test.each([
    ['{"mutation":{"id":"m1"}}', "missing runId or mutation"],
    ['{"runId":"","mutation":{"id":"m1"}}', "missing runId or mutation"],
    ['{"runId":"r","mutation":null}', "missing runId or mutation"],
    ['{"runId":"r"}', "missing runId or mutation"],
    ['{"runId":"r","mutation":{}}', "no mutation id"],
    ['{"runId":"r","mutation":{"id":""}}', "no mutation id"],
])("indexMutations skips %s", (input, message) => {
    const { records } = parseJsonl<ObservationRecord>(input);

    const { mutations, warnings } = indexMutations(records);

    assert.equal(mutations.size, 0);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(message));
});

test("indexMutations defaults missing observation data", () => {
    const record = observation({ tests: undefined, decisiveProcess: undefined });

    const { mutations } = indexMutations([record]);

    const mutation = mutations.get("m1");
    assert.ok(mutation);
    assert.deepEqual(mutation.observations[0].tests, []);
    assert.equal(mutation.observations[0].decisiveProcess, null);
});

test.each(["", "  ", "{}", '{"m1":"invalid"}', '{"m1":null}'])("parseReviewsJson finds no reviews in %j", (input) => {
    const { reviews, error } = parseReviewsJson(input);

    assert.equal(error, null);
    assert.equal(reviews.size, 0);
});

test("parseReviewsJson reads a JSON object keyed by mutation id", () => {
    const record: ReviewRecord = {
        mutationId: "m1",
        reviewer: "a",
        classification: "cannot determine",
        rationale: "more context needed",
        proposedImprovement: null,
        uncertainty: null,
    };

    const { reviews, error } = parseReviewsJson(JSON.stringify({ m1: record }));

    assert.equal(error, null);
    assert.equal(reviews.size, 1);
    assert.deepEqual(reviews.get("m1"), record);
});

test.each([
    ["not json", "not valid JSON"],
    ["[1,2,3]", "JSON object"],
    ["null", "JSON object"],
    ["42", "JSON object"],
])("parseReviewsJson reports a file error for %s", (input, message) => {
    const { reviews, error } = parseReviewsJson(input);

    assert.equal(reviews.size, 0);
    assert.ok(error?.includes(message), error ?? "no error");
});

function mutatorIndex() {
    return indexMutations([
        observation({ mutation: { ...observation().mutation, id: "m1", mutatorName: "Plus" } }),
        observation({ runId: "run-2", mutation: { ...observation().mutation, id: "m1", mutatorName: "Plus" } }),
        observation({ mutation: { ...observation().mutation, id: "m2", mutatorName: "TrueValue" } }),
        observation({ mutation: { ...observation().mutation, id: "m3", mutatorName: "Plus" } }),
    ]).mutations;
}

test("summariseMutators counts mutations, not observations, and sorts by name", () => {
    assert.deepEqual(summariseMutators(mutatorIndex()), [
        { name: "Plus", mutationCount: 2 },
        { name: "TrueValue", mutationCount: 1 },
    ]);
});

test("summariseMutators groups a report with no recorded mutator name under an empty name", () => {
    const { records } = parseJsonl<ObservationRecord>('{"runId":"r","mutation":{"id":"m1"}}');

    const { mutations } = indexMutations(records);

    assert.deepEqual(summariseMutators(mutations), [{ name: "", mutationCount: 1 }]);
    assert.deepEqual([...filterByMutator(mutations, "").keys()], ["m1"]);
});

test.each([
    { name: "Plus", ids: ["m1", "m3"], observations: [2, 1] },
    { name: "TrueValue", ids: ["m2"], observations: [1] },
    { name: "Absent", ids: [], observations: [] },
])("filterByMutator preserves observations for $name", ({ name, ids, observations }) => {
    const mutations = mutatorIndex();

    const filtered = filterByMutator(mutations, name);

    assert.deepEqual([...filtered.keys()], ids);
    assert.deepEqual(
        [...filtered.values()].map((mutation) => mutation.observations.length),
        observations,
    );
});
