# Mutator performance review

The Infection team uses this internal tool to classify mutations from the
append-only mutator-performance JSONL report.

The app supports desktop browsers only. Reviewing diffs alongside test output
and comparing dense charts across mutators requires a large screen. Phones and
tablets, including iPads, are outside the supported scope.

The app uses a light color scheme only. For a tool used by one team, the cost
of maintaining a second palette and checking contrast across charts, diffs and
controls outweighs the benefit.

```bash
make mutator-performance-review
```

Open <http://localhost:8000>. Docker Compose starts Vite and the Hono API on
Node.js 26. Docker is the only local prerequisite.

## Select a report

Use reports you generated locally. The app assumes trusted files. See
[Sharing evaluations safely](../../doc/mutator-performance-tooling.md#sharing-evaluations-safely)
before considering a report from someone else.

The picker lists reports in `devTools/mutator-performance-review/var/reports/`,
most recently updated first. Choose a report to open it. Bookmark the URL to
return to that report or use **Change report** to reopen the picker.

- **Standalone reports** are JSONL files directly under `reports/`. To generate
  one, set `logs.mutatorPerformance` to a JSONL path in that directory. For a report
  named `example.jsonl`, the app saves reviews in `example-reviews.json`.
- **Evaluation reports** are directories directly under `reports/` containing `runs.jsonl`.
  [`run-evaluation`](../../tests/mutator-evaluation/README.md#run-an-evaluation) creates
  them there automatically. To import an earlier evaluation, copy its whole directory.

Refresh the picker after adding reports. The server can stay running.

## Save automated reviews

After generating a report, ask Codex or Claude Code to review it with
[`review-mutator-report`](../../.codex/skills/review-mutator-report/SKILL.md).
For example, in Codex use `$review-mutator-report Review the match-arms evaluation`.
The skill saves completed judgements as `Automated` and preserves existing reviews.
Ask for a read-only preview to see the findings without saving them.

Finish any manual edits before starting the automated review. Reload the report
afterwards to see the new classifications and updated progress.

## Review an evaluation

A **Test Framework** is any tool Infection uses to evaluate mutants. In the current setup,
PHPUnit runs tests and PHPStan analyses the code. Each has its own results and reviews.

The app reads `runs.jsonl` and loads each distinct series once.
Reload the page to pick up additional rounds.

- Choose a **Project**, **Test Framework** and **Mutator** to scope Review and Metrics.
  Each dropdown defaults to **All** when it has multiple choices and is disabled
  when it has only one. Opening a bookmarked URL restores the saved selection.
- Review and Metrics count each mutation once per series. For example, selecting
  **All** test frameworks lists a mutation checked by PHPUnit and PHPStan twice.
  Each entry shows its project and test framework and has its own review.
- Expand **Run details** in Observations to check the project revision, PHP,
  Infection and test framework versions, and the results for the whole run.
  For repeated observations, expand the relevant run first. The Infection
  command and resolved configuration describe the whole run. The command under
  **Process output and command line** belongs to the individual mutant.
- **Compare** shows test framework outcomes side by side in a separate table for
  each project and mutator. Each row represents one mutation ID. Counts group repeated
  outcomes across rounds. Select an outcome to review the mutation for that test framework.
- Each series has its own `reviews.json` next to `observations.jsonl`. A review
  applies across rounds within that series. PHPUnit and PHPStan keep separate
  reviews even when the mutation ID matches.

## Filter the Review tab

For either report format, combine the search box and review status with
**Classification**. Choose **Actionable** to see all proposed improvements,
or **Actionable — tests** to focus on test and static analysis changes.
**Non-actionable** includes automatic exclusions. **Cannot determine** shows
completed reviews where the evidence was insufficient.

The filters narrow the sidebar within the selected series. The progress bar,
Metrics and Compare still cover the full selection.

## Using a single report

A progress bar above the sidebar ("N / M reviewed") tracks how much of the
review is done — that's the point of this tab, so it's visible there rather than
tucked away in Metrics. A circle marks an unreviewed mutation and a check mark
indicates a review. An exclamation mark flags an unstable outcome independently
of the review status.

1. The sidebar shows each mutation’s full ID, mutator name and source location.
   Search by mutator, file, or mutation ID, or filter to unreviewed, reviewed,
   unstable, ignored or disputed mutations.
   The sidebar and detail header show paths relative to the project. The app infers the
   root from the recorded Composer `vendor/bin` path. If it cannot find the root,
   it shows the path from `src/` when available and otherwise keeps the recorded path.
   The source location in the detail header is a
   `phpstorm://` link that jumps straight to that file and line, if PhpStorm's
   protocol handler is set up on the machine the browser is running on.
2. Read the diff and the outcome in **Observations**. For repeated runs,
   expand a run to see its details. **Unstable** means the recorded outcomes
   differ. The duration covers the last process, excluding queue time.
   **Selected tests** lists the tests Infection selected and their timings
   from the original run. A mutant run can stop before all selected tests run.
   **Process output and command line** shows the recorded output as plain text.
   Use the copy icon beside the mutation ID, run ID or command line to copy the full value.
   Record a classification, rationale, proposed improvement and uncertainty.
   Each classification includes a definition.
3. Select a classification to save the review. Select it again to remove the
   review. Text edits save after a short pause or when you switch mutations
   or views. Wait for "Saved" or "Removed" before closing the page. If a save
   fails, the message identifies the affected mutation. Check the server and
   edit that review again to retry.
4. The Metrics tab has a **Scope** selector at the top: "All mutators", or one
   mutator at a time. It re-scopes the whole tab — chips, status donut, review
   progress, and every card — so the same, single set of formulas is applied to
   a smaller population rather than computed a second way. Each option shows
   that mutator's mutation count, because that count is the sample size behind
   every rate on the page: 100% validity over 3 mutations and over 300 look
   identical on a card otherwise.
5. The Compare tab charts the same metrics with one bar per mutator. Expand
   **Chart data** to read the values in a table. Each chart is ranked by
   its own value, largest first, with ties falling back to the mutator name.
   Behind the bars, a band marks where the middle half of the mutators sit
   (P25–P75) and a line marks the median, so a bar can be read as typical or not
   rather than only as higher or lower than its neighbour. "Minimum mutations"
   drops the long tail of mutators with too little evidence to compare.
   Syntactic validity, Instability, and the non-actionable subcategories
   chart only the mutators away from target — below 100% for the first, above 0%
   for the rest — because a wall of identical bars is not a comparison; each
   says so in its heading as well as in the count of the rest.
6. After appending a new Infection run, a plain browser reload picks it up —
   tab, search, status and classification filters, metrics scope, and the Compare tab's minimum all
   survive it (they live in the URL query string, restored on load). There's no
   export step — no separate "reload" button either, both would just duplicate
   what a reload already does — `mutator-performance-reviews.json` is
   already the file to read, share, or join with the raw observations; open it
   directly.

## Reviewing exclusions

The **Ignored** filter lists mutations that Infection ignored in every run.
Their observations open alongside the diff so you can check each annotation,
reason code, explanation and matching regex. The tool automatically counts
these mutations as reviewed and classifies them as `non-actionable — ignored`.
A mutation with both ignored and evaluated runs still needs a manual review.

To challenge the justification, explain why in **Dispute this exclusion**.
The **Disputed exclusions** filter lists mutations with a saved explanation.
Clearing that field withdraws the dispute. Neither action changes the
classification, the developer's justification or the actionability rate.

**Metrics** counts each ignored mutation once in the total and once for each
distinct reason code across runs. For example, two annotations with the same
code on one mutation contribute one to that code's count. A mutation with
two different codes contributes to both counts. **No reason code** covers
mutations with no recorded code, including regex-only exclusions.

## Development

Vite serves `src/client/index.html` at `/`. It updates the browser when
you edit the HTML, CSS or client modules, including imports from `src/shared/`.
Hono handles the API routes in `src/server.ts`. Vite loads server edits on the
next request. Restart with `make mutator-performance-review` after changing
dependencies, Vite configuration, the Makefile or the Dockerfile.

Vitest covers report parsing, metrics, autosave and the Hono routes. The route
tests use temporary files. Client tests load the page in memory with Happy DOM
and check filters, review edits, chart data and drawing calculations without
starting a browser. Check layout and the rendered charts manually in a desktop
browser.

From the repository root, run the checks in Docker.

```bash
docker compose run --rm --build mutator-performance-review make check
```

For local development in `devTools/mutator-performance-review/`, use GNU Make,
Node.js 26.15.1 and npm 11.21.3 to match the Docker image. npm enforces engine
requirements, checks peer dependencies and blocks Git dependencies. A seven-day
cooldown applies when npm resolves new versions.

Targets that use local tools run `npm clean-install` automatically when
`node_modules` is missing or when `package.json`, `package-lock.json` or
`.npmrc` is newer than npm's installed lockfile. Use `make install` to run this
check separately.

```bash
make check
make serve
```

Run `make help` to list the main targets. Use `make cs` locally to apply
formatting. `make cs-check` checks formatting without writing files.

`make check` runs `make autoreview`, `make test-unit` (Vitest) and
`make test-stryker`. For a quick test run, use `make test-unit` alone.

The autoreview target checks formatting, TypeScript types and Biome lint, then
runs `make audit`. The audit uses `npm audit --omit=dev` to check Hono, Chart.js
and their dependencies. Run `npm audit` separately to include development tools
such as Vite, its Hono plugin and Stryker.

### Tool caches

Compose mounts `devTools/mutator-performance-review/var/` so local commands
and containers share the same files. npm uses `var/cache-npm/` in this tool.
The Docker image build uses a separate BuildKit cache because Compose mounts
only apply at runtime.

The Make targets for Biome set its cache root and log directory to
`var/cache-biome/`. Formatting and linting can leave this directory empty.
Vite and Vitest keep their caches under `node_modules/`.

### Mutation testing

Run `make test-stryker` locally or use Docker from the repository root.

```bash
docker compose run --rm --build mutator-performance-review make test-stryker
```

Stryker mutates the client, server and shared TypeScript code and runs the
relevant Vitest tests for each mutant. It skips tests and type declarations.

Both `make check` and `make test-stryker` reuse previous results for unchanged
mutants and tests. Run `make test-stryker-full` to run every mutant and refresh
the cache, for example after updating dependencies.

Stryker writes two files in the tool's `var/` directory.

- `stryker-incremental.json` stores the results for the next run.
- `stryker.html` shows the score per file, surviving mutants and covering tests.
