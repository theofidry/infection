import type { IndexedMutation, ReviewRecord } from "../shared/types.ts";
import { el } from "./dom.ts";

export interface Report {
    projectRoot?: string;
    mutations: Map<string, IndexedMutation>;
    reviews: Map<string, ReviewRecord>;
    warnings: string[];
}

export interface Series extends Report {
    key: string;
    project: string;
    testFramework: string;
    mutator: string;
}

export interface EvaluationSelection extends Report {
    key: string;
    sources: Map<string, Series>;
    showSeries: boolean;
}

const ALL = "*";

// Review and Metrics distinguish the same mutation evaluated by different frameworks.
function rowKey(series: Series, mutationId: string): string {
    return `${series.key}/${mutationId}`;
}

function selectSeries(
    selected: Series[],
    project: string,
    testFramework: string,
    mutator: string,
): EvaluationSelection {
    const mutations = new Map<string, IndexedMutation>();
    const reviews = new Map<string, ReviewRecord>();
    const sources = new Map<string, Series>();
    for (const series of selected) {
        for (const [id, mutation] of series.mutations) {
            const key = rowKey(series, id);
            mutations.set(key, mutation);
            sources.set(key, series);
            const review = series.reviews.get(id);
            if (review) reviews.set(key, review);
        }
    }

    return {
        key: [project, testFramework, mutator].join("/"),
        showSeries: project === ALL || testFramework === ALL,
        sources,
        mutations,
        reviews,
        warnings: selected.flatMap((s) => s.warnings),
    };
}

const testFrameworkNames = new Map([
    ["phpunit", "PHPUnit"],
    ["phpstan", "PHPStan"],
]);

export function testFrameworkName(key: string): string {
    return testFrameworkNames.get(key) ?? key;
}

function selectValue(id: string, values: string[], preferred: string, label = (value: string) => value): string {
    const select = el<HTMLSelectElement>(id);
    select.replaceChildren();
    const choices = [...new Set(values)];
    if (choices.length > 1) choices.unshift(ALL);
    for (const value of choices) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value === ALL ? "All" : label(value);
        select.append(option);
    }
    select.disabled = select.options.length === 1;
    select.value = choices.includes(preferred) ? preferred : choices[0];
    return select.value;
}

export function setupEvaluation(
    series: Series[],
    activate: (report: EvaluationSelection, selectedRow?: string) => void,
): void {
    el("evaluation-controls").hidden = false;
    el("report-compare").hidden = true;
    el("evaluation-compare").hidden = false;
    el("metrics-scope").hidden = true;

    const roots = new Map(series.filter((s) => s.projectRoot).map((s) => [s.project, s.projectRoot]));
    const reports = series.map((s) => ({ ...s, projectRoot: s.projectRoot ?? roots.get(s.project) }));

    function choose(preferred: string[], selectedRow?: string) {
        const project = selectValue(
            "evaluation-project",
            series.map((s) => s.project),
            preferred[0],
        );
        const candidates = reports.filter((s) => project === ALL || s.project === project);
        const testFramework = selectValue(
            "evaluation-test-framework",
            candidates.map((s) => s.testFramework),
            preferred[1],
            testFrameworkName,
        );
        const matching = candidates.filter((s) => testFramework === ALL || s.testFramework === testFramework);
        const mutator = selectValue(
            "evaluation-mutator",
            matching.map((s) => s.mutator),
            preferred[2],
        );
        const selected = matching.filter((s) => mutator === ALL || s.mutator === mutator);
        activate(selectSeries(selected, project, testFramework, mutator), selectedRow);

        // Compare each selected project and mutator once, across all its frameworks.
        const group = (s: Series) => `${s.project}/${s.mutator}`;
        const groups = new Set(selected.map(group));
        const comparisons = Map.groupBy(
            candidates.filter((s) => groups.has(group(s))),
            group,
        );
        el("evaluation-compare").replaceChildren(
            ...Array.from(comparisons.values(), (reports) =>
                renderComparison(reports, project === ALL, (target, id) =>
                    choose(target.key.split("/"), rowKey(target, id)),
                ),
            ),
        );
    }

    el("evaluation-controls").addEventListener("change", () => {
        choose(
            ["project", "test-framework", "mutator"].map((name) => el<HTMLSelectElement>(`evaluation-${name}`).value),
        );
    });
    const wanted = new URL(location.href).searchParams.get("series");
    choose(wanted?.split("/") ?? []);
}

// Each test framework keeps its own observations. Counts show repeated outcomes for the same mutation.
function statuses(mutation: IndexedMutation): string {
    const counts = new Map<string, number>();
    for (const { detectionStatus } of mutation.observations) {
        counts.set(detectionStatus, (counts.get(detectionStatus) ?? 0) + 1);
    }
    return [...counts].map(([status, count]) => (count === 1 ? status : `${status} × ${count}`)).join(", ");
}

function renderComparison(
    reports: Series[],
    showProject: boolean,
    review: (target: Series, id: string) => void,
): HTMLElement {
    const mutations = new Map<string, IndexedMutation>();
    for (const report of reports) {
        for (const [id, mutation] of report.mutations) mutations.set(id, mutation);
    }
    const card = document.createElement("section");
    card.className = "card compare-card";
    const title = document.createElement("h3");
    const prefix = showProject ? `${reports[0].project} · ` : "";
    title.textContent = `${prefix}${reports[0].mutator} · Test Framework outcomes · ${mutations.size} mutation${mutations.size === 1 ? "" : "s"}`;
    const description = document.createElement("p");
    description.className = "desc";
    description.textContent =
        "Select an outcome to review that mutation. A dash means the test framework has no observation for that ID.";
    const table = document.createElement("table");
    table.className = "evaluation-outcomes";
    const heading = table.createTHead().insertRow();
    for (const label of ["Mutation", ...reports.map((s) => testFrameworkName(s.testFramework))]) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = label;
        heading.append(th);
    }
    const body = table.createTBody();
    for (const [id, { meta }] of mutations) {
        const row = body.insertRow();
        const file = document.createElement("th");
        file.scope = "row";
        file.textContent = `${meta.source?.file?.split("/").pop() ?? "?"}:${meta.source?.startLine ?? "?"}`;
        file.title = meta.source?.file ?? "";
        const hash = document.createElement("code");
        hash.textContent = id.slice(0, 10);
        hash.title = id;
        file.append(hash);
        row.append(file);
        for (const report of reports) {
            const mutation = report.mutations.get(id);
            const cell = row.insertCell();
            if (!mutation) {
                cell.textContent = "—";
                continue;
            }
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = statuses(mutation);
            button.onclick = () => review(report, id);
            cell.append(button);
        }
    }
    card.append(title, description, table);
    return card;
}
