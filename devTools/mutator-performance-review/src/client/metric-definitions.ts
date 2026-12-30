import { NON_ACTIONABLE_CLASSIFICATIONS } from "../shared/classifications.ts";
import type { Metrics } from "../shared/types.ts";

function pct(x: number | null): string {
    return x === null ? "—" : `${(x * 100).toFixed(1)}%`;
}

/** The subcategory on its own, sentence-cased: "non-actionable — equivalent" → "Equivalent". */
function subcategoryLabel(classification: string): string {
    const subcategory = classification.replace(/^non-actionable — /, "");

    return subcategory.charAt(0).toUpperCase() + subcategory.slice(1);
}

/**
 * One line per card explaining what a reviewer is looking at — the denominator and what a high/low
 * value means — condensed from doc/mutator-evaluation-methodology.md's "Metrics" section, which remains the
 * source of truth if these drift. "Mutations" itself isn't repeated here: the total is already the
 * "Mutations" chip in the Overview section above, so this grid starts from what's evaluated.
 *
 * `group` splits the grid in two: "report" metrics are derived only from the raw report and can't
 * move no matter how a mutation gets classified; "review" metrics are derived from state.reviews
 * and change as classifications are added (see computeMetrics() — reviewedCount/actionable/
 * nonActionable/unresolved are the only fields fed by the reviews map). Answers "why didn't this
 * number move when I classified a mutation?" by construction rather than by a one-off explanation.
 */
export type MetricDefinition = {
    label: string;
    value: (m: Metrics) => string | number;
    description: string;
    /** The bare computation, in the same terms as computeMetrics() — kept short, no clauses. */
    formula: string;
    /** Plain-English definitions of the terms `formula` uses that aren't self-explanatory. */
    formulaLegend: string;
    group: "report" | "review";
    /**
     * "good"/"critical" colors the value like the native DetectionStatus good/bad classes elsewhere
     * (see BAD_STATUSES usage in renderObservations()) — reserved for a metric with a real target
     * (100%, here), not a general-purpose way to decorate any number.
     */
    valueStatus?: (m: Metrics) => "good" | "critical" | undefined;
    /**
     * Present when the metric can be charted per mutator on the Compare tab. Omitted for a metric
     * that only means something report-wide — a total that would rank mutators by how often they
     * fire rather than by how they behave.
     */
    compare?: {
        /** null leaves that mutator out of this chart: no denominator is not the same as zero. */
        value: (m: Metrics) => number | null;
        format: (value: number) => string;
        /** "percent" fixes the axis at 0–100%, so a bar length means the same thing in every rate chart. */
        axis: "percent" | "linear";
        /** Which end of the scale is the good one. Drives the chart's subtitle only, never the order. */
        better?: "higher" | "lower";
        /**
         * Replaces the card's description on the Compare tab. Set it when the chart plots something the
         * description does not describe — a different statistic, or a filtered subset of the mutators.
         */
        note?: string;
        /**
         * Mutators this chart leaves out because their value carries no comparison signal — a metric
         * already at its target has nothing to rank against. Only on the Compare tab: the Metrics tab's
         * card still counts them, because they are part of the figure.
         */
        omit?: {
            when: (value: number) => boolean;
            /** Describes what was left out, for the count under the chart: "48 mutators at 100%". */
            omitted: string;
            /** Describes what is left, for the chart's own heading: "Syntactic validity below 100%". */
            remaining: string;
        };
    };
};

