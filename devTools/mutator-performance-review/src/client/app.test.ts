import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, expect, test, vi } from "vitest";
import type { ReportEntry, ReviewRecord } from "../shared/types.ts";
import { el, renderReviewProgress } from "./dom.ts";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const sample = readFileSync(new URL("../../testdata/sample-report.jsonl", import.meta.url), "utf8");

// The app owns the chart inputs and callbacks. Chart.js owns canvas rendering.
const chartCreated = vi.hoisted(() => vi.fn());
vi.mock("chart.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("chart.js")>()),
    Chart: class {
        static register() {}
        constructor(canvas: HTMLCanvasElement, config: unknown) {
            chartCreated(canvas, config);
        }
        destroy() {}
    },
}));

let page: Window;
afterEach(async () => {
    chartCreated.mockClear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await page.happyDOM.close();
});

async function load({
    query = "",
    report = sample,
    catalog = null as ReportEntry[] | null,
    evaluation = null as Record<string, string | null> | null,
    destinations = [] as string[],
    runDetails = (_series: string, _runId: string) => new Response(null, { status: 404 }),
    reviews = "{}",
    reportStatus = 200,
    reviewStatus = 200,
    saveStatus = 204,
} = {}) {
    vi.resetModules();
    const address = new URL(query, "http://localhost/");
    if (!catalog) address.searchParams.set("report", "study");
    page = new Window({ url: address.href });
    page.document.body.innerHTML = html.split("<body>")[1].split("</body>")[0];
    vi.stubGlobal("document", page.document);
    vi.stubGlobal("Event", page.Event);
    vi.stubGlobal("history", page.history);
    vi.stubGlobal("location", page.location);
    vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
    vi.stubGlobal("matchMedia", page.matchMedia.bind(page));
    vi.stubGlobal("getComputedStyle", page.getComputedStyle.bind(page));

    const posts: ReviewRecord[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (url === "/api/reports") return Response.json(catalog);
        const request = new URL(url, location.href);
        expect(request.searchParams.get("report")).toBe("study");
        url = request.pathname;
        if (url === "/api/evaluation") return Response.json(evaluation ? Object.keys(evaluation) : null);
        const series = request.searchParams.get("series");
        if (series && evaluation) {
            if (url === "/api/run") return runDetails(series, request.searchParams.get("runId") ?? "");
            if (init) destinations.push(series);
            if (url === "/api/report")
                return evaluation[series] === null
                    ? new Response("Missing report", { status: 404 })
                    : new Response(evaluation[series]);
        }
        if (url === "/api/report") return new Response(report, { status: reportStatus });
        if (url !== "/api/reviews") throw new Error(`Unexpected request for ${url}`);
        if (!init) return new Response(reviews, { status: reviewStatus });
        expect(init.method).toBe("POST");
        posts.push(JSON.parse(String(init.body)));
        return new Response(null, { status: saveStatus });
    });

    await import("./app.ts");
    await vi.waitFor(
        () => {
            expect(el("empty-state").hidden || el("empty-state-message").textContent !== "Loading the report…").toBe(
                true,
            );
        },
        { interval: 1 },
    );
    return posts;
}

function change(id: string, value: string) {
    const field = el<HTMLInputElement | HTMLSelectElement>(id);
    field.value = value;
    field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
}

function texts(selector: string) {
    return Array.from(document.querySelectorAll(selector), (node) => node.textContent);
}

function visibleMutationLabels() {
    return texts(".mutation-item .mutation-id");
}

const partialReviews = JSON.stringify({
    "mutation-1": { classification: "actionable — tests" },
    "mutation-2": { classification: "unknown" },
    stale: { classification: "cannot determine" },
});

test("review progress excludes stale and unrecognized classifications", async () => {
    await load({ reviews: partialReviews });

    change("filter-status", "unreviewed");

    expect(visibleMutationLabels()).toEqual(["mutation-2", "mutation-3"]);
    expect(el("review-progress-label").textContent).toBe("1 / 3 reviewed");
    expect(el("review-progress-bar").getAttribute("aria-valuetext")).toBe("1 of 3 mutations reviewed (33%)");
});

test("clearing the search removes the query parameter", async () => {
    await load({ query: "?q=other.php" });

    change("search", "");

    expect(location.search).toBe("?report=study");
});

test("restores scoped metrics and preserves unrelated query parameters when resetting the controls", async () => {
    await load({ query: "?tab=metrics&mutator=Plus&q=Example&status=unstable&min=5&other=keep" });

    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
    expect(el("tab-metrics").classList.contains("active")).toBe(true);
    expect(el("metrics-scope-hint").textContent).toBe("1 mutation generated by Plus.");
    expect(texts("#stats .chip")).toEqual(["Runs: 2", "Mutations: 1"]);
    expect(el("metrics-review-progress-label").textContent).toBe("0 / 1 reviewed");
    expect(el<HTMLSelectElement>("compare-min-mutations").value).toBe("5");

    change("metrics-mutator", "FalseValue");

    expect(new URL(location.href).searchParams.get("mutator")).toBe("FalseValue");
    expect(texts("#stats .chip")).toEqual(["Runs: 1", "Mutations: 1"]);
    expect(document.querySelector(".donut-box")).toBeNull();
    expect(texts(".non-evaluated-card .status-name")).toEqual(["not covered"]);
    expect(texts(".non-evaluated-card .status-value")).toEqual(["1"]);

    change("metrics-mutator", "");
    change("filter-status", "all");
    change("search", "");
    document.querySelector<HTMLButtonElement>('[data-tab="compare"]')?.click();

    expect(el("compare-scope-hint").textContent).toContain("Showing 0 of 3 mutators");

    change("compare-min-mutations", "1");

    expect(el("compare-scope-hint").textContent).toContain("3 mutators in the report");

    document.querySelector<HTMLButtonElement>('[data-tab="review"]')?.click();

    expect(location.search).toBe("?other=keep&report=study");
});

test("invalid URL filters fall back to the full report and a missing search result has no detail", async () => {
    await load({ query: "?tab=unknown&mutator=Missing&status=bogus&classification=bogus&min=-1&q=absent" });

    expect(location.search).toBe("?q=absent&report=study");
    expect(el("tab-review").classList.contains("active")).toBe(true);
    expect(el("detail").textContent).toContain("No mutations match");
});

