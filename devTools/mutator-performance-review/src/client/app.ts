import { CLASSIFICATIONS, IGNORED_CLASSIFICATION } from "../shared/classifications.ts";
import { filterByMutator, indexMutations, parseJsonl, parseReviewsJson, summariseMutators } from "../shared/parse.ts";
import { BAD_STATUSES, hasDispute, STATUS } from "../shared/metrics.ts";
import { selectSidebar } from "./sidebar.ts";
import type { IndexedMutation, Observation, ObservationRecord, ReviewRecord } from "../shared/types.ts";
import { createAutosave, type SaveStatus } from "./autosave.ts";
import { el, renderReviewProgress } from "./dom.ts";
import { renderCompare, renderMetrics } from "./metrics-view.ts";
import { persistReview, seriesUrl, reportName, showReports } from "./reports.ts";
import {
    setupEvaluation,
    testFrameworkName,
    type EvaluationSelection,
    type Report,
    type Series,
} from "./evaluation.ts";
import { renderReviewForm } from "./review-form.ts";

interface State {
    selection?: EvaluationSelection;
    projectRoot?: string;
    mutations: Map<string, IndexedMutation>;
    reviews: Map<string, ReviewRecord>;
    selectedRow: string | null;
    /** The mutator the Metrics tab is scoped to; "" is every mutator. Does not affect the Review tab. */
    mutatorScope: string;
    /** Compare tab: mutators with fewer mutations than this are left out of every chart. */
    compareMinMutations: number;
}

const state: State = {
    mutations: new Map(),
    reviews: new Map(),
    selectedRow: null,
    mutatorScope: "",
    compareMinMutations: 1,
};

// ---------- loading ----------

// The report has no root field. A project-local Composer binary identifies the root
// even for other mutations in the same report that never ran a process.
function findProjectRoot(records: ObservationRecord[]): string | undefined {
    for (const { mutation, decisiveProcess } of records) {
        const file = mutation?.source?.file?.replaceAll("\\", "/");
        const command = decisiveProcess?.commandLine?.replaceAll("\\", "/");
        if (!file || !command?.includes("/vendor/bin/")) continue;

        for (let end = file.lastIndexOf("/"); end > 0; end = file.lastIndexOf("/", end - 1)) {
            const root = file.slice(0, end + 1);
            if (command.includes(`${root}vendor/bin/`)) return root;
        }
    }
    return undefined;
}

async function loadReport(series?: string): Promise<Report> {
    const response = await fetch(seriesUrl("report", series));
    if (!response.ok) throw new Error(await response.text());

    const { records, errors } = parseJsonl<ObservationRecord>(await response.text());
    const { mutations, warnings } = indexMutations(records);
    const saved = await fetch(seriesUrl("reviews", series));
    if (!saved.ok) throw new Error(await saved.text());
    const { reviews, error } = parseReviewsJson(await saved.text());
    if (error !== null) throw new Error(error);
    return { projectRoot: findProjectRoot(records), mutations, reviews, warnings: [...errors, ...warnings] };
}

function showReport(report: Report, selectedRow?: string): void {
    autosave.flush();
    state.projectRoot = report.projectRoot;
    state.mutations = report.mutations;
    state.reviews = report.reviews;
    state.selectedRow = selectedRow ?? state.selectedRow;
    showWarnings(report.warnings);
    updateUrl();

    if (state.mutations.size === 0) {
        showEmptyState("The report has no observations yet.");
        return;
    }

    el("empty-state").hidden = true;
    el("tabs").hidden = false;
    el("views").hidden = false;

    populateMutatorScope();
    const firstRow = renderSidebar();
    const list = el("mutation-list");
    const selected = list.querySelector('[aria-current="true"]');
    renderDetail(selected ? state.selectedRow : firstRow, selected ?? list.firstElementChild);
    renderActiveMetrics();
}

function showEmptyState(message: string): void {
    el("tabs").hidden = true;
    el("views").hidden = true;
    el("empty-state").hidden = false;
    el("empty-state-message").textContent = message;
}

type Tab = "review" | "metrics" | "compare";

const TABS: readonly Tab[] = ["review", "metrics", "compare"];

function switchTab(tab: Tab): void {
    for (const btn of document.querySelectorAll<HTMLButtonElement>(".tab-btn")) {
        btn.setAttribute("aria-pressed", String(btn.dataset.tab === tab));
    }

    for (const name of TABS) el(`tab-${name}`).classList.toggle("active", name === tab);
    if (tab !== "review") autosave.flush();
    renderActiveMetrics();
    updateUrl();
}

