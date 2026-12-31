import { BAD_STATUSES, STATUS } from "../shared/metrics.ts";
import type { Observation, RunDetails } from "../shared/types.ts";
import { copyable } from "./dom.ts";
import { testFrameworkName } from "./evaluation.ts";
import { seriesUrl } from "./reports.ts";

function renderExclusions(obs: Observation): HTMLUListElement {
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
    return exclusions;
}

function statusLabel(status: string): HTMLSpanElement {
    const label = document.createElement("span");
    label.className = "status";
    if (BAD_STATUSES.has(status)) label.classList.add("bad");
    if (status === STATUS.KILLED_BY_TESTS || status === STATUS.KILLED_BY_STATIC_ANALYSIS) label.classList.add("good");
    label.textContent =
        status === STATUS.KILLED_BY_STATIC_ANALYSIS
            ? "Killed by static analysis"
            : status.charAt(0).toUpperCase() + status.slice(1);
    return label;
}

function duration(obs: Observation): string {
    const seconds = obs.decisiveProcess?.runtimeSeconds;
    if (seconds == null) return "—";
    if (seconds >= 1) return `${seconds.toFixed(2)} s`;
    if (seconds > 0 && seconds < 0.001) return "<1 ms";
    return `${Math.round(seconds * 1000)} ms`;
}

function disclosure(label: string): HTMLDetailsElement {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = label;
    details.append(summary);
    return details;
}

function missingOutputMessage(obs: Observation): string {
    if (obs.decisiveProcess) return "The report contains no output for this process.";
    if (obs.detectionStatus === STATUS.IGNORED)
        return "No process output. Infection ignored this mutation before evaluation.";
    if (obs.detectionStatus === STATUS.NOT_COVERED) return "No process output. No tests cover this mutation.";
    return "No process output. The report contains no evaluation attempt for this run.";
}

function renderRunMetadata({ run, settings, project, configuration }: RunDetails): DocumentFragment {
    const content = document.createDocumentFragment();
    const [name, framework, mutator] = run.series.split("/");
    const version = framework === "phpunit" || framework === "phpstan" ? project?.[framework] : undefined;
    const facts = document.createElement("dl");
    facts.className = "run-metadata";
    function fact(label: string, value: string | number | undefined) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value ?? "Not recorded");
        facts.append(term, description);
    }

    fact("Project", name);
    fact("Git revision", project?.revision);
    fact("Working tree", project?.changes === "" ? "Clean" : project?.changes);
    fact("Composer lock hash", project?.composerLockBlob);
    fact("PHP", settings?.php?.split("\n")[0]);
    fact("Infection", settings?.infection);
    fact("Test Framework", version ?? testFrameworkName(framework));
    fact("Mutator", mutator);
    fact("Round", run.round && settings?.repetitions ? `${run.round} of ${settings.repetitions}` : run.round);
    fact("Run order", settings?.order);
    fact("Cache policy", settings?.cache);
    fact("Mutations in run", run.mutations);
    if (run.statuses)
        fact(
            "Outcomes",
            Object.entries(run.statuses)
                .map(([status, count]) => `${count} ${status}`)
                .join(" · "),
        );
    content.append(facts);

    function section(label: string, text: string) {
        const details = disclosure(label);
        const block = document.createElement("pre");
        block.className = "output";
        block.textContent = text;
        details.append(block);
        content.append(details);
    }
    if (settings?.extensions) section("PHP extensions", settings.extensions.join("\n"));
    if (run.command) section("Infection command and arguments", JSON.stringify(run.command, null, 2));
    if (configuration) section("Resolved Infection configuration", JSON.stringify(configuration, null, 2));
    return content;
}