test.each([
    [{ report: "" }, "no observations"],
    [{ report: "not found", reportStatus: 404 }, "not found"],
    [{ reviews: "read error", reviewStatus: 500 }, "read error"],
    [{ reviews: "{" }, "not valid JSON"],
] as const)("shows a loading error for %j", async (options, message) => {
    await load(options);

    expect(el("empty-state-message").textContent).toContain(message);
    expect(el("views").hidden).toBe(true);
    expect(el("tabs").hidden).toBe(true);
});

test("reports invalid lines while keeping valid observations, diff types, and source links", async () => {
    const record = JSON.parse(sample.split("\n")[0]);
    record.mutation.id = "d1fb1aa04069c09a09a5295601203411";
    record.mutation.source.file = "lib/one/two/foo bar.php";
    record.mutation.diff = "@@ context\n line\n- old\n+ new";
    record.tests.push({ method: "untimed" });

    await load({ report: `invalid\n${JSON.stringify(record)}` });

    expect(el("warnings").textContent).toContain("Line 1");
    expect(visibleMutationLabels()).toEqual([record.mutation.id]);
    expect(texts(".mutation-header > *").map((text) => text?.trim())).toEqual([
        `ID: ${record.mutation.id}`,
        "Plus",
        "lib/one/two/foo bar.php:12–12",
    ]);
    expect(document.querySelector(".mutation-item .loc")?.textContent).toBe("lib/one/two/foo bar.php:12");
    expect(document.querySelector(".mutation-header a")?.getAttribute("href")).toBe(
        "phpstorm://open?file=lib%2Fone%2Ftwo%2Ffoo%20bar.php&line=12",
    );

    expect(Array.from(document.querySelectorAll(".line"), (line) => line.className)).toEqual([
        "line hunk",
        "line",
        "line del",
        "line add",
    ]);

    expect(texts(".obs .outcome")).toEqual(["Detection status: Escaped · 1 run · 31 ms"]);
    expect(document.querySelector(".obs details")?.textContent).toContain("Times come from the original test run");
    expect(texts(".tests li")).toEqual(["ExampleTest::test_it_adds (0.012s)", "untimed"]);
    expect(document.querySelector(".output")?.textContent).toBe("OK");
});

test("the header copies the selected mutation ID without the label or series key", async () => {
    await load({ evaluation: { [unit]: escaped, [trueValue]: other } });
    const writeText = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    document.querySelectorAll<HTMLButtonElement>(".mutation-item")[1].click();
    document.querySelector<HTMLButtonElement>('.mutation-header [aria-label="Copy Mutation ID"]')?.click();
    expect(writeText.mock.calls).toEqual([["mutation-2"]]);
    await vi.waitFor(() => expect(texts(".mutation-header [role=status]")).toEqual(["Copied"]));
});

test("a single observation exposes the original process output and copies the full identifiers", async () => {
    const record = JSON.parse(sample.split("\n")[0]);
    record.runId = "6b35945106cc5648716334";
    record.tests = [];
    record.detectionStatus = "killed by SA";
    record.decisiveProcess = {
        runtimeSeconds: 1.104,
        commandLine: "'vendor/bin/phpstan' 'source file.php'",
        output: '{"errors":["<b>failure</b>"]}\nResult cache restored.\n',
    };
    await load({ report: JSON.stringify(record) });
    expect(texts(".obs .outcome")).toEqual(["Detection status: Killed by static analysis · 1 run · 1.10 s"]);
    expect(texts(".obs h2")).toEqual(["Observations"]);
    expect(texts(".obs .status.good")).toEqual(["Killed by static analysis"]);
    expect(texts(".obs summary")).toEqual(["Process output and command line"]);
    expect(document.querySelectorAll('.copy-field button[type="button"] svg[aria-hidden="true"]')).toHaveLength(3);
    expect(texts(".obs .copy-field code")).toEqual([record.runId, record.decisiveProcess.commandLine]);
    expect(texts(".obs .output")).toEqual([record.decisiveProcess.output]);
    expect(document.querySelector(".obs .output b")).toBeNull();

    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const [copyRun, copyCommand] = document.querySelectorAll<HTMLButtonElement>(".obs button");
    expect(copyRun.getAttribute("aria-label")).toBe("Copy Run ID");
    copyRun.focus();
    copyRun.click();
    await vi.waitFor(() => expect(texts(".obs [role=status]")[0]).toBe("Copied"));
    copyCommand.focus();
    expect(copyCommand.getAttribute("aria-label")).toBe("Copy Command line");
    copyCommand.click();
    expect(writeText.mock.calls).toEqual([[record.runId], [record.decisiveProcess.commandLine]]);
    await vi.waitFor(() =>
        expect(texts(".obs [role=status]")).toEqual(["", "Copy failed. Select the text to copy it manually."]),
    );
});

test("repeated observations show each outcome and expand independently", async () => {
    await load();
    expect(texts(".obs .outcome")).toEqual(["Detection status: Unstable · 2 runs"]);
    expect(texts(".obs th")).toEqual(["Run", "Detection status", "Duration", "Selected tests"]);
    expect(texts(".obs tbody tr:not([hidden]) td")).toEqual([
        "Run 1",
        "Escaped",
        "31 ms",
        "1",
        "Run 2",
        "Killed by tests",
        "29 ms",
        "1",
    ]);
    expect(texts(".obs .status.bad")).toEqual(["Escaped"]);
    expect(texts(".obs .status.good")).toEqual(["Killed by tests"]);
    const [first] = document.querySelectorAll<HTMLButtonElement>('.obs button[type="button"][aria-expanded]');
    expect(first.getAttribute("aria-controls")).toBe("observation-1");
    expect(el("observation-1").hidden).toBe(true);
    first.click();
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(texts(".obs tr:not([hidden]) summary")).toEqual(["Selected tests (1)", "Process output and command line"]);
    expect(texts(".obs tr:not([hidden]) .output")).toEqual(["OK"]);
    first.click();
    expect(texts(".obs tr:not([hidden]) .output")).toEqual([]);
});

test("matching runs distinguish zero, sub-millisecond and missing process durations", async () => {
    const report = [0, 0.0004, 0.001, 1, null]
        .map((runtimeSeconds, index) =>
            JSON.stringify({
                runId: `run-${index}`,
                mutation: { id: "same" },
                detectionStatus: "skipped",
                decisiveProcess: runtimeSeconds === null ? null : { runtimeSeconds, commandLine: "", output: "" },
            }),
        )
        .join("\n");
    await load({ report });

    expect(texts(".obs .outcome")).toEqual(["Detection status: Skipped · 5 runs"]);
    expect(texts(".obs tbody td:nth-child(3)")).toEqual(["0 ms", "<1 ms", "1 ms", "1.00 s", "—"]);
    expect(texts("#observation-1 .missing-output")).toEqual(["The report contains no output for this process."]);
    expect(texts("#observation-5 .missing-output")).toEqual([
        "No process output. The report contains no evaluation attempt for this run.",
    ]);
    expect(texts("#observation-1 .copy-field code")).toEqual(["run-0"]);
});