function renderActiveMetrics(): void {
    if (state.mutations.size === 0) return;
    if (el("tab-metrics").classList.contains("active")) {
        const scope = state.mutatorScope;
        renderMetrics(scope ? filterByMutator(state.mutations, scope) : state.mutations, state.reviews, scope);
    }
    if (!state.selection && el("tab-compare").classList.contains("active")) {
        renderCompare(state.mutations, state.reviews, state.compareMinMutations);
    }
}

const STATUS_FILTERS = new Set(["all", "unreviewed", "reviewed", "unstable", "ignored", "disputed"]);

/**
 * Reflects the active tab and the sidebar filters in the URL query string (via
 * replaceState, so it doesn't spam browser history on every keystroke), so this state survives a
 * reload and can be bookmarked/shared — rather than relying on the browser's incidental "restore
 * form values on reload" behaviour, which only covers a same-tab reload.
 */
function updateUrl(): void {
    const tab = TABS.find((name) => el(`tab-${name}`).classList.contains("active")) ?? "review";
    const status = el<HTMLSelectElement>("filter-status").value;
    const classification = el<HTMLSelectElement>("filter-classification").value;
    const q = el<HTMLInputElement>("search").value;

    const url = new URL(globalThis.location.href);
    if (state.selection) url.searchParams.set("series", state.selection.key);
    if (tab === "review") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    if (status === "all" || status === "") url.searchParams.delete("status");
    else url.searchParams.set("status", status);
    if (classification === "all") url.searchParams.delete("classification");
    else url.searchParams.set("classification", classification);
    if (q === "") url.searchParams.delete("q");
    else url.searchParams.set("q", q);
    if (state.mutatorScope === "") url.searchParams.delete("mutator");
    else url.searchParams.set("mutator", state.mutatorScope);
    if (state.compareMinMutations === 1) url.searchParams.delete("min");
    else url.searchParams.set("min", String(state.compareMinMutations));

    globalThis.history.replaceState(null, "", url);
}

function restoreFromUrl(): void {
    const params = new URL(globalThis.location.href).searchParams;

    const status = params.get("status");
    if (status !== null && STATUS_FILTERS.has(status)) {
        el<HTMLSelectElement>("filter-status").value = status;
    }

    const filter = el<HTMLSelectElement>("filter-classification");
    const classification = params.get("classification");
    if (classification && [...filter.options].some((option) => option.value === classification)) {
        filter.value = classification;
    }

    const q = params.get("q");
    if (q !== null) el<HTMLInputElement>("search").value = q;

    // Read before the switchTab() below, which writes the current state back to the URL: the scope
    // selector cannot be populated until the report has loaded, so the value is parked in state and
    // validated against the option list in populateMutatorScope().
    state.mutatorScope = params.get("mutator") ?? "";

    const min = el<HTMLSelectElement>("compare-min-mutations");
    const wantedMin = params.get("min");
    if (wantedMin !== null && [...min.options].some((option) => option.value === wantedMin)) {
        min.value = wantedMin;
        state.compareMinMutations = Number(wantedMin);
    }

    const tab = params.get("tab");
    switchTab(TABS.find((name) => name === tab) ?? "review");
}

// ---------- rendering ----------

function mutatorLabel(rowKey: string, name: string): string {
    const mutator = name || "(unknown mutator)";
    const series = state.selection?.sources.get(rowKey);
    if (!series || !state.selection?.showSeries) return mutator;

    return `${mutator} · ${series.project} · ${testFrameworkName(series.testFramework)}`;
}