function runDetails(series: string, runId: string): HTMLDetailsElement {
    const details = disclosure("Run details");
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    details.append(message);
    details.ontoggle = async () => {
        if (!details.open) return;
        details.ontoggle = null;
        message.textContent = "Loading run details…";
        try {
            const response = await fetch(seriesUrl("run", series, runId));
            if (!response.ok) {
                message.textContent = "Run details are unavailable for this observation.";
                return;
            }
            message.replaceWith(renderRunMetadata(await response.json()));
        } catch {
            message.textContent = "Could not load run details.";
        }
    };
    return details;
}

function observationDetails(obs: Observation, series?: string): HTMLDivElement {
    const body = document.createElement("div");
    body.append(copyable("Run ID", obs.runId));
    if (obs.detectionStatus === STATUS.IGNORED) body.append(renderExclusions(obs));

    if (obs.tests.length) {
        const tests = disclosure(`Selected tests (${obs.tests.length})`);
        const list = document.createElement("ul");
        list.className = "tests";
        for (const test of obs.tests) {
            const item = document.createElement("li");
            item.textContent = test.method;
            if (test.executionTimeSeconds != null) item.append(` (${test.executionTimeSeconds}s)`);
            list.append(item);
        }
        tests.append("Times come from the original test run. The mutant run may have stopped early.", list);
        body.append(tests);
    }

    const process = obs.decisiveProcess;
    const hasOutput = process?.output?.trim();
    if (!hasOutput) {
        const message = document.createElement("p");
        message.className = "missing-output";
        message.textContent = missingOutputMessage(obs);
        body.append(message);
    }
    if (process && (hasOutput || process.commandLine)) {
        const details = disclosure(hasOutput ? "Process output and command line" : "Command line");
        if (hasOutput) {
            const output = document.createElement("pre");
            output.className = "output";
            output.textContent = process.output;
            details.append(output);
        }
        if (process.commandLine) details.append(copyable("Command line", process.commandLine));
        body.append(details);
    }
    if (series) body.append(runDetails(series, obs.runId));
    return body;
}

function runTable(observations: Observation[], series?: string): HTMLTableElement {
    const table = document.createElement("table");
    table.innerHTML = `<thead><tr><th>Run</th><th>Detection status</th><th>Duration</th><th>Selected tests</th></tr></thead>`;
    const body = table.createTBody();
    for (const [index, obs] of observations.entries()) {
        const row = body.insertRow();
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.textContent = `Run ${index + 1}`;
        row.insertCell().append(toggle);
        row.insertCell().append(statusLabel(obs.detectionStatus));
        row.insertCell().textContent = duration(obs);
        row.insertCell().textContent = String(obs.tests.length);

        const details = body.insertRow();
        details.id = `observation-${index + 1}`;
        const cell = details.insertCell();
        cell.colSpan = 4;
        cell.append(observationDetails(obs, series));
        toggle.setAttribute("aria-controls", details.id);
        function expand(open: boolean) {
            details.hidden = !open;
            toggle.setAttribute("aria-expanded", String(open));
        }
        expand(obs.detectionStatus === STATUS.IGNORED);
        toggle.onclick = () => expand(details.hidden === true);
    }
    return table;
}

export function renderObservations(observations: Observation[], series?: string): HTMLDivElement {
    const card = document.createElement("div");
    card.className = "card obs";
    card.innerHTML = "<h2>Observations</h2>";
    const summary = document.createElement("div");
    summary.className = "outcome";
    summary.append("Detection status: ");
    const first = observations[0];
    const unstable = observations.some((obs) => obs.detectionStatus !== first.detectionStatus);
    if (unstable) {
        const warning = document.createElement("strong");
        warning.textContent = "Unstable";
        summary.append(warning);
    } else {
        summary.append(statusLabel(first.detectionStatus));
    }
    card.append(summary);
    if (observations.length === 1) {
        summary.append(" · 1 run");
        if (first.decisiveProcess?.runtimeSeconds != null) summary.append(` · ${duration(first)}`);
        card.append(observationDetails(first, series));
    } else {
        summary.append(` · ${observations.length} runs`);
        card.append(runTable(observations, series));
    }
    return card;
}