test("blank process output is explained without opening the command line", async () => {
    const record = JSON.parse(sample.split("\n")[0]);
    record.decisiveProcess.output = " \n\t";
    await load({ report: JSON.stringify(record) });

    expect(texts(".obs .missing-output")).toEqual(["The report contains no output for this process."]);
    expect(document.querySelector(".obs details .missing-output, .obs .output")).toBeNull();
    expect(texts(".obs summary")).toEqual(["Selected tests (1)", "Command line"]);
    expect(texts(".obs details code")).toEqual([record.decisiveProcess.commandLine]);
});

test("a mutation without coverage has a neutral status and no process details", async () => {
    await load({ query: "?q=mutation-3" });
    expect(texts(".obs .outcome")).toEqual(["Detection status: Not covered · 1 run"]);
    expect(texts(".obs .missing-output")).toEqual(["No process output. No tests cover this mutation."]);
    expect(document.querySelector(".obs .good, .obs .bad, .obs details")).toBeNull();
});

test("Review shows project-relative paths and keeps the original PhpStorm target", async () => {
    const root = "/work/src/Brick Money";
    const file = "lib/Allocation/Strategy/Example.php";
    const record = JSON.parse(sample.split("\n")[0]);
    record.mutation.source.file = `${root}/${file}`;
    const ignored = { ...record, detectionStatus: "ignored", decisiveProcess: null };
    record.mutation = { ...record.mutation, id: "another" };
    record.decisiveProcess.commandLine = `'php' '${root}/vendor/bin/phpunit'`;

    const external = JSON.parse(sample.split("\n")[2]);
    external.mutation.source.file = "/other/lib/External.php";
    await load({ report: [ignored, record, external].map((row) => JSON.stringify(row)).join("\n") });

    expect(texts(".mutation-item .loc")).toEqual([`${file}:12`, `${file}:12`, "/other/lib/External.php:4"]);
    expect(texts(".mutation-header .loc")).toEqual([`${file}:12–12`]);
    expect(document.querySelector(".mutation-header a")?.getAttribute("href")).toBe(
        `phpstorm://open?file=${encodeURIComponent(record.mutation.source.file)}&line=12`,
    );
});

test("Review keeps the src directory when no project command is available", async () => {
    const record = JSON.parse(sample.split("\n")[0]);
    record.mutation.source.file = "/work/project/src/Command/Option/PathsArgument.php";
    record.decisiveProcess = null;

    await load({ report: JSON.stringify(record) });

    expect(texts(".mutation-header .loc")).toEqual(["src/Command/Option/PathsArgument.php:12–12"]);
});

test("preserves drafts until classified, flushes edits on selection and removes a review on a second click", async () => {
    const posts = await load();
    const radio = () => document.querySelectorAll<HTMLInputElement>('input[name="classification"]')[0];
    vi.useFakeTimers();

    change("review-rationale", "why");
    await vi.advanceTimersByTimeAsync(500);

    expect(posts).toEqual([]);

    document.querySelector<HTMLButtonElement>('.mutation-item[aria-current="true"]')?.click();

    expect(el<HTMLInputElement>("review-rationale").value).toBe("why");

    radio().click();
    await vi.advanceTimersByTimeAsync(0);

    expect(posts).toEqual([
        {
            mutationId: "mutation-1",
            classification: "actionable — tests",
            rationale: "why",
            reviewer: null,
            proposedImprovement: null,
            uncertainty: null,
        },
    ]);

    expect(el("save-toast").textContent).toBe("Saved");

    change("review-reviewer", "Jane");
    change("review-proposedImprovement", "Add a test");
    const uncertainty = "Low confidence.\nCheck the boundary case.";
    expect(el("review-uncertainty").tagName).toBe("TEXTAREA");
    change("review-uncertainty", uncertainty);
    const rows = document.querySelectorAll<HTMLButtonElement>(".mutation-item");
    rows[1].click();
    await vi.advanceTimersByTimeAsync(0);

    expect(posts[1]).toEqual({ ...posts[0], reviewer: "Jane", proposedImprovement: "Add a test", uncertainty });

    rows[0].click();

    expect(el<HTMLInputElement>("review-reviewer").value).toBe("Jane");
    expect(el<HTMLTextAreaElement>("review-uncertainty").value).toBe(uncertainty);
    expect(radio().checked).toBe(true);

    change("review-rationale", "discard");
    radio().click();
    await vi.advanceTimersByTimeAsync(2000);

    expect(posts.map((p) => p.classification)).toEqual(["actionable — tests", "actionable — tests", ""]);
    expect(el("save-toast").textContent).toBe("Removed");
    expect(el("save-toast").classList.contains("visible")).toBe(false);
    expect(el("review-progress-label").textContent).toBe("0 / 3 reviewed");
});