function projectPath(file: string, rowKey: string): string {
    const path = file.replaceAll("\\", "/");
    if (!/^(?:[A-Za-z]:)?\//.test(path)) return path;
    const root = state.selection?.sources.get(rowKey)?.projectRoot ?? state.projectRoot;
    if (root && path.startsWith(root)) return path.slice(root.length);

    const src = path.lastIndexOf("/src/");
    return src === -1 ? path : path.slice(src + 1);
}

function renderSidebar(): string | null {
    const { visible, reviewedCount } = selectSidebar(
        state.mutations,
        state.reviews,
        el<HTMLInputElement>("search").value,
        el<HTMLSelectElement>("filter-status").value,
        el<HTMLSelectElement>("filter-classification").value,
    );

    const list = el("mutation-list");
    list.replaceChildren();

    for (const { id: rowKey, meta, unstable, reviewed, ignored, disputed } of visible) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "mutation-item";
        item.setAttribute("aria-current", String(rowKey === state.selectedRow));
        item.setAttribute("aria-controls", "detail");
        item.onclick = () => {
            if (state.selectedRow !== rowKey) renderDetail(rowKey, item);
        };

        const marker = document.createElement("span");
        marker.className = "marker";
        marker.textContent = reviewed ? "✓" : "○";
        if (unstable) marker.append("!");
        marker.setAttribute("aria-hidden", "true");
        marker.classList.toggle("reviewed", reviewed);
        marker.classList.toggle("unstable", unstable);

        const body = document.createElement("span");
        body.className = "body";
        const mutationId = document.createElement("span");
        mutationId.className = "mutation-id mono";
        mutationId.textContent = meta.id;
        const mutator = document.createElement("span");
        mutator.className = "mutator";
        mutator.textContent = mutatorLabel(rowKey, meta.mutatorName);
        const loc = document.createElement("span");
        loc.className = "loc";
        const file = meta.source?.file ? projectPath(meta.source.file, rowKey) : "(unknown file)";
        loc.textContent = `${file}:${meta.source?.startLine ?? "?"}`;
        item.title = (reviewed ? "Reviewed" : "Unreviewed") + (unstable ? ", unstable" : "");
        if (ignored) {
            const label = disputed ? "Disputed" : "Ignored";
            item.title += `, ${label}`;
            mutationId.append(` · ${label}`);
        }
        item.setAttribute("aria-label", `${meta.id}, ${mutator.textContent}, ${loc.textContent}, ${item.title}`);
        body.append(mutationId, mutator, loc);
        item.append(marker, body);
        list.append(item);
    }

    renderReviewProgress("review-progress", reviewedCount, state.mutations.size);

    return visible[0]?.id ?? null;
}

/**
 * Fills the scope selector from the report itself, so it only ever offers mutators that actually
 * generated something. Each option carries its mutation count because that count is the sample size
 * behind every rate on the page: a 100% validity over 3 mutations and over 300 look identical on a
 * card, and the selector is the only place that difference can be shown once.
 */
function populateMutatorScope(): void {
    const select = el<HTMLSelectElement>("metrics-mutator");
    const wanted = state.mutatorScope;

    select.innerHTML = "";
    const all = document.createElement("option");
    all.value = "";
    all.textContent = `All mutators (${state.mutations.size})`;
    select.appendChild(all);

    for (const { name, mutationCount } of summariseMutators(state.mutations)) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = `${name === "" ? "(unknown mutator)" : name} (${mutationCount})`;
        select.appendChild(option);
    }

    // A scope restored from the URL can name a mutator this report has no mutation for — the report
    // was regenerated, or the link came from a different corpus. Fall back to every mutator rather
    // than showing an empty page for a scope the selector cannot even display.
    const known = [...select.options].some((option) => option.value === wanted);
    state.mutatorScope = known ? wanted : "";
    select.value = state.mutatorScope;
    updateUrl();
}

function renderDiff(diff: string | undefined): HTMLPreElement {
    const pre = document.createElement("pre");
    pre.className = "diff";

    for (const line of (diff ?? "").split("\n")) {
        const div = document.createElement("div");
        div.className = "line";
        if (line.startsWith("@@")) div.classList.add("hunk");
        else if (line.startsWith("+")) div.classList.add("add");
        else if (line.startsWith("-")) div.classList.add("del");
        div.textContent = line;
        pre.appendChild(div);
    }

    return pre;
}

