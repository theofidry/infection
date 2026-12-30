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
    sources: Series[];
}

const ALL_MUTATORS = "*";

function selectSeries(sources: Series[]): EvaluationSelection {
    const first = sources[0];
    if (sources.length === 1) return { ...first, sources };

    // Mutation IDs include the mutator. Rebuild the view from each series' current reviews.
    return {
        key: `${first.project}/${first.testFramework}/${ALL_MUTATORS}`,
        sources,
        projectRoot: sources.find((s) => s.projectRoot)?.projectRoot,
        mutations: new Map(sources.flatMap((s) => [...s.mutations])),
        reviews: new Map(sources.flatMap((s) => [...s.reviews])),
        warnings: sources.flatMap((s) => s.warnings),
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
    for (const value of new Set(values)) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label(value);
        select.append(option);
    }
    select.disabled = select.options.length === 1;
    select.value = values.includes(preferred) ? preferred : values[0];
    return select.value;
}

export function setupEvaluation(
    series: Series[],
    activate: (report: EvaluationSelection, mutationId?: string) => void,
): void {
    el("evaluation-controls").hidden = false;
    el("report-compare").hidden = true;
    el("evaluation-compare").hidden = false;
    el("metrics-scope").hidden = true;

    function choose(preferred: string[], mutationId?: string) {
        const project = selectValue(
            "evaluation-project",
            series.map((s) => s.project),
            preferred[0],
        );
        const candidates = series.filter((s) => s.project === project);
        const testFramework = selectValue(
            "evaluation-test-framework",
            candidates.map((s) => s.testFramework),
            preferred[1],
            testFrameworkName,
        );
        const reports = candidates.filter((s) => s.testFramework === testFramework);
        const mutators = reports.map((s) => s.mutator);
        const mutator = selectValue(
            "evaluation-mutator",
            mutators.length > 1 ? [ALL_MUTATORS, ...mutators] : mutators,
            mutators.includes(preferred[2]) || preferred[2] === ALL_MUTATORS ? preferred[2] : mutators[0],
            (value) => (value === ALL_MUTATORS ? "All" : value),
        );
        const selected = reports.filter((s) => mutator === ALL_MUTATORS || s.mutator === mutator);
        activate(selectSeries(selected), mutationId);

        el("evaluation-compare").replaceChildren(
            ...selected.map((report) =>
                renderComparison(
                    candidates.filter((s) => s.mutator === report.mutator),
                    (target, id) => choose([target.project, target.testFramework, target.mutator], id),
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
    choose((wanted ?? series[0].key).split("/"));
}

// Each test framework keeps its own observations. Counts show repeated outcomes for the same mutation.
function statuses(mutation: IndexedMutation): string {
    const counts = new Map<string, number>();
    for (const { detectionStatus } of mutation.observations) {
        counts.set(detectionStatus, (counts.get(detectionStatus) ?? 0) + 1);
    }
    return [...counts].map(([status, count]) => (count === 1 ? status : `${status} × ${count}`)).join(", ");
}

function renderComparison(reports: Series[], review: (target: Series, id: string) => void): HTMLElement {
    const mutations = new Map<string, IndexedMutation>();
    for (const report of reports) {
        for (const [id, mutation] of report.mutations) mutations.set(id, mutation);
    }
    const card = document.createElement("section");
    card.className = "card compare-card";
    const title = document.createElement("h3");
    title.textContent = `${reports[0].mutator} · Test Framework outcomes · ${mutations.size} mutation${mutations.size === 1 ? "" : "s"}`;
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