test("a failed request leaves an unsaved review warning when navigating away", async () => {
    await load({ saveStatus: 500 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();

    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    await vi.runAllTimersAsync();

    expect(el("save-toast").textContent).toContain("Failed to save reviews for mutation-1");

    const event = new page.Event("beforeunload", { cancelable: true });
    page.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
});

test("empty review progress remains defined and missing markup fails with a useful ID", async () => {
    await load();

    renderReviewProgress("review-progress", 0, 0);

    expect(el("review-progress-fill").style.width).toBe("0%");
    expect(() => el("missing")).toThrow("Missing #missing");
});

test("hiding the page flushes a pending edit immediately and leaves no unload warning", async () => {
    const posts = await load({ reviews: JSON.stringify({ "mutation-1": { classification: "cannot determine" } }) });
    vi.useFakeTimers();

    change("review-rationale", "draft");

    page.document.dispatchEvent(new page.Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(posts).toEqual([]);

    Object.defineProperty(page.document, "hidden", { value: true });

    page.document.dispatchEvent(new page.Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);

    expect(posts).toMatchObject([{ mutationId: "mutation-1", rationale: "draft" }]);

    const event = new page.Event("beforeunload", { cancelable: true });
    page.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
});

test("records without source metadata remain searchable by ID and have no editor link", async () => {
    await load({
        query: "?q=abc",
        report: JSON.stringify({ runId: "r", mutation: { id: "abc" }, detectionStatus: "escaped" }),
    });

    expect(visibleMutationLabels()).toEqual(["abc"]);
    expect(texts(".mutation-item .mutator")).toEqual(["(unknown mutator)"]);
    expect(texts(".mutation-header h2")).toEqual(["(unknown mutator)"]);
    expect(texts(".mutation-item .loc")).toEqual(["(unknown file):?"]);
    expect(texts(".mutation-header a")).toEqual(["?:?–?"]);
    expect(document.querySelector(".mutation-header a[href]")).toBeNull();

    change("search", "undefined");

    expect(visibleMutationLabels()).toEqual([]);
});

function chartFor(container: Element) {
    const canvas = container.querySelector("canvas");
    const chart = chartCreated.mock.calls.find(([target]) => target === canvas);
    if (!chart) throw new Error(`Missing chart in ${container.id}`);
    return chart[1];
}

function comparison(label: string) {
    const card = Array.from(document.querySelectorAll(".compare-card")).find((node) =>
        node.querySelector("h3")?.firstChild?.textContent?.startsWith(label),
    );
    if (!card) throw new Error(`Missing comparison for ${label}`);
    return card;
}

function drawing() {
    return {
        chartArea: { left: 10, right: 110, top: 20, bottom: 120 },
        ctx: {
            save: vi.fn(),
            restore: vi.fn(),
            fillText: vi.fn(),
            fillRect: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            stroke: vi.fn(),
        },
    };
}

test("the donut counts evaluated observations including reruns and keeps status percentages in sync", async () => {
    const statuses = ["escaped", "killed by tests", "escaped", "ignored", "<future>", "<future>"];
    const report = statuses
        .map((detectionStatus, i) =>
            JSON.stringify({
                runId: String(i),
                mutation: { id: "a", mutatorName: "Plus" },
                detectionStatus,
            }),
        )
        .join("\n");

    await load({ query: "?tab=metrics", report });

    expect(texts("#stats .chip")).toEqual(["Runs: 6", "Mutations: 1", "<future>: 2"]);
    expect(document.querySelector("#stats future")).toBeNull();
    expect(texts(".non-evaluated-card .status-name")).toEqual(["ignored"]);
    expect(texts(".donut-legend .status-value")).toEqual(["1 (33.3%)", "2 (66.7%)"]);

    const chart = chartFor(el("status-breakdown"));

    expect(chart.data.labels).toEqual(["killed by tests", "escaped"]);
    expect(chart.data.datasets[0].data).toEqual([1, 2]);
    expect(chart.options.plugins.tooltip.callbacks.label({ label: "escaped", parsed: 2 })).toBe("escaped: 2 (66.7%)");

    const target = drawing();

    chart.plugins[0].afterDraw(target);

    expect(target.ctx.fillText.mock.calls).toEqual([
        ["3", 60, 58],
        ["OBSERVATIONS", 60, 86],
    ]);
});

function mutatorReport(counts: Record<string, number>) {
    return Object.entries(counts)
        .flatMap(([mutatorName, count]) =>
            Array.from({ length: count }, (_, i) =>
                JSON.stringify({
                    runId: "run",
                    mutation: { id: `${mutatorName}-${i}`, mutatorName },
                    detectionStatus: "escaped",
                }),
            ),
        )
        .join("\n");
}

const rankedReport = mutatorReport({ A: 2, B: 1, C: 5, D: 4, E: 3 });

test.each([
    { scale: 10, labelX: 35 },
    { scale: 25, labelX: 70 },
])("draws the quartile band and places the median label at $labelX", async ({ scale, labelX }) => {
    await load({ query: "?tab=compare", report: rankedReport });
    const plugin = chartFor(comparison("Evaluated")).plugins[0];
    const target = drawing();
    const x = { getPixelForValue: (value: number) => scale * value };

    plugin.beforeDatasetsDraw({ ...target, scales: { x } });

    expect(target.ctx.fillRect).toHaveBeenCalledWith(2 * scale, 20, 2 * scale, 100);
    expect(target.ctx.moveTo).toHaveBeenCalledWith(3 * scale + 0.5, 20);
    expect(target.ctx.lineTo).toHaveBeenCalledWith(3 * scale + 0.5, 120);
    expect(target.ctx.fillText).toHaveBeenCalledWith("median 3", labelX, 17);
});

test("comparison ranks by measurement, draws quartiles and includes the minimum sample size", async () => {
    await load({ query: "?tab=compare", report: rankedReport });
    const card = comparison("Evaluated");

    expect(card.querySelector(".compare-legend")?.textContent).toContain("2 to 4. Line: the median, 3.");
    expect(card.querySelector<HTMLElement>(".chart-wrap")?.style.height).toBe("180px");

    const chart = chartFor(card);

    expect(chart.data.labels).toEqual(["C (5)", "D (4)", "E (3)", "A (2)", "B (1)"]);
    expect(chart.data.datasets[0].data).toEqual([5, 4, 3, 2, 1]);
    expect(chart.options.scales.x.max).toBeUndefined();
    expect(chart.options.scales.x.ticks.callback(4)).toBe("4");
    expect(comparison("Syntactic validity").textContent).toContain("Every measured mutator is at 100%");
    expect(comparison("Instability").textContent).toContain("No mutator has a value");

    change("compare-min-mutations", "5");

    expect(comparison("Evaluated").querySelector("th")?.textContent).toBe("C (5)");
    expect(el("compare-scope-hint").textContent).toContain("Showing 1 of 5 mutators");
    expect(comparison("Evaluated").querySelector<HTMLElement>(".chart-wrap")?.style.height).toBe("90px");
});

test("comparison separates perfect scores from missing data and sorts tied rates by name", async () => {
    const report = [
        mutatorReport({ Z: 1, A: 1, Y: 1, B: 1 }),
        ...["Z", "A"].map((mutatorName) =>
            JSON.stringify({
                runId: "run",
                mutation: { id: mutatorName, mutatorName },
                detectionStatus: "syntax error",
            }),
        ),
        ...["G", "F", "E", "D", "C", ""].map((mutatorName) =>
            JSON.stringify({
                runId: "run",
                mutation: { id: `skip${mutatorName}`, mutatorName },
                detectionStatus: "skipped",
            }),
        ),
    ].join("\n");

    await load({ query: "?tab=compare", report });
    const card = comparison("Syntactic validity");

    expect(card.textContent).toContain("Not shown: 2 mutators at 100%.");
    expect(card.textContent).toContain("No data: (unknown mutator) (1), C (1), D (1), E (1), F (1) and 1 more");
    expect(Array.from(card.querySelectorAll("th"), (cell) => cell.textContent)).toEqual(["A (2)", "Z (2)"]);

    const chart = chartFor(card);

    expect(chart.data.datasets[0].data).toEqual([0.5, 0.5]);
    expect(chart.options.scales.x.max).toBe(1);
    expect(chart.options.scales.x.ticks.callback(0.25)).toBe("25%");
    expect(chart.options.plugins.tooltip.callbacks.label({ parsed: { x: 0.5 } })).toBe("50.0%");

    const target = drawing();
    const plugin = chart.plugins[0];

    plugin.beforeDatasetsDraw(target);

    expect(target.ctx.fillRect).not.toHaveBeenCalled();

    plugin.afterDatasetsDraw({
        ...target,
        getDatasetMeta: () => ({
            data: [
                { x: 60, y: 30 },
                { x: 60, y: 50 },
            ],
        }),
    });

    expect(target.ctx.fillText.mock.calls).toEqual([
        ["50.0%", 68, 30],
        ["50.0%", 68, 50],
    ]);
});

test("reduced motion disables animation and forced colors expands the chart data", async () => {
    await load({ report: mutatorReport({ Plus: 2 }) });
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches: ["(prefers-reduced-motion: reduce)", "(forced-colors: active)"].includes(query),
    }));

    document.querySelector<HTMLButtonElement>('[data-tab="metrics"]')?.click();
    change("metrics-mutator", "Plus");

    expect(el("metrics-scope-hint").textContent).toBe("2 mutations generated by Plus.");
    expect(chartFor(el("status-breakdown")).options.animation).toBe(false);

    document.querySelector<HTMLButtonElement>('[data-tab="compare"]')?.click();

    expect(el("compare-scope-hint").textContent).toContain("1 mutator in the report");
    expect(comparison("Evaluated").querySelector("details")?.open).toBe(true);
});