function renderObservations(observations: Observation[]): HTMLDivElement {
    const wrap = document.createElement("div");

    for (const obs of observations) {
        const details = document.createElement("details");
        details.className = "obs";

        const summary = document.createElement("summary");
        const run = document.createElement("span");
        run.className = "run";
        run.textContent = `run ${obs.runId.slice(0, 10)}…`;
        const status = document.createElement("span");
        status.className = `status ${BAD_STATUSES.has(obs.detectionStatus) ? "bad" : "good"}`;
        status.textContent = obs.detectionStatus;
        summary.append(run, status);
        details.appendChild(summary);

        if (obs.detectionStatus === STATUS.IGNORED) {
            details.open = true;
            const exclusions = document.createElement("ul");
            exclusions.className = "exclusions";
            for (const exclusion of obs.exclusions ?? []) {
                const item = document.createElement("li");
                const source = document.createElement("code");
                if (exclusion.source === "ignoreSourceCodeByRegex") {
                    source.textContent = exclusion.source;
                    const pattern = document.createElement("code");
                    pattern.textContent = exclusion.pattern;
                    item.append(source, " · ", pattern);
                } else {
                    source.textContent = exclusion.source;
                    item.append(source, ` · line ${exclusion.line}`, " · ", exclusion.reasonCode ?? "No reason code");
                    if (exclusion.explanation) item.append(" — ", exclusion.explanation);
                }
                exclusions.append(item);
            }
            if (!exclusions.childElementCount) {
                const item = document.createElement("li");
                item.textContent = "No exclusion details recorded.";
                exclusions.append(item);
            }
            details.append(exclusions);
        }

        if (obs.tests.length > 0) {
            const ul = document.createElement("ul");
            ul.className = "tests";
            for (const t of obs.tests) {
                const li = document.createElement("li");
                li.textContent = t.method + (t.executionTimeSeconds != null ? ` (${t.executionTimeSeconds}s)` : "");
                ul.appendChild(li);
            }
            details.appendChild(ul);
        }

        if (obs.decisiveProcess?.output) {
            const output = document.createElement("div");
            output.className = "output";
            output.textContent = obs.decisiveProcess.output;
            details.appendChild(output);
        }

        wrap.appendChild(details);
    }

    return wrap;
}

let toastHideTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(text: string, kind: SaveStatus): void {
    const toast = document.getElementById("save-toast");
    if (toast === null) return;

    clearTimeout(toastHideTimer);
    toast.textContent = text;
    toast.className = `toast visible ${kind}`;

    if (kind === "saved") {
        toastHideTimer = setTimeout(() => toast.classList.remove("visible"), 1800);
    }
}

const autosave = createAutosave(persistReview, showToast);

function saveReview(rowKey: string, record: ReviewRecord, debounce: boolean): void {
    const previous = state.reviews.get(rowKey);
    if (!record.classification && (!previous || previous.classification === IGNORED_CLASSIFICATION)) return;

    const source = state.selection?.sources.get(rowKey);
    if (record.classification) {
        state.reviews.set(rowKey, record);
        source?.reviews.set(record.mutationId, record);
    } else {
        state.reviews.delete(rowKey);
        source?.reviews.delete(record.mutationId);
    }

    if (record.classification !== previous?.classification || hasDispute(record) !== hasDispute(previous)) {
        renderSidebar();
    }
    autosave.save(record, debounce, source?.key);
}

function renderDetail(rowKey: string | null, selected: Element | null): void {
    autosave.flush();
    const list = el("mutation-list");
    list.querySelector('[aria-current="true"]')?.setAttribute("aria-current", "false");
    selected?.setAttribute("aria-current", "true");
    state.selectedRow = rowKey;
    const detail = el("detail");
    detail.replaceChildren();
    detail.scrollTop = 0;

    if (rowKey === null) {
        detail.innerHTML = '<div class="placeholder">No mutations match these filters.</div>';
        return;
    }

    const mutation = state.mutations.get(rowKey);
    if (mutation === undefined) return;

    const header = document.createElement("div");
    header.className = "card mutation-header";
    const id = document.createElement("div");
    id.className = "mutation-id mono";
    id.textContent = `ID: ${mutation.meta.id}`;
    const h2 = document.createElement("h2");
    h2.textContent = mutatorLabel(rowKey, mutation.meta.mutatorName);
    // An <a> without an href isn't interactive (no click, no hover affordance), so this quietly
    // falls back to plain text when source data is missing instead of needing a second code path.
    const loc = document.createElement("a");
    loc.className = "loc";
    const { source } = mutation.meta;
    const file = source?.file ? projectPath(source.file, rowKey) : "?";
    loc.textContent = `${file}:${source?.startLine ?? "?"}–${source?.endLine ?? "?"}`;
    if (source?.file) {
        loc.href = `phpstorm://open?file=${encodeURIComponent(source.file)}&line=${source.startLine}`;
        loc.title = "Open in PhpStorm";
    }
    header.append(id, h2, loc);
    detail.appendChild(header);

    const diffCard = document.createElement("div");
    diffCard.className = "card";
    diffCard.innerHTML = "<h2>Diff</h2>";
    diffCard.appendChild(renderDiff(mutation.meta.diff));
    detail.appendChild(diffCard);

    const obsCard = document.createElement("div");
    obsCard.className = "card";
    obsCard.innerHTML = `<h2>Observations (${mutation.observations.length})</h2>`;
    obsCard.appendChild(renderObservations(mutation.observations));
    detail.appendChild(obsCard);

    detail.appendChild(
        renderReviewForm(mutation, state.reviews.get(rowKey), (record, debounce) =>
            saveReview(rowKey, record, debounce),
        ),
    );
}

