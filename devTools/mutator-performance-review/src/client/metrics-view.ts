import { computeMetrics, computeMutatorMetrics, NOT_EVALUATED, STATUS, summariseSpread } from "../shared/metrics.ts";
import { METRIC_DEFINITIONS, type MetricDefinition } from "./metric-definitions.ts";
import type { IndexedMutation, Metrics, MutatorMetrics, ReviewRecord, Spread } from "../shared/types.ts";
import { el, renderReviewProgress } from "./dom.ts";
import {
    ArcElement,
    BarController,
    BarElement,
    CategoryScale,
    Chart,
    DoughnutController,
    LinearScale,
    Tooltip,
} from "chart.js";

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, LinearScale, Tooltip);

/**
 * The native statuses for which Infection actually starts a mutant process — the complement of
 * NOT_EVALUATED. Shown as the detection-status donut in the Metrics tab (see renderStatusChart()),
 * in this fixed order so a status keeps the same ring position across reports.
 */
const EVALUATED_STATUS_ORDER: readonly string[] = [
    STATUS.KILLED_BY_TESTS,
    STATUS.KILLED_BY_STATIC_ANALYSIS,
    STATUS.ESCAPED,
    STATUS.ERROR,
    STATUS.TIMED_OUT,
    STATUS.SYNTAX_ERROR,
];

/** Fixed display order for the "Non-evaluated mutations" card (see renderStatusChart()), roughly by how often each turns up in practice. */
const NOT_EVALUATED_STATUS_ORDER: readonly string[] = [STATUS.NOT_COVERED, STATUS.SKIPPED, STATUS.IGNORED];