const ignoredReport = JSON.stringify({
    runId: "first",
    mutation: { id: "a", mutatorName: "Plus", diff: "- return 1 + 0;" },
    detectionStatus: "ignored",
    exclusions: [
        { source: "@infection-ignore-all", line: 4, reasonCode: null, explanation: "Old explanation" },
        { source: "@infection-ignore", line: 7, reasonCode: "EQUIVALENT", explanation: "<b>Always zero</b>" },
        { source: "ignoreSourceCodeByRegex", pattern: "return .*;" },
    ],
});

test("disputing an automatic classification leaves the original exclusions and rates intact", async () => {
    const posts = await load({ query: "?status=ignored", report: `${ignoredReport}\n${sample}` });
    expect(visibleMutationLabels()).toEqual(["a · Ignored"]);
    expect(document.querySelector<HTMLButtonElement>(".mutation-item")?.title).toBe("Reviewed, Ignored");
    expect(el<HTMLTextAreaElement>("review-exclusionDispute").value).toBe("");
    expect(texts("label[for=review-exclusionDispute]")).toEqual(["Dispute this exclusion (optional)"]);
    expect(el("review-progress-label").textContent).toBe("1 / 4 reviewed");
    expect(el("detail").textContent).toContain("non-actionable — ignored");
    expect(document.querySelector('input[name="classification"]')).toBeNull();
    expect(document.querySelector(".obs .exclusions b")).toBeNull();
    expect(texts(".obs .exclusions li")).toEqual([
        "@infection-ignore-all · line 4 · No reason code — Old explanation",
        "@infection-ignore · line 7 · EQUIVALENT — <b>Always zero</b>",
        "ignoreSourceCodeByRegex · return .*;",
    ]);
    expect(posts).toEqual([]);
    vi.useFakeTimers();
    change("review-exclusionDispute", "  Check zero  ");
    await vi.advanceTimersByTimeAsync(500);
    expect(posts[0]).toMatchObject({
        mutationId: "a",
        classification: "non-actionable — ignored",
        exclusionDispute: "Check zero",
    });
    change("filter-status", "disputed");
    expect(visibleMutationLabels()).toEqual(["a · Disputed"]);
    document.querySelector<HTMLButtonElement>('[data-tab="metrics"]')?.click();
    expect(el("ignored-summary").hidden).toBe(false);
    expect(texts("#ignored-summary h3")).toEqual(["Ignored mutations"]);
    expect(texts("#ignored-summary .stats .chip")).toEqual(["Total: 1", "Disputed: 1", "EQUIVALENT: 1"]);
    expect(texts("#metrics-grid-review .value")).toContain("100.0%");
    change("metrics-mutator", "TrueValue");
    expect(el("ignored-summary").hidden).toBe(true);
    expect(texts("#ignored-summary .chip")).toEqual([]);
});

test("legacy exclusions can be disputed and a saved dispute can be withdrawn", async () => {
    const posts = await load({
        query: "?status=disputed",
        report: JSON.stringify({ runId: "legacy", mutation: { id: "a" }, detectionStatus: "ignored" }),
        reviews: JSON.stringify({ a: { classification: "non-actionable — ignored", exclusionDispute: "Check" } }),
    });
    expect(el<HTMLSelectElement>("filter-status").value).toBe("disputed");
    expect(texts(".exclusions li")).toEqual(["No exclusion details recorded."]);
    expect(texts(".obs .missing-output")).toEqual([
        "No process output. Infection ignored this mutation before evaluation.",
    ]);
    expect(el<HTMLTextAreaElement>("review-exclusionDispute").value).toBe("Check");
    vi.useFakeTimers();
    change("review-exclusionDispute", " ");
    await vi.advanceTimersByTimeAsync(500);
    expect(posts[0]).toMatchObject({ classification: "non-actionable — ignored", exclusionDispute: null });
    expect(visibleMutationLabels()).toEqual([]);
    expect(el("review-progress-label").textContent).toBe("1 / 1 reviewed");
});

test("mixed outcomes expose the exclusion only on the ignored run and require a manual classification", async () => {
    const report = [
        { runId: "first", mutation: { id: "a" }, detectionStatus: "escaped" },
        {
            runId: "second",
            mutation: { id: "a" },
            detectionStatus: "ignored",
            exclusions: [{ source: "@infection-ignore-all", line: 2, reasonCode: "ERROR", explanation: null }],
        },
    ]
        .map((record) => JSON.stringify(record))
        .join("\n");
    const posts = await load({
        report,
        reviews: JSON.stringify({ a: { classification: "non-actionable — ignored" } }),
    });
    expect(el("review-progress-label").textContent).toBe("0 / 1 reviewed");
    expect(texts(".obs .exclusions li")).toEqual(["@infection-ignore-all · line 2 · ERROR"]);
    expect(texts(".obs button[aria-expanded=true]")).toEqual(["Run 2"]);
    expect(texts(".classification-list .term")).toContain("actionable — tests");
    expect(texts(".classification-list .term")).not.toContain("non-actionable — ignored");
    expect(document.querySelector("#review-exclusionDispute")).toBeNull();
    vi.useFakeTimers();
    change("review-reviewer", "Jane");
    await vi.advanceTimersByTimeAsync(500);
    expect(posts).toEqual([]);
});