// ---------- warnings ----------

function showWarnings(list: string[]): void {
    const box = el("warnings");
    if (list.length === 0) {
        box.classList.remove("active");
        return;
    }
    box.classList.add("active");
    box.replaceChildren();
    for (const w of list) {
        const div = document.createElement("div");
        div.textContent = w;
        box.appendChild(div);
    }
}

// ---------- wiring ----------

function populateClassificationFilter(): void {
    const select = el<HTMLSelectElement>("filter-classification");
    const values = new Set<string>();
    for (const { kind, value } of CLASSIFICATIONS) {
        if (kind !== "unresolved") values.add(kind);
        values.add(value);
    }
    for (const value of values) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value[0].toUpperCase() + value.slice(1);
        select.append(option);
    }
}

function onFilterChange(): void {
    const firstRow = renderSidebar();
    const list = el("mutation-list");
    if (!list.querySelector('[aria-current="true"]')) renderDetail(firstRow, list.firstElementChild);
    updateUrl();
}

el("search").addEventListener("input", onFilterChange);
el("filter-status").addEventListener("change", onFilterChange);
el("filter-classification").addEventListener("change", onFilterChange);

el("metrics-mutator").addEventListener("change", (event) => {
    state.mutatorScope = (event.target as HTMLSelectElement).value;
    renderActiveMetrics();
    updateUrl();
});

el("compare-min-mutations").addEventListener("change", (event) => {
    state.compareMinMutations = Number((event.target as HTMLSelectElement).value);
    renderActiveMetrics();
    updateUrl();
});

for (const btn of document.querySelectorAll<HTMLButtonElement>(".tab-btn")) {
    btn.addEventListener("click", () => switchTab(TABS.find((name) => name === btn.dataset.tab) ?? "review"));
}

async function init(): Promise<void> {
    if (!reportName) return showReports();

    el("current-report").hidden = false;
    el("report-name").textContent = reportName;
    const response = await fetch(seriesUrl("evaluation"));
    if (!response.ok) throw new Error(await response.text());
    const keys: string[] | null = await response.json();
    if (keys === null) {
        showReport(await loadReport());
        return;
    }
    if (!keys.length) {
        showEmptyState("This evaluation has no completed series.");
        return;
    }
    const reports = await Promise.allSettled(
        keys.map(async (key): Promise<Series> => {
            const [project, testFramework, mutator] = key.split("/");
            return { key, project, testFramework, mutator, ...(await loadReport(key)) };
        }),
    );
    const available: Series[] = [];
    const failures: string[] = [];
    for (const [index, result] of reports.entries()) {
        if (result.status === "fulfilled") available.push(result.value);
        else failures.push(`${keys[index]}: ${result.reason.message}`);
    }
    if (!available.length) {
        showEmptyState(failures.join(" "));
        return;
    }
    setupEvaluation(available, (selection, selectedRow) => {
        state.selection = selection;
        state.mutatorScope = "";
        if (selectedRow) {
            el<HTMLInputElement>("search").value = "";
            el<HTMLSelectElement>("filter-status").value = "all";
            el<HTMLSelectElement>("filter-classification").value = "all";
            switchTab("review");
        }
        showReport({ ...selection, warnings: [...failures, ...selection.warnings] }, selectedRow);
    });
}

document.addEventListener("visibilitychange", () => {
    if (document.hidden) autosave.flush();
});
globalThis.addEventListener("beforeunload", (event) => {
    if (autosave.hasUnsavedChanges()) {
        autosave.flush();
        event.preventDefault();
    }
});

populateClassificationFilter();
restoreFromUrl();
void init().catch((error) => showEmptyState(`Could not load review data. ${error.message}`));
