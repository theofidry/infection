import { expect, test } from "vitest";
import { classificationKind } from "./classifications.ts";

test.each([
    ["actionable — tests", "actionable"],
    ["actionable — subject", "actionable"],
    ["non-actionable — already tested", "non-actionable"],
    ["non-actionable — equivalent", "non-actionable"],
    ["non-actionable — redundant", "non-actionable"],
    ["non-actionable — irrelevant or arid", "non-actionable"],
    ["non-actionable — ignored", "non-actionable"],
    ["cannot determine", "unresolved"],
    ["", null],
    ["unknown", null],
] as const)("classifies %j as %j", (value, kind) => {
    expect(classificationKind(value)).toBe(kind);
});
