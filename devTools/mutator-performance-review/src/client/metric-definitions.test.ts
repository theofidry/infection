import { assert, expect, test } from "vitest";
import { computeMetrics } from "../shared/metrics.ts";
import type { Metrics } from "../shared/types.ts";
import { METRIC_DEFINITIONS } from "./metric-definitions.ts";

const empty = computeMetrics(new Map(), new Map());

const metrics: Metrics = {
    ...empty,
    evaluated: 3,
    syntacticValidityRate: 2 / 3,
    workload: 10,
    meanTestsSelected: 10 / 3,
    runtime: 1.234,
    meanRuntimeSeconds: 0.617,
    instabilityRate: 0.5,
    actionabilityRate: 0.4,
    unresolvedProportion: 1 / 6,
    nonActionableRates: {
        "non-actionable — equivalent": 0.1,
        "non-actionable — redundant": 0.15,
        "non-actionable — already tested": 0.05,
        "non-actionable — irrelevant or arid": 0.25,
        "non-actionable — ignored": 0.05,
    },
};

test.each([
    ["report", "Evaluated", 3, "3"],
    ["report", "Syntactic validity", "66.7%", "66.7%"],
    ["report", "Test workload", 10, "3.3"],
    ["report", "Recorded runtime", "1.23s", "0.617s"],
    ["report", "Instability", "50.0%", "50.0%"],
    ["review", "Actionability", "40.0%", "40.0%"],
    ["review", "Unresolved", "16.7%", "16.7%"],
    ["review", "Equivalent", "10.0%", "10.0%"],
    ["review", "Redundant", "15.0%", "15.0%"],
    ["review", "Already tested", "5.0%", "5.0%"],
    ["review", "Irrelevant or arid", "25.0%", "25.0%"],
    ["review", "Ignored", "5.0%", "5.0%"],
] as const)("%s metric %s formats its card and comparison values", (group, label, card, bar) => {
    const definition = METRIC_DEFINITIONS.find((item) => item.label === label);
    assert.isDefined(definition);
    assert.isDefined(definition.compare);

    const value = definition.value(metrics);
    const measured = definition.compare.value(metrics);

    expect(definition.group).toBe(group);
    expect(value).toBe(card);
    assert.isNotNull(measured);
    expect(definition.compare.format(measured)).toBe(bar);
    expect(definition.compare.omit?.when(measured)).not.toBe(true);
});

test.each(METRIC_DEFINITIONS)("$label has no status without data", (definition) => {
    const status = definition.valueStatus?.(empty);

    expect(status).toBeUndefined();
});

test.each(METRIC_DEFINITIONS.filter(({ compare }) => compare?.axis === "percent"))(
    "$label distinguishes missing rates from measured zeroes",
    ({ value, compare }) => {
        const card = value(empty);
        const measured = compare?.value(empty);

        expect(card).toBe("—");
        expect(measured).toBeNull();
        expect(compare?.format(0)).toBe("0.0%");
    },
);

test.each([
    ["Syntactic validity", "syntacticValidityRate", 1, 0.99999],
    ["Instability", "instabilityRate", 0, 0.00001],
] as const)("%s evaluates the exact target before rounding", (label, rate, target, missed) => {
    const definition = METRIC_DEFINITIONS.find((item) => item.label === label);
    const atTarget = { ...empty, [rate]: target };
    const nearTarget = { ...empty, [rate]: missed };

    expect(definition?.value(atTarget)).toBe(definition?.value(nearTarget));
    expect(definition?.valueStatus?.(atTarget)).toBe("good");
    expect(definition?.valueStatus?.(nearTarget)).toBe("critical");
    expect(definition?.compare?.omit?.when(target)).toBe(true);
    expect(definition?.compare?.omit?.when(missed)).toBe(false);
});
