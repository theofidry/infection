# Mutator Performance Evaluation Tooling

This document describes the reporting and review tools available for applying the
[Mutator Evaluation Methodology](mutator-evaluation-methodology.md) and the [work still needed](#roadmap).

The workflow can be developed against a small subset of Infection before it is used for a corpus evaluation. Such a
run validates the tools and their interoperability; its results are not sufficient evidence for a decision about a
mutator.

## Study Records

The [methodology](mutator-evaluation-methodology.md#study-records) defines what contributors need to verify.
The following fields can be kept together with the observations or linked to them through identifiers.

- For each **run**, record the run ID, subject and revision, PHP and Infection versions, enabled mutator,
  evaluator and its version, configuration, timeout and worker count.
- For each **mutation**, record the mutator name, mutation ID, source location and diff.
- For each **ignored mutation**, record the [source of the exclusion](#reporting-ignored-mutations)
  and any reason the developer supplied.
- For each **evaluation**, link the run and mutation IDs to the final detection status, total evaluation cost
  and individual attempts. Record the selected test count when applicable. Keep each attempt's outcome, wall
  time, peak resident memory and early termination information, along with matched baselines when available.
- For each **review**, link the automated judgement and rationale to the distinct mutation, subject and
  evaluator. Retain the proposed improvement, uncertainty, [test verification results](#actionability-reviews)
  and any human override.

The initial JSONL report supplies part of this information. The [roadmap](#roadmap) covers the remaining work.

## Initial JSONL Report

The first report contains one JSON object per generated mutation. It exposes the observations Infection already has
after mutation testing without calculating study metrics or collecting human classifications. Infection assigns one
run ID per invocation and includes it in every record. Subsequent invocations append observations to the configured
file, allowing review assignments and classifications to be joined by run ID and mutation ID.

Each line has the following shape:

```json
{
    "runId": "0199…",
    "mutation": {
        "id": "8f4c…",
        "mutatorName": "Plus",
        "mutatorClass": "Infection\\Mutator\\Arithmetic\\Plus",
        "source": {
            "file": "src/Example.php",
            "startLine": 12,
            "endLine": 12
        },
        "diff": "@@ …"
    },
    "tests": [
        {
            "method": "ExampleTest::test_it_adds",
            "file": "tests/ExampleTest.php",
            "executionTimeSeconds": 0.012
        }
    ],
    "detectionStatus": "killed by tests",
    "decisiveProcess": {
        "commandLine": "…",
        "output": "…",
        "runtimeSeconds": 0.031
    }
}
```

The values of `detectionStatus` are the native values of `DetectionStatus`; the report does not regroup them.
`tests` is empty when no covering test is known. A test's file and execution time are nullable because coverage
adapters do not always provide them.

`decisiveProcess` is null when the evaluation history is empty. Otherwise it describes the last attempt.
For example, a `skipped` result can have a recorded attempt if the process reached an expected timeout.
The reported runtime excludes queue time and any earlier attempts.

Fields for baselines, peak resident memory, generation measurements, reviews, and derived statistics are omitted from
the initial report. They should be added only with instrumentation or external input which gives them a defined meaning.
The converter may add columns derived from the report, such as selected-test count, without adding them to the raw
schema. Complete source is recovered from the recorded revision instead of being repeated for every mutation.

### Sampling and Repeated Measurements

One run is sufficient to validate the reporting and review workflow, but not to evaluate mutators. A corpus study has
two distinct sampling concerns:

- The syntactic validity rate counts distinct evaluated mutations. A `syntax error` in any run counts once
  against the mutation. The actionability review can also include mutations that were never evaluated.
- Repeated executions provide observations of the same mutations to measure stability and performance.

Repeated executions do not increase the number of mutations reviewed. For example, 100 mutations evaluated five
times remain a mutation sample of 100 and produce 500 execution observations. Each repetition must use the same
project revision and controlled environment and is identified by the run ID recorded on every observation.

Stability is a derived metric, not metadata about the measurement process. It is calculated by matching repeated
observations of a mutation and can include detection-status agreement, runtime variation, and timeout or process-failure
frequency. Timing comparisons likewise need repeated mutant executions and matched original-code baselines. Aggregate
repetitions per mutation before aggregating mutations per project, so frequently repeated mutations and large projects
do not receive accidental extra weight.

Aggregate the repeated observations for each subject and evaluator before automated review. Use the
pilot to measure the cost of reviewing distinct mutations, including the cost of running proposed tests.
Fix any sampling decisions in the study protocol before the main study.

### Report Architecture

The report uses the new report framework. It does not introduce another implementation of
`Infection\Reporter\Reporter`:

```text
MutatorPerformanceReporterFactory
    -> ComposableReporter
        -> MutatorPerformanceJsonLinesDataProducer
        -> AppendingFileWriter
```

`MutatorPerformanceJsonLinesDataProducer` implements `DataProducer` and lazily yields one encoded JSON object per
`MutantExecutionResult` from `ResultsCollector`. Encoding belongs to the producer; choosing and appending to the
configured destination belongs to the writer. `MutatorPerformanceReporterFactory` implements `ReporterFactory` and returns either
a `ComposableReporter` for the configured path or a `NullReporter` when the report is disabled. The factory is added
to the aggregate reporter factory used by the container.

The configuration adds the optional path `logs.mutatorPerformance`. Enabling it must also make
`TargetDetectionStatusesProvider` retain every native status. Otherwise the producer would receive only the subset
needed by the console and other configured reporters, making the JSONL file silently incomplete.

`AppendingFileWriter` currently joins iterable lines before calling the filesystem. This is sufficient for the small
Infection trial, but it means the initial implementation is JSONL in format rather than a streaming collector. Before
using it on a large corpus, the writer should append lines incrementally without moving JSON encoding or
mutation-specific behaviour into it.

The canonical tests are:

- a data-producer test covering every status, nullable test metadata, process and non-process records, JSON escaping,
  and the static-analysis timing semantics;
- a reporter-factory test covering configured and absent paths and the exact producer/writer composition;
- configuration schema and loading tests for the new log path;
- a target-status-provider test proving that the report retains all statuses;
- a small end-to-end run proving that the file contains one independently decodable object per generated mutation.

## Review and Visualisation Tooling

The first prototype converted the JSONL report to an XLSX workbook (`devTools/mutator-performance-workbook`), with
generated `Mutations`, `Summary`, `Metrics`, and `Observations` sheets and an editable `Reviews` sheet for
classification. It is functionally complete — reviewer input round-trips through validated categories, and the
`Metrics` sheet derives rates from it — but a spreadsheet is a poor medium for reading diffs and process output:
cells wrap and need manual resizing, and OpenSpout cannot express Excel data-validation rules, so a mistyped
classification was still possible despite the `Lists` sheet documenting the accepted values.

`devTools/mutator-performance-review` replaces the workbook as the review-authoring surface. The first iteration
of this replacement was a single self-contained static HTML file — no server, no build step, no dependency,
opened directly from disk. It solved the spreadsheet's ergonomics problem, but raised a different one: its metrics
(syntactic validity, actionability, instability) reimplemented `WorkbookBuilder::calculateMetrics()`'s formulas a
second time, in JavaScript, with no test coverage of its own — exactly the kind of duplication that drifts out of
sync silently. The tool was rebuilt as a small Deno/TypeScript application in the same directory, run locally with
`docker compose` (`make mutator-performance-review`), so the statistics have exactly one implementation and it is
tested. The following decisions were made for this iteration and are expected to be revisited once the tool is
used on a real corpus:

- **Client computes, server persists.** The Deno server is a thin, mostly logic-free layer: it serves the static
  client assets and exposes `GET /api/report` and `GET`/`POST /api/reviews`, reading and writing the report and
  reviews files on disk directly — no manual export/import step. All parsing, indexing, and metrics computation
  happens in the browser, in TypeScript modules (`src/shared/`) shared with the test suite and unit-tested with
  `deno test` (no framework; it ships with Deno). This keeps the one thing that must stay correct — the math — in
  a single tested place, and keeps the server small enough that it barely needs tests of its own.
- **Reviews are a JSON object, not a JSONL log — unlike the report.** The report is append-only because a repeated
  execution of the same mutation is legitimate additional evidence (see "Sampling and Repeated Measurements"
  above); a review is not — reclassifying a mutation replaces the prior classification, it doesn't add a second
  one. So `var/mutator-performance-reviews.json` holds a single JSON object keyed by mutation ID, and
  `POST /api/reviews` upserts one entry into it and rewrites the whole file, rather than appending a line the
  client would later have to reduce. The rewrite goes through a temp file plus `rename` so a crash mid-write can't
  corrupt it, and a file that fails to parse on read is surfaced as an error rather than silently treated as empty
  — silently discarding it would mean the very next successful save overwrites it, losing every prior review. The
  trade-off against the report's append-only approach: concurrent writers could still race (last write wins), but
  this is explicitly a single-reviewer local tool (see "Scope is deliberately narrow" below).
- **Validated classification through the interface, not data-validation.** The six classification values are a radio
  list (each option showing its term and definition inline, sourced from the same `CLASSIFICATIONS` constant used
  for the metrics math) rather than a free-text field, so an invalid or misspelled classification is not
  structurally possible. This directly replaces the dropdown OpenSpout could not provide.
- **Reviews are keyed by mutation ID, not by run ID.** Actionability is a property of the generated mutation, not of
  a specific execution, so reviewing the same mutation once is sufficient regardless of how many runs observed it.
  This matches the workbook's one-row-per-mutation `Reviews` sheet. Each record carries the reviewer's name, so
  independent reviews from different reviewers can still be joined and compared downstream by `mutationId` and
  `reviewer` — the tool itself does not merge them, and there is no `Assignments` mechanism yet.
- **Docker Compose, the first long-running service in this repo.** Every existing `docker-compose.yml` service
  (`php83`, `php84`, `php85`, `zizmor`) is invoked with `docker compose run --rm` for one-shot commands; none of
  them stay up. `mutator-performance-review` is the first meant to be started with `docker compose up` and left
  running while a reviewer works in the browser. It mounts the whole repo (`.:/opt/infection`), matching every
  other service, so it resolves `var/mutator-performance.jsonl` the same way the rest of the tooling does. Because
  that bind mount shadows anything copied in at image-build time, the client TypeScript is bundled (via `esbuild`)
  against the live mounted source rather than once when the image is built — see the next decision for what that
  buys beyond just avoiding a rebuild.
- **Hot reload, not just a live-mounted source.** A rebuild-on-restart alone still meant editing a file, restarting
  the container, and manually refreshing the browser. Instead, the server watches `src/client` and `src/shared`
  (via esbuild's own watch API, which follows the whole module graph so editing a shared module the client imports
  is covered too, not just `app.ts` itself) and `public/index.html`/`public/app.css` directly, rebuilds
  `public/app.js` on every change, and pushes a reload to any open tab over a `GET /api/reload-events`
  Server-Sent-Events stream — plain `EventSource` on the client, no added dependency. The client also reloads if
  the SSE connection drops and later reconnects, which covers the case hot-reloading the client bundle alone can't:
  the server process itself restarting (e.g. after a `Dockerfile` or `server.ts` change forces a full
  `docker compose up --build`).
- **Per-mutator views compute nothing new.** The Metrics tab scopes to one mutator and the Compare tab charts one bar
  per mutator, but both go through the unchanged `computeMetrics()`; scoping narrows the *mutation map* it is given
  (`filterByMutator()`), so a per-mutator figure is by construction the same formula over a smaller population. This
  is the same reason the tool was rebuilt out of the workbook in the first place: a second implementation of a
  statistic drifts out of sync silently.
- **The non-actionable subcategories share the actionability denominator.** The current tool charts
  equivalent, redundant and irrelevant or arid mutations as shares of all classified mutations. The cards
  come from `NON_ACTIONABLE_CLASSIFICATIONS`. The [classification options](#actionability-reviews) still
  need to reflect the methodology.
- **Comparison needs per-observation means, not totals.** Test workload and recorded runtime are sums, so a chart of
  them ranks mutators by how often each one fires — a property of the codebase under test, not of the mutator. The
  Compare tab therefore charts mean tests per evaluated observation and mean runtime per *timed* observation
  (observations with no recorded process are excluded from the denominator rather than counted as instant). The rates
  compare as they are.
- **Each chart ranks on its own value.** Bars are ordered largest first, per chart, so a chart reads as a ranking of the
  thing it plots rather than as a re-run of the mutation-count order. Ties fall back to the mutator name: a chart where
  every mutator scores the same — all-100% validity, all-0% instability — would otherwise reshuffle on every re-render.
- **Median and quartiles, not mean and standard deviation.** Each Compare chart draws a band over the interquartile
  range and a line at the median. These distributions are bounded (a rate cannot exceed 100%) and right-skewed: on the
  first Infection run the mean mutant runtime across mutators was 0.408s while the 75th percentile was 0.305s, so the
  mean sat above three quarters of the mutators and a symmetric band around it would have run off the axis. The mode is
  degenerate here — runtimes are all distinct, and validity's mode is simply 100%. The band is suppressed below five
  plotted mutators, where a quartile is noise, and when the quartile range is zero, where it would sit on its own
  median. The pooled report-wide figure — what the Metrics tab shows under "All mutators" — is a third, different
  number (0.423s); it is deliberately not drawn yet, because three reference marks on one chart is more than the
  comparison needs.
- **A chart may exclude values at target.** Syntactic validity is 100%, instability is 0%, and each non-actionable
  subcategory is 0% for nearly every mutator, so those charts plot only the ones away from target. The filter is named
  in each chart's own heading ("Syntactic validity below 100%", "Instability above 0%", "Redundant above 0%"), not only
  in the count of omitted mutators underneath it: a reader scrolling past a
  half-empty chart must not take it for the whole population. This is a Compare-tab display rule, not a metric change — the Metrics tab's card still counts every
  mutator, because they are part of the figure.
- **A missing value is not zero, and a small sample is stated.** A mutator with nothing evaluated, nothing repeated, or
  nothing classified has no denominator for that metric; it is left out of the chart and named underneath it instead of
  being drawn as a zero-length bar. Every bar's label carries the mutator's mutation count, because 100% validity over
  3 mutations and over 300 are the same bar otherwise, and a "minimum mutations" filter drops the tail outright.
- **Scope is deliberately narrow.** This pass reproduces the review workflow only. It does not reproduce the
  workbook's generated `Mutations`, `Summary`, or `Observations` tables beyond a small stats strip; browsing a
  mutation's full observation history happens inline in the review pane instead of a separate sheet. There is no
  concurrency control or authentication — this is a single-reviewer local devtool.

Both tools currently exist side by side. The workbook's read-only views are not yet superseded; only its `Reviews`
sheet — the part a developer had to fill in by hand — has a replacement, and its `Metrics` sheet, which the review
tool now reports both report-wide, per mutator, and across mutators.

## Measurement Limitations

### Actionability Reviews

The current review interface supports manual classification. The standard study needs automated
review that can complete without human intervention. The tooling may use one model or combine several.
Model selection and how to combine their outputs remain open implementation decisions. Present one
judgement per reviewed mutation for the subject and evaluator, with its evidence and an option for a
human to override it.

The tooling must [run proposed tests](mutator-evaluation-methodology.md#verifying-proposed-tests)
without changing the measured project or its tests. Keep the test change, the code version or mutant ID
for each execution, the command, outcome and relevant failure output. A failed bootstrap or an unrelated
test failure cannot substantiate the proposed improvement. Show incomplete checks and their reasons.

Store these executions with the review. Keep them out of the study's JSONL observations so a verification
run cannot change the measured detection status, attempt count or timing. For example, a mutant that
escaped in three runs still has three escapes after a new assertion detects it during review.

The current review tool offers `non-actionable — redundant` when another mutation exposes the same
testing requirement. To match the [actionability rate](mutator-evaluation-methodology.md#actionability-rate),
replace that option with support for grouping distinct mutations under a shared proposed improvement.
For example, three mutations that reveal one missing test contribute three actionable mutations and one
proposed improvement. Keep a separate review for each mutation.

Add the `already tested` and `ignored` non-actionable categories. Include both in the classified count.
Record a dispute about an exclusion separately so it can be inspected without changing the rate.

### Reporting Ignored Mutations

Today, `@infection-ignore` suppresses the named mutators during generation and `@infection-ignore-all`
makes the annotated node and its descendants ineligible. Neither produces a report entry for the mutations
it suppresses. By contrast, a source-code ignore pattern matches a diff after generation, so the report
already contains an `ignored` result for that mutation.

The [standard study](mutator-evaluation-methodology.md#study-populations) requires two additions to Infection.

1. Allow an optional machine-readable reason code and an optional explanation on ignore annotations.
   Existing annotations remain valid. Projects can define their own codes. The study requires a code for
   each exclusion introduced when preparing a control, for example to distinguish a false positive from an
   unavoidable timeout.
2. Add `--with-ignored` to generate the mutations that either annotation would suppress. Preserve the
   selected mutators and all other generation filters. Use `--with-uncovered` alongside it to include
   locations without covering tests. Without `--with-ignored`, keep the current generation behaviour.

With the option enabled, emit one record per generated mutation per run. For each ignored mutation,
include its usual ID, source location and diff, the `ignored` status and the location of each applicable
annotation with its code and explanation if supplied. Distinguish annotation exclusions from diff matches.
Keep coverage information available even when the status is `ignored`. Do not materialise the mutant on disk
or invoke an evaluator. The attempt history is empty and `decisiveProcess` is null.

For example, one annotation on a method might suppress three mutations in its body. The report must show
three diffs linked to that annotation. The agent can dispute one exclusion while agreeing with the other
two. Show the developer's justification alongside each review, retain any human override and summarise
ignored mutations by reason, including those with no recorded reason. Count each mutation once even when
several annotations apply.

### Isolating Mutators and Evaluators

The [study design](mutator-evaluation-methodology.md#one-mutator-and-one-evaluator-per-run) requires a
separate series of runs for each mutator and evaluator. Keep the observations for each combination in a
separate report file so the review tool can group repetitions by mutation ID without mixing evaluators.

Infection currently runs the configured static analyser only when the mutant escapes the test framework.
The initial JSONL report then describes the last attempt. Filtering those entries cannot establish how the
analyser would have handled the other mutants. Studying PHPStan or Mago independently requires support for
running it as the sole mutant evaluator.

### Missing Observations

The initial report leaves gaps in the evidence needed for the
[mutator evaluation methodology](mutator-evaluation-methodology.md#limitations).

- The [syntactic validity rate](mutator-evaluation-methodology.md#syntactic-validity-rate) depends on the
  evaluator's status resolver. The PHPUnit resolver can report `syntax error`. The current PHPStan and Mago
  resolvers cannot distinguish syntax errors from other findings, so the rate is unavailable for those evaluators.
  The review tool calculates the rate from statuses alone and cannot detect this limitation.
- **Peak resident memory** requires process measurements for both the mutant and its matched baseline.
  The report omits these measurements. The peak memory reported by a test framework alone cannot establish
  the combined resident memory of concurrently running processes.
- **Memory exhaustion and crashes** can both result in `DetectionStatus::ERROR`. The report needs a separate
  indication of the cause before we can count those failures independently.

## Roadmap

1. Define a row-per-mutation record containing the run ID, mutation ID, mutator, source location, diff, native status,
   selected tests, runtime, and available execution settings.
2. Add an experimental JSONL report which emits these raw observations, including every native status. The JSONL is
   the authoritative evidence and is not edited during review.
3. Use the [review interface](#review-and-visualisation-tooling) to inspect judgements and allow human overrides.
4. Automate [actionability reviews](#actionability-reviews) after grouping observations across runs.
   Execute proposed tests and attach the results to the corresponding findings.
5. Export review records and human overrides as validated CSV or JSONL and link them to the raw observations.
   Preserve the evidence when regenerating the report.
6. Generate preliminary category counts, actionability and unresolved proportions, native status
   distributions, and the timing statistics supported by the observations. Derive stability statistics only from
   matched repetitions of the same mutation, and clearly state which metrics are unavailable instead of silently
   approximating them.
7. Add missing instrumentation incrementally: matched original-code baseline runs, mutation-generation time and
   memory, mutant and baseline peak resident memory, and identifiers needed to match repeated observations.
8. Add [reason codes and `--with-ignored`](#reporting-ignored-mutations) and expose the exclusions in the
   JSONL report and review tool. Verify that ignored mutations produce records without evaluation attempts.
9. Exercise the complete workflow on a convenient Infection subset and refine the record format, workbook layout,
   validation, and review process as practical problems emerge. Stabilise the protocol and report format only before a
   real corpus study needs reproducible results.