const unit = "brick-money/phpunit/Plus";
const stan = "brick-money/phpstan/Plus";
const [escaped, killed, other] = sample.split("\n");

test("Run details load on demand for the selected framework and observation", async () => {
    const runDetails = vi.fn((series: string, runId: string) =>
        Response.json({
            run: { series, runId, round: 2, mutations: 5, statuses: { escaped: 5 }, command: ["bin/infection", "a b"] },
            settings: {
                php: "PHP 8.4\nBuild information",
                infection: "dev-master",
                repetitions: 3,
                extensions: ["pcov"],
                cache: "reuse",
                order: "reverse",
            },
            project: {
                revision: "abc",
                changes: " M <b>edit</b>",
                composerLockBlob: "def",
                phpstan: "PHPStan 2",
                phpunit: "PHPUnit 12",
            },
            configuration: { timeout: 25 },
        }),
    );
    await load({ evaluation: { [unit]: escaped, [stan]: [escaped, killed].join("\n") }, runDetails });
    document.querySelectorAll<HTMLButtonElement>(".mutation-item")[1].click();
    document.querySelectorAll<HTMLButtonElement>(".obs button[aria-expanded]")[1].click();
    expect(runDetails).not.toHaveBeenCalled();
    const [toggle] = Array.from(document.querySelectorAll<HTMLElement>("#observation-2 summary")).filter(
        (s) => s.textContent === "Run details",
    );
    toggle.click();

    await vi.waitFor(() =>
        expect(texts(".run-metadata dd")).toEqual([
            "brick-money",
            "abc",
            " M <b>edit</b>",
            "def",
            "PHP 8.4",
            "dev-master",
            "PHPStan 2",
            "Plus",
            "2 of 3",
            "reverse",
            "reuse",
            "5",
            "5 escaped",
        ]),
    );
    expect(document.querySelector(".run-metadata b")).toBeNull();
    expect(texts(".obs details details pre")).toEqual([
        "pcov",
        JSON.stringify(["bin/infection", "a b"], null, 2),
        JSON.stringify({ timeout: 25 }, null, 2),
    ]);
    expect(runDetails.mock.calls).toEqual([[stan, "run-2"]]);
});

test("unknown run details leave the mutation available to review", async () => {
    await load({ evaluation: { [unit]: escaped } });
    const summaries = document.querySelectorAll<HTMLElement>(".obs summary");
    summaries[summaries.length - 1].click();
    await vi.waitFor(() =>
        expect(texts(".obs details p")).toEqual(["Run details are unavailable for this observation."]),
    );
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
});

test("evaluation restores the selected series and limits choices to available combinations", async () => {
    await load({
        query: `?tab=metrics&series=${stan}`,
        evaluation: { [unit]: escaped, [stan]: [escaped, killed].join("\n"), "infection/phpunit/TrueValue": other },
    });
    expect(texts("#evaluation-test-framework option")).toEqual(["All", "PHPUnit", "PHPStan"]);
    expect(el<HTMLSelectElement>("evaluation-test-framework").value).toBe("phpstan");
    expect(texts("#stats .chip")).toEqual(["Runs: 2", "Mutations: 1"]);
    expect(el("metrics-scope").hidden).toBe(true);
    change("evaluation-project", "infection");
    expect(texts("#evaluation-test-framework option")).toEqual(["PHPUnit"]);
    expect(texts("#evaluation-mutator option")).toEqual(["TrueValue"]);
    expect(new URL(location.href).searchParams.get("series")).toBe("infection/phpunit/TrueValue");
    expect(texts("#stats .chip")).toEqual(["Runs: 1", "Mutations: 1"]);
});

test("evaluation disables only the dropdowns with a single choice as the test framework changes", async () => {
    await load({ evaluation: { [unit]: escaped, [stan]: killed, "brick-money/phpunit/TrueValue": other } });
    const project = el<HTMLSelectElement>("evaluation-project");
    const testFramework = el<HTMLSelectElement>("evaluation-test-framework");
    const mutator = el<HTMLSelectElement>("evaluation-mutator");

    expect(project.disabled).toBe(true);
    expect(testFramework.disabled).toBe(false);
    expect(mutator.disabled).toBe(false);

    change("evaluation-test-framework", "phpstan");
    expect(mutator.disabled).toBe(true);

    change("evaluation-test-framework", "phpunit");
    expect(mutator.disabled).toBe(false);
});

const trueValue = "brick-money/phpunit/TrueValue";

test("evaluation defaults to All in every dropdown with multiple choices", async () => {
    await load({
        evaluation: { [unit]: escaped, [stan]: killed, [trueValue]: other, "infection/phpunit/Plus": escaped },
    });

    const controls = document.querySelectorAll<HTMLSelectElement>("#evaluation-controls select");
    expect(Array.from(controls, (select) => select.value)).toEqual(["*", "*", "*"]);
    expect(new URL(location.href).searchParams.get("series")).toBe("*/*/*");
    expect(visibleMutationLabels()).toHaveLength(4);
});

test("switching projects defaults to All when the previous mutator is unavailable", async () => {
    const plus = escaped.replace("src/Example.php", "/work/lib/Example.php").replace("vendor/bin", "/work/vendor/bin");
    await load({
        query: "?series=infection/phpunit/Minus",
        evaluation: { "infection/phpunit/Minus": killed, [unit]: plus, [trueValue]: `invalid\n${other}` },
    });

    change("evaluation-project", "brick-money");
    expect(el<HTMLSelectElement>("evaluation-mutator").value).toBe("*");
    expect(texts(".mutation-item .loc")).toEqual(["lib/Example.php:12", "src/Other.php:4"]);
    expect(el("warnings").textContent).toContain("Line 1");
});

