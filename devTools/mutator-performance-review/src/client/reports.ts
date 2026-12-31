import type { ReportEntry, ReviewRecord } from "../shared/types.ts";
import { el } from "./dom.ts";
import { testFrameworkName } from "./evaluation.ts";

export const reportName = new URL(location.href).searchParams.get("report");

export function seriesUrl(
    resource: "evaluation" | "report" | "reviews" | "run",
    series?: string,
    runId?: string,
): string {
    if (!reportName) throw new Error("Select a report first");
    const params = new URLSearchParams({ report: reportName });
    if (series) params.set("series", series);
    if (runId) params.set("runId", runId);
    return `/api/${resource}?${params}`;
}

export async function persistReview(record: ReviewRecord, series?: string): Promise<void> {
    const response = await fetch(seriesUrl("reviews", series), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(record),
        keepalive: document.hidden,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

function describeReport(entry: ReportEntry): string {
    if (entry.error) return entry.error;
    if (!entry.series) return "Standalone report";
    const parts = entry.series.map((key) => {
        const [project, testFramework, mutator] = key.split("/");
        return [project, testFrameworkName(testFramework), mutator];
    });
    const dimensions = [0, 1, 2].map((index) => [...new Set(parts.map((values) => values[index]))].join(", "));
    return [
        "Evaluation",
        ...dimensions,
        `${entry.rounds} round${entry.rounds === 1 ? "" : "s"}`,
        `${parts.length} series`,
    ]
        .filter(Boolean)
        .join(" · ");
}

export async function showReports() {
    const response = await fetch("/api/reports");
    if (!response.ok) throw new Error(await response.text());
    const entries: ReportEntry[] = await response.json();
    if (!entries.length) {
        el("empty-state-message").textContent =
            "No reports yet. Add a JSONL file or evaluation directory to devTools/mutator-performance-review/var/reports/ and reload.";
        return;
    }
    const list = el("report-list");
    for (const entry of entries) {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.textContent = entry.name;
        if (!entry.error) link.href = `?report=${encodeURIComponent(entry.name)}`;
        const details = document.createElement("span");
        details.textContent = describeReport(entry);
        row.append(link, details);
        list.append(row);
    }
    el("empty-state").hidden = true;
    el("report-picker").hidden = false;
}