export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
    {
        label: "Evaluated",
        value: (m) => m.evaluated,
        description:
            "Mutations Infection ran mutant evaluation for — excludes not covered, skipped, and ignored. " +
            "Informational only: there's no target value, just the denominator behind the metrics below.",
        formula: "count(mutations with ≥1 evaluated observation)",
        formulaLegend: "Excludes not covered, skipped, and ignored — statuses with no mutant process at all.",
        group: "report",
        compare: { value: (m) => m.evaluated, format: (v) => String(v), axis: "linear" },
    },
    {
        label: "Syntactic validity",
        value: (m) => pct(m.syntacticValidityRate),
        description:
            "Share of evaluated mutations that parsed without a syntax error. " +
            "Target 100% — anything lower usually means a mutator defect.",
        formula: "(Evaluated − Invalid) ÷ Evaluated",
        formulaLegend: "Invalid = evaluated mutations with a syntax-error observation.",
        group: "report",
        valueStatus: (m) =>
            m.syntacticValidityRate === null ? undefined : m.syntacticValidityRate === 1 ? "good" : "critical",
        compare: {
            value: (m) => m.syntacticValidityRate,
            format: pct,
            axis: "percent",
            better: "higher",
            note:
                "The mutators that produced a syntax error in at least one evaluated mutation, by the share of their " +
                "mutations that still parsed. Every bar here is a suspected mutator defect, and a shorter one is a bigger one.",
            // Validity is 100% for nearly every mutator, so charting them all is one short bar buried in
            // a wall of full ones. The chart is the exception report; the count of the rest is stated.
            omit: { when: (value) => value === 1, omitted: "at 100%", remaining: "below 100%" },
        },
    },
    {
        label: "Test workload",
        value: (m) => m.workload,
        description:
            "Total tests selected across evaluated mutations — the workload behind the runtime below. " +
            "Informational only: no target value, just context for interpreting Recorded runtime.",
        formula: "Σ tests selected",
        formulaLegend: "Summed over every evaluated observation.",
        group: "report",
        compare: {
            value: (m) => m.meanTestsSelected,
            format: (v) => v.toFixed(1),
            axis: "linear",
            note:
                "Mean tests per evaluated observation, not the total above — a total ranks mutators by how often " +
                "they fire, which is not a property of the mutator's behaviour.",
        },
    },
    {
        label: "Recorded runtime",
        value: (m) => `${m.runtime.toFixed(2)}s`,
        description:
            "Total decisive-process wall time across evaluated mutations. " +
            "Informational only: no target value — expected runtime scales with Test workload above.",
        formula: "Σ decisive-process runtime (seconds)",
        formulaLegend: "Summed over every evaluated observation.",
        group: "report",
        compare: {
            value: (m) => m.meanRuntimeSeconds,
            format: (v) => `${v.toFixed(3)}s`,
            axis: "linear",
            note:
                "Mean decisive-process runtime per timed observation, not the total above. Observations with no " +
                "recorded process are left out of the denominator rather than counted as instant.",
        },
    },
    {
        label: "Instability",
        value: (m) => pct(m.instabilityRate),
        description:
            "Share of repeatedly-evaluated mutations whose status changed across runs — a reliability check " +
            "on the run, not on the mutator. Target 0% — non-zero points to flaky tests or environment noise.",
        formula: "Unstable ÷ Repeated",
        formulaLegend:
            "Repeated = mutations evaluated ≥2 times. Unstable = of those, ones whose status differed " +
            "across observations.",
        group: "report",
        compare: {
            value: (m) => m.instabilityRate,
            format: pct,
            axis: "percent",
            better: "lower",
            note:
                "The mutators with at least one mutation whose status changed between runs, by the share of their " +
                "repeatedly-evaluated mutations that changed. Still a reliability check on the run, not on the mutator: a bar " +
                "points at a flaky test or environment noise, not at a defect in the mutator it names.",
            // The mirror of syntactic validity: a stable mutator is the expected case and every one of
            // them is a zero-length bar, so the chart is the exception report and the rest is a count.
            omit: { when: (value) => value === 0, omitted: "at 0%", remaining: "above 0%" },
        },
        valueStatus: (m) => (m.instabilityRate === null ? undefined : m.instabilityRate === 0 ? "good" : "critical"),
    },
    {
        label: "Actionability",
        value: (m) => pct(m.actionabilityRate),
        description:
            "Of classified mutations, the share that identify a specific, justified test or subject " +
            "improvement. Higher is better, though there's no universal threshold — it's set per project.",
        formula: "Actionable ÷ (Actionable + Non-actionable)",
        formulaLegend:
            "Counted from your review classifications; “cannot determine” reviews are excluded from both terms.",
        group: "review",
        compare: { value: (m) => m.actionabilityRate, format: pct, axis: "percent", better: "higher" },
    },
    {
        label: "Unresolved",
        value: (m) => pct(m.unresolvedProportion),
        description:
            "Share of reviewed mutations marked “cannot determine”. " +
            "Target as low as possible — high weakens confidence in the Actionability result above.",
        formula: "Cannot-determine ÷ (Actionable + Non-actionable + Cannot-determine)",
        formulaLegend: "Equivalent to cannot-determine ÷ all reviewed mutations.",
        group: "review",
        compare: { value: (m) => m.unresolvedProportion, format: pct, axis: "percent", better: "lower" },
    },
    // One card per non-actionable subcategory, generated from the classification list rather than
    // written out three times — the three differ only in which classification they count. The doc
    // reports them alongside the actionability rate because each points somewhere different: too many
    // equivalent mutations question the mutator's guards, redundant ones its overlap with another
    // mutator, irrelevant or arid ones the transformation itself.
    ...NON_ACTIONABLE_CLASSIFICATIONS.map(
        (classification): MetricDefinition => ({
            // "non-actionable — equivalent" → "Equivalent". The prefix is dropped because the card sits in
            // the review group directly under Actionability, where repeating it on all three says nothing.
            label: subcategoryLabel(classification.value),
            value: (m) => pct(m.nonActionableRates[classification.value]),
            description:
                `${classification.description} Reported as a share of classified mutations, on the same ` +
                "denominator as Actionability above — so the three subcategories and Actionability sum to 100%, and " +
                "the one to act on is whichever dominates rather than any single target value.",
            formula: `${subcategoryLabel(classification.value)} ÷ (Actionable + Non-actionable)`,
            formulaLegend:
                "Counted from your review classifications; “cannot determine” reviews are excluded from both " +
                "terms, exactly as in Actionability.",
            group: "review",
            compare: {
                value: (m) => m.nonActionableRates[classification.value],
                format: pct,
                axis: "percent",
                // Same reasoning as Instability: a mutator with none of this subcategory is the expected
                // case and charts as a zero-length bar, so the chart is the exception report.
                omit: { when: (value) => value === 0, omitted: "at 0%", remaining: "above 0%" },
            },
        }),
    ),
];