test("All combines the current framework's mutations and saves reviews to their original series", async () => {
    const destinations: string[] = [];
    await load({
        query: `?series=${unit}`,
        evaluation: { [unit]: escaped, [trueValue]: other, [stan]: killed },
        destinations,
    });
    expect(texts("#evaluation-mutator option")).toEqual(["All", "Plus", "TrueValue"]);
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);

    change("evaluation-mutator", "*");
    expect(visibleMutationLabels()).toEqual(["mutation-1", "mutation-2"]);
    expect(texts(".mutation-item .mutation-id + .mutator")).toEqual(["Plus", "TrueValue"]);
    expect(new URL(location.href).searchParams.get("series")).toBe("brick-money/phpunit/*");
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    document.querySelectorAll<HTMLButtonElement>(".mutation-item")[1].click();
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    expect(el("review-progress-label").textContent).toBe("2 / 2 reviewed");
    const selected = document.querySelector(".mutation-item[aria-current=true]");
    change("review-rationale", "check this");
    expect(document.querySelector(".mutation-item[aria-current=true]")).toBe(selected);
    change("evaluation-mutator", "TrueValue");
    expect(el<HTMLInputElement>("review-rationale").value).toBe("check this");
    document.querySelector<HTMLInputElement>('input[name="classification"]:checked')?.click();
    change("evaluation-mutator", "*");
    expect(el<HTMLInputElement>("review-rationale").value).toBe("");
    expect(el("review-progress-label").textContent).toBe("1 / 2 reviewed");
    await vi.waitFor(() => expect(destinations).toEqual([unit, trueValue, trueValue, trueValue]));

    change("evaluation-test-framework", "phpstan");
    expect(texts("#evaluation-mutator option")).toEqual(["Plus"]);
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
    expect(el("review-progress-label").textContent).toBe("0 / 1 reviewed");
});

test("All restores combined metrics and compares each mutator separately", async () => {
    await load({
        query: "?tab=metrics&series=brick-money/phpunit/*",
        evaluation: { [unit]: escaped, [trueValue]: other.replace("run-1", "run-2"), [stan]: killed },
    });
    expect(texts("#stats .chip")).toEqual(["Runs: 2", "Mutations: 2"]);
    document.querySelector<HTMLButtonElement>('[data-tab="compare"]')?.click();
    expect(texts("#evaluation-compare h3")).toEqual([
        "Plus · Test Framework outcomes · 1 mutation",
        "TrueValue · Test Framework outcomes · 1 mutation",
    ]);
    expect(texts(".evaluation-outcomes td")).toEqual(["escaped", "killed by tests", "syntax error"]);
    document.querySelectorAll<HTMLButtonElement>(".evaluation-outcomes button")[2].click();
    expect(visibleMutationLabels()).toEqual(["mutation-2"]);
    expect(new URL(location.href).searchParams.get("series")).toBe(trueValue);
    expect(texts("#evaluation-compare h3")).toEqual(["TrueValue · Test Framework outcomes · 1 mutation"]);
});

test("All projects and test frameworks keep shared IDs, reviews and paths separate", async () => {
    const infection = "infection/phpunit/Plus";
    const destinations: string[] = [];
    const posts = await load({
        evaluation: {
            [unit]: escaped.replace("src/", "/money/lib/").replace("vendor/bin", "/money/vendor/bin"),
            [stan]: killed.replace("src/", "/money/lib/"),
            [infection]: escaped.replace("src/", "/infection/app/").replace("vendor/bin", "/infection/vendor/bin"),
        },
        destinations,
    });

    expect(texts("#evaluation-project option")).toEqual(["All", "brick-money", "infection"]);
    change("evaluation-test-framework", "phpunit");
    expect(texts(".mutation-item .mutator")).toEqual(["Plus · brick-money · PHPUnit", "Plus · infection · PHPUnit"]);
    expect(texts(".mutation-item .loc")).toEqual(["lib/Example.php:12", "app/Example.php:12"]);
    change("evaluation-test-framework", "*");
    expect(texts("#evaluation-mutator option")).toEqual(["Plus"]);
    expect(visibleMutationLabels()).toEqual(["mutation-1", "mutation-1", "mutation-1"]);
    expect(texts(".mutation-item .mutator")).toEqual([
        "Plus · brick-money · PHPUnit",
        "Plus · brick-money · PHPStan",
        "Plus · infection · PHPUnit",
    ]);
    expect(new URL(location.href).searchParams.get("series")).toBe("*/*/Plus");
    document.querySelectorAll<HTMLButtonElement>(".mutation-item")[1].click();
    expect(texts(".mutation-header h2")).toEqual(["Plus · brick-money · PHPStan"]);
    expect(texts(".mutation-header .loc")).toEqual(["lib/Example.php:12–12"]);
    expect(texts(".mutation-header .mutation-id code")).toEqual(["mutation-1"]);
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    change("review-rationale", "PHPStan only");
    document.querySelectorAll<HTMLButtonElement>(".mutation-item")[2].click();
    expect(el<HTMLTextAreaElement>("review-rationale").value).toBe("");
    expect(el("review-progress-label").textContent).toBe("1 / 3 reviewed");
    await vi.waitFor(() => expect(destinations).toEqual([stan, stan]));
    expect(posts[1]).toMatchObject({ mutationId: "mutation-1", rationale: "PHPStan only" });

    change("evaluation-project", "brick-money");
    expect(texts(".mutation-item .mutator")).toEqual(["Plus · brick-money · PHPUnit", "Plus · brick-money · PHPStan"]);
    change("evaluation-test-framework", "phpstan");
    expect(el<HTMLTextAreaElement>("review-rationale").value).toBe("PHPStan only");
    change("evaluation-project", "infection");
    expect(el<HTMLSelectElement>("evaluation-test-framework").disabled).toBe(true);
    expect(el("review-progress-label").textContent).toBe("0 / 1 reviewed");
});

test("restores All across every dropdown and compares frameworks once per project and mutator", async () => {
    await load({
        query: "?tab=metrics&series=*/*/*",
        evaluation: { [unit]: escaped, [stan]: killed, [trueValue]: other, "infection/phpunit/Plus": escaped },
    });
    expect(texts("#stats .chip")).toContain("Mutations: 4");
    expect(texts("#evaluation-mutator option")).toEqual(["All", "Plus", "TrueValue"]);
    document.querySelector<HTMLButtonElement>('[data-tab="compare"]')?.click();
    expect(texts("#evaluation-compare h3")).toEqual([
        "brick-money · Plus · Test Framework outcomes · 1 mutation",
        "brick-money · TrueValue · Test Framework outcomes · 1 mutation",
        "infection · Plus · Test Framework outcomes · 1 mutation",
    ]);
    expect(texts(".evaluation-outcomes td")).toEqual(["escaped", "killed by tests", "syntax error", "escaped"]);
    document.querySelectorAll<HTMLButtonElement>(".evaluation-outcomes button")[3].click();
    expect(new URL(location.href).searchParams.get("series")).toBe("infection/phpunit/Plus");
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
});