/** Resolves a CSS custom property because Canvas 2D does not understand `var()`. */
function token(name: string): string {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Resolves a status's declared `--status-N` custom property (see tokens.css). */
function statusColor(status: string): string {
    return token(`--status-${EVALUATED_STATUS_ORDER.indexOf(status) + 1}`);
}

let statusChart: Chart<"doughnut"> | undefined;

function renderChips(container: HTMLElement, chips: [string, number][]): void {
    for (const [label, count] of chips) {
        const chip = document.createElement("span");
        chip.className = "chip";
        const value = document.createElement("b");
        value.textContent = String(count);
        chip.append(label, ": ", value);
        container.appendChild(chip);
    }
}

function renderStats(mutations: ReadonlyMap<string, IndexedMutation>): void {
    const stats = el("stats");
    stats.innerHTML = "";

    const counts: Record<string, number> = Object.create(null);
    // Only count runs that contributed observations to the selected scope.
    const runIds = new Set<string>();
    for (const { observations } of mutations.values()) {
        for (const o of observations) {
            counts[o.detectionStatus] = (counts[o.detectionStatus] ?? 0) + 1;
            runIds.add(o.runId);
        }
    }

    const chips: [string, number][] = [
        ["Runs", runIds.size],
        ["Mutations", mutations.size],
    ];
    // Evaluated statuses get the donut below, NOT_EVALUATED ones get their own "Non-evaluated
    // mutations" card (both in renderStatusChart()) — a chip here is the fallback for a status this
    // UI doesn't recognize as either, so a future native status still shows up somewhere.
    for (const [status, count] of Object.entries(counts).sort()) {
        if (!EVALUATED_STATUS_ORDER.includes(status) && !NOT_EVALUATED.has(status)) {
            chips.push([status, count]);
        }
    }

    renderChips(stats, chips);
    renderStatusChart(counts);
}

/** Draws the observation total in the doughnut's hole — Chart.js has no built-in for this. */
function drawObservationTotal(chart: Chart, total: number): void {
    const {
        ctx,
        chartArea: { left, right, top, bottom },
    } = chart;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;

    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = token("--text");
    ctx.font = token("--chart-font-total");
    ctx.fillText(String(total), cx, cy - 12);
    ctx.fillStyle = token("--text-muted");
    ctx.font = token("--chart-font-label");
    ctx.fillText("OBSERVATIONS", cx, cy + 16);
    ctx.restore();
}

/**
 * The detection-status donut: whole = evaluated observations, one segment per native status. This
 * counts observations, not mutations, so it can exceed the "Evaluated" metric card below (a rerun
 * of the same mutation counts again here — that's the point, since a status change between reruns
 * is exactly what the Instability metric is measuring).
 */
function renderStatusChart(counts: Record<string, number>): void {
    const wrap = el("status-breakdown");
    wrap.innerHTML = "";

    // Emptying the wrapper drops the canvas but not the Chart bound to it; scoping to a mutator
    // with no evaluated observation would otherwise leak the previous scope's chart instance.
    statusChart?.destroy();
    statusChart = undefined;

    const segments = EVALUATED_STATUS_ORDER.map((status) => ({ status, count: counts[status] ?? 0 })).filter(
        (s) => s.count > 0,
    );
    const total = segments.reduce((sum, s) => sum + s.count, 0);

    if (total > 0) {
        const colors = segments.map((s) => statusColor(s.status));

        const donutBox = document.createElement("div");
        donutBox.className = "donut-box";
        const canvas = document.createElement("canvas");
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${total} evaluated observations. Counts by status follow.`);
        canvas.width = 180;
        canvas.height = 180;
        donutBox.appendChild(canvas);

        const legend = document.createElement("ul");
        legend.className = "donut-legend";
        for (const [i, { status, count }] of segments.entries()) {
            const p = (count / total) * 100;
            const li = document.createElement("li");
            const swatch = document.createElement("span");
            swatch.className = "swatch";
            swatch.style.background = colors[i];
            const name = document.createElement("span");
            name.className = "status-name";
            name.textContent = status;
            const value = document.createElement("span");
            value.className = "status-value";
            value.textContent = `${count} (${p.toFixed(1)}%)`;
            li.append(swatch, name, value);
            legend.appendChild(li);
        }

        wrap.append(donutBox, legend);

        statusChart = new Chart<"doughnut">(canvas, {
            type: "doughnut",
            data: {
                labels: segments.map((s) => s.status),
                datasets: [
                    {
                        data: segments.map((s) => s.count),
                        backgroundColor: colors,
                        borderWidth: 0,
                        spacing: 2,
                    },
                ],
            },
            options: {
                animation: matchMedia("(prefers-reduced-motion: reduce)").matches ? false : {},
                responsive: false,
                cutout: "68%",
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (item) =>
                                `${item.label}: ${item.parsed} (${((item.parsed / total) * 100).toFixed(1)}%)`,
                        },
                    },
                },
            },
            plugins: [{ id: "centerText", afterDraw: (chart) => drawObservationTotal(chart, total) }],
        });
    }

    if (NOT_EVALUATED_STATUS_ORDER.some((status) => (counts[status] ?? 0) > 0)) {
        wrap.appendChild(buildNonEvaluatedCard(counts));
    }
}

/**
 * "Non-evaluated mutations": the NOT_EVALUATED statuses (not covered, skipped, ignored) get their
 * own card rather than chips or donut segments, because they're a different kind of thing from the
 * donut's statuses — Infection never started a mutant process for them at all, so there's no
 * detection outcome to review, just a reason none was attempted.
 */
function buildNonEvaluatedCard(counts: Record<string, number>): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "card non-evaluated-card";

    const heading = document.createElement("h3");
    heading.textContent = "Non-evaluated mutations";
    const desc = document.createElement("p");
    desc.className = "desc";
    desc.textContent =
        "Generated, but Infection never started a mutant process for these — " +
        "there's no detection outcome to review, just a reason none was attempted.";
    card.append(heading, desc);

    const list = document.createElement("ul");
    for (const status of NOT_EVALUATED_STATUS_ORDER) {
        const count = counts[status] ?? 0;
        if (count === 0) continue;
        const li = document.createElement("li");
        const name = document.createElement("span");
        name.className = "status-name";
        name.textContent = status;
        const value = document.createElement("span");
        value.className = "status-value";
        value.textContent = String(count);
        li.append(name, value);
        list.appendChild(li);
    }
    card.appendChild(list);

    return card;
}

function renderMetricsGrid(gridId: string, group: "report" | "review", metrics: Metrics): void {
    const grid = el(gridId);
    grid.innerHTML = "";

    for (const { label, value, description, formula, formulaLegend, valueStatus } of METRIC_DEFINITIONS.filter(
        (d) => d.group === group,
    )) {
        const card = document.createElement("div");
        card.className = "card metric-card";
        const labelEl = document.createElement("div");
        labelEl.className = "label";
        labelEl.textContent = label;
        const valueEl = document.createElement("div");
        valueEl.className = "value";
        const status = valueStatus?.(metrics);
        if (status !== undefined) valueEl.classList.add(`value-${status}`);
        valueEl.textContent = String(value(metrics));
        const descEl = document.createElement("div");
        descEl.className = "desc";
        descEl.textContent = description;

        // A <details> rather than a hover tooltip: readable at a glance once opened, doesn't disappear
        // the moment the mouse moves, and stays collapsed by default so the card isn't formula-first.
        // The formula itself stays bare (no "where X = ..." clause) so it reads as one line; term
        // definitions go in formulaLegend, right underneath but visually distinct from the formula.
        const formulaDetails = document.createElement("details");
        formulaDetails.className = "formula";
        const summary = document.createElement("summary");
        summary.textContent = "Formula";
        const formulaText = document.createElement("div");
        formulaText.className = "formula-text mono";
        formulaText.textContent = formula;
        const legendText = document.createElement("div");
        legendText.className = "formula-legend";
        legendText.textContent = formulaLegend;
        formulaDetails.append(summary, formulaText, legendText);

        card.append(labelEl, valueEl, descEl, formulaDetails);
        grid.appendChild(card);
    }
}

function renderIgnoredSummary(metrics: Metrics): void {
    const card = el("ignored-summary");
    card.replaceChildren();
    card.hidden = metrics.ignored === 0;
    if (card.hidden) return;
    const heading = document.createElement("h3");
    heading.textContent = "Ignored mutations";
    const counts = document.createElement("div");
    counts.className = "stats";
    renderChips(counts, [["Total", metrics.ignored], ["Disputed", metrics.disputed], ...metrics.ignoredByReason]);
    const note = document.createElement("p");
    note.textContent = "Each mutation ignored in every run counts once in the total and once per distinct reason code.";
    card.append(heading, counts, note);
}

export function renderMetrics(
    mutations: ReadonlyMap<string, IndexedMutation>,
    reviews: ReadonlyMap<string, ReviewRecord>,
    scope: string,
): void {
    const metrics = computeMetrics(mutations, reviews);
    renderStats(mutations);
    renderIgnoredSummary(metrics);
    renderReviewProgress("metrics-review-progress", metrics.reviewedCount, mutations.size);

    el("metrics-scope-hint").textContent =
        scope === ""
            ? "Every mutation in the report."
            : `${mutations.size} mutation${mutations.size === 1 ? "" : "s"} generated by ${scope}.`;

    renderMetricsGrid("metrics-grid-report", "report", metrics);
    renderMetricsGrid("metrics-grid-review", "review", metrics);
}

let compareCharts: Chart<"bar">[] = [];

/** How many mutators a card names before falling back to a count. */
const MAX_NAMED_MUTATORS = 5;

/**
 * Draws each bar's value just past its tip. A bar chart's whole job is comparing lengths, and the
 * exact figure at the end is what keeps the value axis recessive; the chart reserves right-hand
 * padding for this, so a label never overflows the canvas or sits on top of its own bar.
 */
function drawBarValues(chart: Chart, labels: readonly string[]): void {
    const { ctx } = chart;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = token("--text-muted");
    ctx.font = token("--chart-font-tick");

    for (const [i, element] of chart.getDatasetMeta(0).data.entries()) {
        ctx.fillText(labels[i] ?? "", element.x + 8, element.y);
    }

    ctx.restore();
}

/**
 * Draws the middle half of the mutators as a band, and the median as a line through it, behind the
 * bars. This is the context a sorted bar chart cannot give on its own: the bars say which mutator
 * is highest, the band says whether the spread between them is worth acting on.
 */
function drawReferenceBand(chart: Chart, spread: Spread, label: string): void {
    const {
        ctx,
        chartArea: { top, bottom },
    } = chart;
    const x = chart.scales.x;
    const left = x.getPixelForValue(spread.p25);
    const right = x.getPixelForValue(spread.p75);
    const median = x.getPixelForValue(spread.median);

    ctx.save();
    ctx.fillStyle = token("--reference-band");
    ctx.fillRect(left, top, right - left, bottom - top);

    ctx.strokeStyle = token("--reference-line");
    ctx.lineWidth = 1;
    ctx.beginPath();
    // Half-pixel offset: a 1px line on an integer coordinate straddles two device pixels and
    // renders as a 2px blur.
    ctx.moveTo(Math.round(median) + 0.5, top);
    ctx.lineTo(Math.round(median) + 0.5, bottom);
    ctx.stroke();

    // The label flips to the left of the line near the right edge, rather than being clipped.
    const flip = median > (chart.chartArea.left + chart.chartArea.right) / 2;
    ctx.fillStyle = token("--text-muted");
    ctx.font = token("--chart-font-tick");
    ctx.textAlign = flip ? "right" : "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(label, median + (flip ? -5 : 5), top - 3);
    ctx.restore();
}

/**
 * One horizontal bar chart for one metric, one bar per mutator. Single series throughout, so every
 * bar wears the same accent hue: the mutator's identity is its axis label, and colouring bars by
 * value or by rank would encode the length a second time in a channel that cannot be read exactly.
 */
function buildCompareChart(
    definition: CompareDefinition,
    rows: ReadonlyArray<{ label: string; value: number }>,
    spread: Spread | null,
): HTMLDivElement {
    const wrap = document.createElement("div");
    wrap.className = "chart-wrap";
    // 26px a row is the bar (max 18px) plus the air the spec wants around it; the floor keeps a
    // one-mutator chart from collapsing to a sliver, and the last term is the median label's line.
    wrap.style.height = `${Math.max(90, rows.length * 26 + 34 + (spread === null ? 0 : 16))}px`;

    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    wrap.appendChild(canvas);

    const { format, axis } = definition.compare;
    const percent = axis === "percent";
    const tickFont = { size: Number.parseFloat(token("--chart-tick-size")) };

    const labels = rows.map((row) => format(row.value));
    compareCharts.push(
        new Chart<"bar">(canvas, {
            type: "bar",
            data: {
                labels: rows.map((r) => r.label),
                datasets: [
                    {
                        data: rows.map((r) => r.value),
                        backgroundColor: token("--accent"),
                        borderRadius: 4,
                        borderSkipped: "start",
                        maxBarThickness: 18,
                    },
                ],
            },
            options: {
                indexAxis: "y",
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                // Top padding is where the median label goes; without it the label is clipped by the canvas.
                layout: { padding: { right: 64, top: spread === null ? 0 : 16 } },
                scales: {
                    x: {
                        beginAtZero: true,
                        // A rate always spans the full 0-100%, so two rate charts can be compared by eye; a
                        // count or a duration has no such ceiling and is left to fit its own data.
                        max: percent ? 1 : undefined,
                        border: { display: false },
                        grid: { color: token("--border") },
                        ticks: {
                            color: token("--text-muted"),
                            font: tickFont,
                            callback: (value) => (percent ? `${Number(value) * 100}%` : String(value)),
                        },
                    },
                    y: {
                        border: { display: false },
                        grid: { display: false },
                        ticks: { color: token("--text"), font: tickFont, autoSkip: false },
                    },
                },
                plugins: {
                    legend: { display: false },
                    tooltip: { callbacks: { label: (item) => format(item.parsed.x) } },
                },
            },
            plugins: [
                {
                    id: "comparison",
                    beforeDatasetsDraw(chart) {
                        if (spread) drawReferenceBand(chart, spread, `median ${format(spread.median)}`);
                    },
                    afterDatasetsDraw: (chart) => drawBarValues(chart, labels),
                },
            ],
        }),
    );

    return wrap;
}

/** A metric definition known to be chartable — narrows `compare` away from undefined for the callees. */
type CompareDefinition = MetricDefinition & { compare: NonNullable<MetricDefinition["compare"]> };

function buildCompareCard(definition: CompareDefinition, perMutator: readonly MutatorMetrics[]): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "card compare-card";

    const heading = document.createElement("h3");
    // The heading carries the filter, not just the note under the chart: a reader who scrolls past a
    // half-empty "Syntactic validity" chart must not read it as the whole population.
    heading.textContent =
        definition.compare.omit === undefined
            ? definition.label
            : `${definition.label} ${definition.compare.omit.remaining}`;
    if (definition.compare.better !== undefined) {
        const hint = document.createElement("span");
        hint.className = "compare-better";
        hint.textContent = `${definition.compare.better} is better`;
        heading.appendChild(hint);
    }

    const desc = document.createElement("p");
    desc.className = "desc";
    desc.textContent = definition.compare.note ?? definition.description;
    card.append(heading, desc);

    const rows = perMutator.map(({ name, mutationCount, metrics }) => ({
        name,
        label: `${name === "" ? "(unknown mutator)" : name} (${mutationCount})`,
        value: definition.compare.value(metrics),
    }));

    // Each chart ranks on its own value, largest bar first, so the chart reads as a ranking of the
    // thing it plots. Equal values fall back to the mutator name, which keeps the order stable: a
    // chart where every mutator scores the same (all-100% validity, all-0% instability is common)
    // would otherwise shuffle its rows on every re-render.
    const measured = rows
        .filter((row): row is (typeof rows)[number] & { value: number } => row.value !== null)
        .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));

    const { omit } = definition.compare;
    const omitted = omit === undefined ? [] : measured.filter((row) => omit.when(row.value));
    const plotted = omit === undefined ? measured : measured.filter((row) => !omit.when(row.value));

    if (plotted.length === 0) {
        const none = document.createElement("p");
        none.className = "compare-missing";
        // Two different nothings: every mutator is at target, or none has been measured at all.
        none.textContent =
            omitted.length > 0
                ? `Every measured mutator is ${omit?.omitted} — nothing to compare.`
                : "No mutator has a value for this metric yet.";
        card.appendChild(none);

        return card;
    }

    const spread = summariseSpread(plotted.map((row) => row.value));
    card.appendChild(buildCompareChart(definition, plotted, spread));

    const values = document.createElement("details");
    values.className = "chart-values";
    values.open = matchMedia("(forced-colors: active)").matches;
    const summary = document.createElement("summary");
    summary.textContent = "Chart data";
    const table = document.createElement("table");
    const caption = table.createCaption();
    caption.textContent = definition.label;
    for (const { label, value } of plotted) {
        const row = table.insertRow();
        const name = document.createElement("th");
        name.scope = "row";
        name.textContent = label;
        row.append(name);
        row.insertCell().textContent = definition.compare.format(value);
    }
    values.append(summary, table);
    card.append(values);

    // The band and the line have no legend of their own — a two-entry legend box for context marks
    // would outweigh them — so they are named here, with the numbers spelled out for anyone who
    // cannot read them off the chart.
    if (spread !== null) {
        const legend = document.createElement("p");
        legend.className = "compare-legend";
        const { format } = definition.compare;
        legend.textContent =
            `Band: the middle half of these mutators, ${format(spread.p25)} to ${format(spread.p75)}. ` +
            `Line: the median, ${format(spread.median)}.`;
        card.appendChild(legend);
    }

    if (omitted.length > 0) {
        const hidden = document.createElement("p");
        hidden.className = "compare-missing";
        hidden.textContent = `Not shown: ${omitted.length} mutator${omitted.length === 1 ? "" : "s"} ${omit?.omitted}.`;
        card.appendChild(hidden);
    }

    // A missing value is not a zero — the mutator has no denominator for this metric (nothing
    // evaluated, nothing repeated, nothing classified). Naming them keeps a mutator from looking
    // like it scored badly when it was simply not measured.
    if (measured.length < rows.length) {
        const unmeasured = rows
            .filter((row) => row.value === null)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((row) => row.label);

        // Naming them is the point — an unmeasured mutator must not read as one that scored badly —
        // but a review that has barely started leaves every mutator unmeasured, and a list of 48 names
        // is a wall of text nobody reads. Name the first few, count the rest.
        const named = unmeasured.slice(0, MAX_NAMED_MUTATORS);
        const rest = unmeasured.length - named.length;

        const missing = document.createElement("p");
        missing.className = "compare-missing";
        missing.textContent = `No data: ${named.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
        card.appendChild(missing);
    }

    return card;
}

function renderCompareGrid(gridId: string, group: "report" | "review", perMutator: readonly MutatorMetrics[]): void {
    const grid = el(gridId);
    grid.innerHTML = "";

    for (const definition of METRIC_DEFINITIONS) {
        if (definition.group !== group || definition.compare === undefined) continue;
        grid.appendChild(buildCompareCard(definition as CompareDefinition, perMutator));
    }
}

/**
 * The Compare tab: the same metrics as the Metrics tab, one bar per mutator instead of one number.
 * Only metrics with a `compare` spec appear — a report-wide total would rank mutators by how often
 * each one fires rather than by how it behaves, so those are charted as per-observation means.
 */
export function renderCompare(
    mutations: ReadonlyMap<string, IndexedMutation>,
    reviews: ReadonlyMap<string, ReviewRecord>,
    minimum: number,
): void {
    const all = computeMutatorMetrics(mutations, reviews);
    const perMutator = all.filter((m) => m.mutationCount >= minimum);

    const shown =
        perMutator.length === all.length
            ? `${all.length} mutator${all.length === 1 ? "" : "s"} in the report`
            : `Showing ${perMutator.length} of ${all.length} mutators`;
    el("compare-scope-hint").textContent = `${shown}. Each chart is sorted by its own value, ties by mutator name.`;

    for (const chart of compareCharts) chart.destroy();
    compareCharts = [];

    renderCompareGrid("compare-grid-report", "report", perMutator);
    renderCompareGrid("compare-grid-review", "review", perMutator);
}
