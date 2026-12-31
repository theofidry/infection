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
  test framework and its version, configuration, timeout and worker count.
- For each **mutation**, record the mutator name, mutation ID, source location and diff.
- For each **ignored mutation**, record the [source of the exclusion](#reporting-ignored-mutations)
  and any reason the developer supplied.
- For each **evaluation**, link the run and mutation IDs to the final detection status, total evaluation cost
  and individual attempts. Record the selected test count when applicable. Keep each attempt's outcome, wall
  time, peak resident memory and early termination information, along with matched baselines when available.
- For each **review**, link the automated judgement and rationale to the distinct mutation, subject and
  test framework. Retain the proposed improvement, uncertainty, [test verification results](#actionability-reviews)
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
The review app derives the selected-test count from the report.
Complete source is recovered from the recorded revision instead of being repeated for every mutation.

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

Aggregate the repeated observations for each subject and test framework before automated review. Use the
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

Run `make mutator-performance-review` to start the [review app](../devTools/mutator-performance-review/README.md)
with Docker Compose. Reviewers can inspect diffs and process output, classify mutations and compare metrics
across mutators. The [report picker](../devTools/mutator-performance-review/README.md#select-a-report)
lists standalone JSONL files and evaluation directories under `devTools/mutator-performance-review/var/reports/`.
Selecting an evaluation loads all series listed in its `runs.jsonl`. Compare aligns test framework
outcomes by mutation ID within a project and mutator. Each series stores its own `reviews.json`.

- **Client computes, server persists.** Vite serves the browser application. Hono handles
  `GET /api/reports`, `GET /api/evaluation`, `GET /api/report`, `GET /api/run` and `GET` and `POST /api/reviews` on Node.js.
  Opening **Run details** requests the matching series and run ID from `runs.jsonl`, together with the
  evaluation settings, project metadata and resolved configuration. The browser parses the report,
  indexes mutations and computes metrics using the TypeScript modules in `src/shared/`.
  Vitest covers these modules and the API routes.
- **Reviews are a JSON object, not a JSONL log — unlike the report.** The report is append-only because a repeated
  execution of the same mutation is legitimate additional evidence (see "Sampling and Repeated Measurements"
  above); a review is not — reclassifying a mutation replaces the prior classification, it doesn't add a second
  one. Each reviews file holds a single JSON object keyed by mutation ID, and
  `POST /api/reviews` upserts one entry into it and rewrites the whole file, rather than appending a line the
  client would later have to reduce. The rewrite goes through a temp file plus `rename` so a crash mid-write can't
  corrupt it, and a file that fails to parse on read is surfaced as an error rather than silently treated as empty
  — silently discarding it would mean the very next successful save overwrites it, losing every prior review. The
  trade-off against the report's append-only approach: concurrent writers could still race (last write wins), but
  this is explicitly a single-reviewer local tool (see "Single reviewer" below).
- **Validated classification through the interface, not data-validation.** The six classification values are a radio
  list (each option showing its term and definition inline, sourced from the same `CLASSIFICATIONS` constant used
  for the metrics math) rather than a free-text field, so an invalid or misspelled classification is not
  structurally possible.
- **Reviews are keyed by mutation ID, not by run ID.** Actionability is a property of the generated mutation, not of
  a specific execution, so reviewing the same mutation once is sufficient regardless of how many runs observed it.
  Each record carries the reviewer's name, so
  independent reviews from different reviewers can still be joined and compared downstream by `mutationId` and
  `reviewer` — the tool itself does not merge them, and there is no `Assignments` mechanism yet.
- **Live editing with Docker Compose.** The image installs the locked npm dependencies. Compose
  mounts `src/` read-only and `var/` for report and review data. Vite watches
  the client and shared modules and updates open tabs when they change.
- **Per-mutator views.** The Metrics and Compare tabs both use `filterByMutator()` to select mutations
  and `computeMetrics()` to apply the same formulas to each mutator and to the full report.
- **The non-actionable subcategories share the actionability denominator.** The tool charts
  each subcategory as a share of all classified mutations, including those already tested. The cards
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
- **Single reviewer.** The app shows each mutation’s observation history in the review pane. It runs locally
  without authentication or concurrency control.

## Measurement Limitations

### Actionability Reviews

The [review skill](../devTools/mutator-performance-review/README.md#save-automated-reviews)
saves completed judgements by default. Reviewers can inspect and override them in the app.
The tooling may use one model or combine several.
Model selection and how to combine their outputs remain open implementation decisions. Present one
judgement per reviewed mutation for the subject and test framework, with its evidence and an option for a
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

### Reporting Ignored Mutations

By default, `@infection-ignore` suppresses the named mutators and `@infection-ignore-all` suppresses
all mutations on the annotated node and its descendants. Use `--with-ignored` to generate these mutations
and record them as `ignored`. All other generation filters still apply. Add `--with-uncovered` to include
uncovered locations. If both exclusions apply, the status is `ignored`.

Both annotations accept an optional reason code and an optional parenthesised explanation on the same line.

```php
// @infection-ignore Plus, Minus (The operand is always zero.)
// @infection-ignore-all [TIMEOUT]
// @infection-ignore UnwrapArrayValues [EQUIVALENT] (array_keys() already returns a list.)
```

The study uses five case-sensitive codes. Use `EQUIVALENT` for unchanged observable behaviour,
`IRRELEVANT` for a change that tests no meaningful requirement, `UNTESTABLE` for an unrealistic test,
and `TIMEOUT` or `ERROR` for unavoidable evaluation failures. Every exclusion added to a control needs
a code. Infection warns about unknown codes and malformed metadata and preserves identifiable exclusions.
Existing free text after `@infection-ignore-all` remains valid.

With `--with-ignored`, the JSONL report adds an `exclusions` list to each ignored observation. Annotation
lines refer to the mutation's source file. Each annotation contributes its own entry, including enclosing
annotations. The list also includes every matching source-code pattern. For example, two exclusions
can apply to one mutation.

```json
{
    "exclusions": [
        {"source": "@infection-ignore", "line": 12, "reasonCode": "EQUIVALENT", "explanation": null},
        {"source": "ignoreSourceCodeByRegex", "pattern": "return array_values.*"}
    ]
}
```

Each mutation appears once per run with its usual ID, diff and covering tests. Infection skips writing
the mutant to disk and running a test framework. The attempt history is empty and `decisiveProcess` is null.
Without the flag, a matching source-code pattern still produces an ignored observation as before.

The [review tool](../devTools/mutator-performance-review/README.md#reviewing-exclusions) classifies
mutations ignored in every run as `non-actionable — ignored`. It shows each exclusion alongside the diff
and counts each mutation once per distinct reason code. A dispute records the reviewer's explanation
separately and leaves the classification unchanged. Mixed outcomes still require a manual review.

### Isolating Mutators and Test Frameworks

The [study design](mutator-evaluation-methodology.md#one-mutator-and-one-test-framework-per-run) requires a
separate series of runs for each mutator and test framework. Keep the observations for each combination in a
separate report file so the review tool can group repetitions by mutation ID without mixing test frameworks.

By default, the configured static analyser runs on mutants that escape the tests.
For an independent PHPStan series, pass `--static-analysis-only --static-analysis-tool=phpstan`.
The analyser can also come from `staticAnalysisTool` in the project configuration.

In this mode Infection checks the original code with the analyser, then runs the analyser on
each eligible mutant. It skips test runner setup and coverage collection. All source locations
are eligible regardless of test coverage, so `--with-uncovered` is implicit. Each observation has
an empty `tests` list. Use `--with-ignored` to include excluded mutations without evaluating them.
Each [control verifier](../tests/mutator-evaluation/README.md#verify-the-controls) checks the PHPStan findings
against the same mutation IDs as the shared PHPUnit cases.

### Missing Observations

The initial report leaves gaps in the evidence needed for the
[mutator evaluation methodology](mutator-evaluation-methodology.md#limitations).

- The [syntactic validity rate](mutator-evaluation-methodology.md#syntactic-validity-rate) depends on the
  test framework's status resolver. The PHPUnit resolver can report `syntax error`. The current PHPStan and Mago
  resolvers cannot distinguish syntax errors from other findings, so the rate is unavailable for those test frameworks.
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
8. Exercise the complete workflow on a convenient Infection subset and refine the record format, review interface,
   validation, and review process as practical problems emerge. Stabilise the protocol and report format only before a
   real corpus study needs reproducible results.