test("switching series flushes a pending edit to its original test framework for a shared ID", async () => {
    const destinations: string[] = [];
    const posts = await load({ evaluation: { [unit]: escaped, [stan]: killed }, destinations });
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    change("review-rationale", "why");
    change("evaluation-test-framework", "phpstan");
    expect(el<HTMLInputElement>("review-rationale").value).toBe("");
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    change("evaluation-test-framework", "phpunit");
    expect(el<HTMLInputElement>("review-rationale").value).toBe("why");
    await vi.waitFor(() => expect(destinations).toEqual([unit, unit, stan]));
    expect(posts[1].rationale).toBe("why");
});

test("evaluation compares the union of IDs and opens the selected outcome even with filters", async () => {
    await load({
        query: "?tab=compare&q=absent&classification=actionable",
        evaluation: {
            [unit]: [escaped, killed].join("\n"),
            [stan]: [escaped.replace("mutation-1", "mutation-2"), escaped, escaped.replace("run-1", "run-2")].join(
                "\n",
            ),
        },
    });
    expect(texts(".evaluation-outcomes thead th")).toEqual(["Mutation", "PHPUnit", "PHPStan"]);
    expect(texts(".evaluation-outcomes td")).toEqual(["escaped, killed by tests", "escaped × 2", "—", "escaped"]);
    document.querySelector<HTMLButtonElement>(".evaluation-outcomes button")?.click();
    expect(el("tab-review").classList.contains("active")).toBe(true);
    expect(el<HTMLInputElement>("search").value).toBe("");
    expect(el<HTMLSelectElement>("filter-classification").value).toBe("all");
    document.querySelector<HTMLButtonElement>(".evaluation-outcomes td:last-child button")?.click();
    expect(el<HTMLSelectElement>("evaluation-test-framework").value).toBe("phpstan");
    expect(document.querySelector(".mutation-item[aria-current=true]")).toBe(
        document.querySelectorAll(".mutation-item")[1],
    );
});

test("a missing report leaves other series available", async () => {
    await load({ evaluation: { [unit]: null, [stan]: escaped } });
    expect(el("warnings").textContent).toContain(`${unit}: Missing report`);
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
});

test("an empty evaluation explains why there is nothing to review", async () => {
    await load({ evaluation: {} });
    expect(el("empty-state-message").textContent).toContain("no completed series");
});

test("the picker links to reports and summarises the available evaluation combinations", async () => {
    await load({
        catalog: [
            { name: "evaluation", modified: 3, series: [unit, stan], rounds: 2 },
            { name: "a & b.jsonl", modified: 2 },
            { name: "broken", modified: 0, error: "Invalid evaluation manifest" },
        ],
    });
    expect(el("report-picker").hidden).toBe(false);
    expect(texts("#report-list a[href]")).toEqual(["evaluation", "a & b.jsonl"]);
    expect(document.querySelectorAll<HTMLAnchorElement>("#report-list a")[1].search).toBe("?report=a%20%26%20b.jsonl");
    expect(texts("#report-list span")).toEqual([
        "Evaluation · brick-money · PHPUnit, PHPStan · Plus · 2 rounds · 2 series",
        "Standalone report",
        "Invalid evaluation manifest",
    ]);
});

test("an empty picker explains where to add reports", async () => {
    await load({ catalog: [] });
    expect(el("empty-state-message").textContent).toContain("devTools/mutator-performance-review/var/reports/");
});

test("classification combines with status and search and leaves metrics and progress unfiltered", async () => {
    await load({
        query: "?classification=actionable",
        reviews: JSON.stringify({
            "mutation-1": { classification: "actionable — tests" },
            "mutation-2": { classification: "actionable — subject" },
            "mutation-3": { classification: "cannot determine" },
        }),
    });
    expect(visibleMutationLabels()).toEqual(["mutation-1", "mutation-2"]);
    change("filter-classification", "actionable — subject");
    expect(visibleMutationLabels()).toEqual(["mutation-2"]);
    expect(el("detail").textContent).toContain("ID: mutation-2");
    expect(new URL(location.href).searchParams.get("classification")).toBe("actionable — subject");
    change("filter-status", "unstable");
    expect(visibleMutationLabels()).toEqual([]);
    expect(el("detail").textContent).toContain("No mutations match");
    change("filter-status", "all");
    change("search", "other.php");
    expect(visibleMutationLabels()).toEqual(["mutation-2"]);
    change("filter-classification", "cannot determine");
    expect(visibleMutationLabels()).toEqual([]);
    change("search", "");
    expect(visibleMutationLabels()).toEqual(["mutation-3"]);
    expect(el("review-progress-label").textContent).toBe("3 / 3 reviewed");
    document.querySelector<HTMLButtonElement>('[data-tab="metrics"]')?.click();
    expect(el("metrics-review-progress-label").textContent).toBe("3 / 3 reviewed");
    change("filter-classification", "all");
    expect(new URL(location.href).searchParams.has("classification")).toBe(false);
});

test("non-actionable filters include automatic exclusions and only matching saved reviews", async () => {
    await load({
        report: `${ignoredReport}
${sample}`,
        reviews: JSON.stringify({
            "mutation-1": { classification: "non-actionable — already tested" },
            "mutation-2": { classification: "non-actionable — equivalent" },
        }),
    });
    change("filter-classification", "non-actionable");
    expect(visibleMutationLabels()).toEqual(["a · Ignored", "mutation-1", "mutation-2"]);
    change("filter-classification", "non-actionable — ignored");
    expect(visibleMutationLabels()).toEqual(["a · Ignored"]);
    change("filter-classification", "non-actionable — already tested");
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
});

test("classification follows review edits independently for each test framework", async () => {
    await load({ evaluation: { [unit]: escaped, [stan]: killed } });
    document.querySelector<HTMLInputElement>('input[name="classification"]')?.click();
    change("filter-classification", "actionable — tests");
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
    change("evaluation-test-framework", "phpstan");
    expect(visibleMutationLabels()).toEqual([]);
    change("evaluation-test-framework", "phpunit");
    expect(visibleMutationLabels()).toEqual(["mutation-1"]);
    document.querySelector<HTMLInputElement>('input[name="classification"]:checked')?.click();
    expect(visibleMutationLabels()).toEqual([]);
});
