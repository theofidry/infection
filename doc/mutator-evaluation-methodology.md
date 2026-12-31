# Mutator Evaluation Methodology

This methodology defines how to produce a standard, human-reviewable report on an Infection
[mutator][Nomenclature]. The report helps the Infection team decide whether to add, change, retain or
remove the mutator. The [glossary](#glossary) explains the research and measurement terms used here.

The evaluation has three independent dimensions:

1. **Validity**: does the mutation produce syntactically valid PHP?
2. **Actionability**: does the mutation reveal a justified improvement to the tests or subject?
3. **Cost**: how expensive is the mutation to evaluate?

These dimensions are reported separately because a single score would obscure trade-offs: an inexpensive mutator
can generate mostly non-actionable mutations, while a highly actionable mutator can still be too expensive to enable
routinely.

Some [metrics](#what-we-measure) require observations that Infection cannot yet collect. The
[tooling guide](mutator-performance-tooling.md) describes the available data and the work needed to collect
the remaining observations.

## Scope

The time contributors can dedicate to evaluating mutators and the computational resources available to the
project are both limited. We therefore deliberately restrict the scope of the evaluation, accepting the resulting
limitations on what we can observe and the conclusions we can draw.

We evaluate how a mutator performs in Infection on a fixed set of PHP projects. Infection's eligibility rules
determine where the mutator can apply, and its suppression rules affect which mutants reach evaluation.

Each study run uses **one mutator and one test framework**. In Infection, a
[test framework](nomenclature.md#test-framework) is any tool that evaluates mutants.
The study covers test runners such as PHPUnit and static analysers such as PHPStan and Mago.
We study additional mutators or test frameworks in
[separate runs](#one-mutator-and-one-test-framework-per-run).

Each project at a fixed revision is a [subject](nomenclature.md#subject) of the study. We run Infection several
times on each subject to see how much outcomes and timings vary under the same conditions. Using one version
of PHP and one version of Infection throughout the study keeps the number of runs manageable.

The results depend on the selected projects, their tests and the execution environment. A different project
revision or version of PHP or Infection may yield different results. Conclusions about the transformation in
other mutation testing tools or programming languages are outside the scope of the study.

The evaluation does not assess the quality of the subject's test suite or the effectiveness of its development
team. It also excludes whether the affected developer considers an actionable improvement
[productive][Nomenclature], has the capacity to implement it, or chooses to do so. This decision is based on
the difficulty of establishing a reliable process for this with our current means.

There is no universal acceptance threshold. The threshold or [decision rule](#planning-a-study) is established
before collecting results. If Infection adopts stable project-wide thresholds, that policy is a candidate for an
[Architecture Decision Record](../adr/README.md).

## What we observe

To interpret a result, we need to know which mutations contributed to it. For example, the syntactic validity
rate counts mutations we evaluated, while the actionability rate counts those we could classify.
We call each such group a *study population*. The study records let us trace each result back to the mutations
and observations used to calculate it.

### Study Populations

Standard runs use `--with-uncovered` and [`--with-ignored`](mutator-performance-tooling.md#reporting-ignored-mutations)
to show where the mutator applies, including cases that never reach the test framework.

- **Generated mutation**: a mutation that Infection generates with the candidate mutator under the study configuration.
- **Ignored mutation**: a generated mutation that an annotation or source-code ignore pattern excludes from evaluation.
- **Evaluated mutation**: a generated mutation for which at least one evaluation attempt was made during a given run.
- **Reviewed mutation**: a generated mutation for which an actionability review has been completed, including an
  inconclusive review.
- **Classified mutation**: a reviewed mutation conclusively classified as actionable or non-actionable.
- **Actionable mutation**: a classified mutation which identifies a specific, justified improvement to the tests or
  subject.

Suppose Infection generates 40 mutations on a control project. PHPUnit kills 37 mutants and the developer
has justified ignoring the other three. All 40 contribute to generation volume and cost. Only the 37
evaluated mutations contribute to syntactic validity, detection results and evaluation cost. The automated
review checks whether the justification for each of the three ignored mutations applies to its diff.

We report mutations with status `not covered` separately. They count towards generation and stay outside
the actionability review, including the unresolved count. A human can inspect them to decide whether to
add similar cases to the control. A mutation selected for review enters the reviewed population only
when the review is complete.

### Repeated Observations

Suppose Infection generates and evaluates the same 100 mutations in each of five runs on one subject.
We have 500 mutant evaluations to compare for timing and outcome stability, but only 100 distinct mutations
for the syntactic validity rate and the actionability review.

Within each combination of mutator implementation and test framework, a [distinct mutation](#runs-and-observations)
contributes at most once to each of the validity and actionability rates. We record detection status and
computational cost separately for each run so we can compare observations of the same mutation.

We report differences in the set of generated mutations separately. If Infection generates a mutation in
only four of the five runs, it has no evaluation outcome in the remaining run.

### Study Records

Contributors must be able to reproduce the experimental conditions and verify the results from the study
records. They use these records to perform the following checks.

- Identify the subject, mutator, test framework and configuration used for each run.
- Inspect each distinct mutation and its source context.
- Trace an ignored mutation to the exclusion and compare the developer's reason with the reviewer's judgement.
- Associate repeated observations with the same mutation.
- Inspect the total cost of each mutant evaluation and the outcome and cost of each attempt.
- Inspect each review, its rationale, any human override and the results of running any proposed test.
- Recalculate the reported metrics.

The [tooling guide](mutator-performance-tooling.md#study-records) describes how to record this information.

## What we measure

### Validity

Infection must be able to generate the mutation and create and materialise the mutant. A bug in the mutator,
such as accessing a property that does not exist on an AST node, can interrupt the run before evaluation.
We let such failures interrupt the study. They produce no detection status for the affected mutation.

Once Infection evaluates the mutant, we use the detection status to assess syntactic validity. We perform
no separate parsing or linting step.

#### Syntactic Validity Rate

```math
\frac{\text{distinct evaluated mutations with no reported syntax error}}
     {\text{distinct evaluated mutations}}
```

Only `DetectionStatus::SYNTAX_ERROR` counts against the rate. If Infection reports `syntax error` in any
repetition, we count that mutation as invalid once. A rate of 100% means Infection reported no syntax errors
among the evaluated mutations. If no mutations were evaluated, the rate is unavailable.

Syntactically valid PHP can cause a fatal error at runtime. For example, removing a guard can lead to a method
call on `null`. If Infection reports `error`, the mutation still counts as syntactically valid for this metric.
The same applies to `timed out`. We retain both statuses and assess the mutation's actionability and cost
separately.

The rate depends on the test framework's ability to [report syntax errors](mutator-performance-tooling.md#missing-observations).
If the test framework cannot distinguish syntax errors from other outcomes, the rate is unavailable.

<details>
<summary>Research basis and terminology</summary>

The literature describes mutations which cannot be compiled as _invalid_, _uncompilable_, or _stillborn_. Google's
practical mutation-testing criteria require mutants to be syntactically valid because compiler detection does not
provide useful test feedback [\[1\]](#ref-1). Tool evaluations likewise report compilation errors separately from
killed and surviving mutants [\[6\]](#ref-6). This guide uses _syntactic validity rate_ as an operational term; it is
not an established term in the literature.

</details>

### Actionability

After aggregating repeated observations, we run an automated review for each project and test framework.
A human can inspect and override any judgement. A missing PHPUnit assertion may justify a test improvement
even when PHPStan already detects the change. We assess each test framework separately. The time it takes to
evaluate the mutant has no bearing on whether the improvement is justified.

The review must identify a specific gap before recommending a new assertion. Suppose a mutation changes
`$age >= 18` to `$age > 18`. A PDF snapshot that checks the required eligibility badge for an 18-year-old
may already verify the boundary. If a null dereference stops the test before it checks eligibility,
the review looks for another check that would catch the boundary error after the crash is fixed.
If the evidence is insufficient, the review records what is missing and returns `cannot determine`.

We classify ignored mutations as non-actionable. On an existing project, the developer may have excluded
a logging change because the message has no testing requirement. On the control, each exclusion identifies
a change the mutator produces despite a known problem, such as a false positive or an unrealistic test.
The review flags disputed exclusions separately. Ignored mutants remain unevaluated.

#### Verifying Proposed Tests

The automated review must run every proposed new or strengthened test. To show that a test closes a
gap, it must pass on the original code and fail on the mutant for the expected reason. For example,
if the existing tests check ages 17 and 19, run the proposed assertion that an 18-year-old qualifies
against both versions. If one test would detect several mutations, verify it against each mutant
credited with revealing the gap.

A proposed regression test for a defect in the original code has a different purpose. It must reproduce
the defect on the original. For example, if the contract promises free shipping at €50 and the code
requires more than €50, the test should fail at €50 on the original.

Record the proposed test and its observed results. If the test cannot run or the results do not
establish the proposed improvement, that proposal cannot support an actionable classification.
Use `cannot determine` when the remaining evidence is insufficient.

Run these checks separately from the study runs. Keep the project's measured test suite unchanged
and exclude verification runs from the mutation counts, detection results and evaluation costs.

#### Actionability Rate

```math
\frac{\text{actionable mutations}}{\text{classified mutations}}
```

This rate describes how often a classified mutation reveals a specific, justified improvement. Suppose
18 of 37 evaluated mutations are actionable and three more are ignored. If all 40 are classified, the
rate is 18/40 (45%). The three ignored mutations count in the denominator even though they have no
evaluation attempts.

Several distinct mutations can reveal the same gap. If three mutations each expose a missing free-shipping
test at exactly €50, all three are actionable. The report groups them under one proposed improvement.
Repeated observations of the same mutation still [count only once](#repeated-observations).

Each reviewed mutation receives one of the following classifications:

- **Actionable — tests**: add or strengthen a test or configure a static analysis rule.
- **Actionable — subject**: correct a defect, add a type declaration or remove unnecessary code.
- **Non-actionable — already tested**: the existing checks adequately exercise the requirement and the
  mutation reveals no further improvement.
- **Non-actionable — ignored**: the project excludes this mutation from evaluation. Record the reason when available.
- **Non-actionable — equivalent**: the mutant and subject have the same observable behaviour and the
  mutation reveals no improvement to the subject.
- **Non-actionable — irrelevant or arid**: detecting the change would not exercise a meaningful requirement.
- **Cannot determine**: the available evidence is insufficient.

`Cannot determine` leaves the classification unresolved. Additional evidence may resolve it.
Unresolved cases are excluded from the formula, but their count and proportion of reviewed mutations
are reported separately. If the review can classify only 20 of 100 mutations
and all 20 are actionable, the rate is 100% among those 20. The other 80 could change the result substantially.

The report retains one row per reviewed mutation:

| Mutation ID | Subject and revision | Classification | Proposed improvement or rationale | Reviewer |
|-------------|----------------------|----------------|-----------------------------------|----------|
| `…`         | `vendor/project@…`   | Actionable — tests | Age 18 qualifies. The assertion passed on the original and failed on the mutant. | Automated |
| `…`         | `vendor/project@…`   | Non-actionable — equivalent | Both forms return `…` | `…` |
| `…`         | `vendor/project@…`   | Cannot determine | Domain contract is unavailable | `…` |

The report includes a [confidence interval](#estimates-and-comparisons) appropriate to the sampling design.
It also includes the non-actionable subcategories and the reasons for exclusions. These help distinguish
requirements the project already checks from cases where the mutator's applicability guards may need revision.

<details>
<summary>Research basis and terminology</summary>

Industrial mutation-testing research distinguishes a mutation that leads to a concrete test improvement from the
affected developer's subsequent judgement that the improvement is productive [\[1\]](#ref-1),
[\[2\]](#ref-2), and [\[3\]](#ref-3). This guide measures only the
first concept and uses _actionable mutation_ as defined in Infection's [nomenclature][Nomenclature].

Equivalent-mutant detection is undecidable in general and commonly requires manual analysis [\[4\]](#ref-4).
An automated review can therefore leave some cases unresolved. Reporting those cases lets readers see
how much of the sample the review could classify.

This guide uses _actionability rate_ as an operational term; it is not an established metric in the literature.

</details>

### Computational Cost

Mutation generation is measured separately from mutant evaluation. Generating fewer mutations and evaluating each
mutation faster are different improvements and can have different effects on actionability.

We record the total cost of evaluating each mutant and the cost and outcome of each attempt by the selected
test framework. An attempt that ends in an error or timeout still consumes resources. We retain its cost and status
even when it yields no conclusive result.

For a test runner, the matched baseline runs the same selected tests on the original code. For a static
analyser, it analyses the original code with the same files, rules and process settings. The selected-test
workload applies only to test runners.

<details>
<summary>Research basis and terminology</summary>

Pizzoleto et al.'s systematic review covers 153 primary studies and identifies 18 metrics used to measure mutation
testing costs [\[4\]](#ref-4). The three most common are the number of mutants executed, used by 66 studies; mutant
execution speed-up, used by 36; and the number of tests required, used by 25. The review also identifies separate
speed-up metrics for mutant generation, compilation, execution, and complete mutation analysis. This evidence supports
measuring workload and execution time separately and comparing execution time with a baseline rather than
interpreting an isolated duration.

Test-prioritisation research demonstrates that test selection and ordering affect mutant execution costs because a
test that kills a mutant can end its evaluation early [\[9\]](#ref-9). Studies of regression and parallel mutation
testing report actual time saved, analysis overhead, total execution time, and speed-up for fixed execution
configurations [\[4\]](#ref-4). These results support recording the selected tests, termination status, end-to-end
time, and worker count.

Memory is not among the recurring cost metrics identified by the systematic review. However, Performance Mutation
Testing treats execution time and memory as observable non-functional properties, establishes timing baselines by
repeatedly running the original program, and proposes profiling memory deviations against the original program
[\[10\]](#ref-10).
That study evaluates performance-mutant behaviour rather than mutation-tool overhead. It therefore supports the
baseline principle, although the memory measurements below remain specific to this methodology.

</details>

<details>
<summary>Why the baseline and aggregation matter</summary>

With a test runner, the duration depends on the selected tests. A mutation that takes ten seconds when its tests
normally take nine seconds has a different cost profile from one that takes five seconds when its tests normally take
one second. The matched baseline reveals this difference.

The most reliable baseline runs the same selected tests against the original code through the same child-process path,
bootstrap, environment, and timeout. Infection's nominal test time can be used as an estimate when that control run
is unavailable, although it excludes process startup and may not reproduce the cost of running the tests
together.

Detection status remains relevant to the interpretation. A killed mutant may stop at the first failing test, whereas an
escaped mutant normally runs every selected test. Time distributions are therefore separated by status. Timeouts are
reported as [censored observations](#time-and-memory) rather than ordinary durations.

Time is additive, whereas peak memory is not. Summing the peak memory of sequential mutant processes does not describe
the memory required by the run. Per-mutant memory is compared with its matched baseline; run-level memory is the
maximum combined resident memory of the concurrently active processes.

A mutation may legitimately make the subject slower or increase its memory consumption. This remains part of its
evaluation cost, but does not by itself indicate an Infection performance defect.

</details>

#### Mutation-Generation Cost

For a fixed corpus, the reported measurements are generation wall time, peak memory, and generation throughput:

```math
\frac{\text{generated mutations}}{\text{generation wall time}}
```

Throughput is useful for comparing implementations that generate the same mutation set. When the set changes, the
count and actionability result accompany it. Higher throughput caused only by omitting intended mutations is not an
improvement in mutator quality.

The `make benchmark_mutation_generator` command provides a controlled generation benchmark, while
`make profile_mutation_generator` identifies hotspots. The [benchmarking guide][Benchmarking] describes their use.
The benchmark does not measure mutant evaluation or actionability.

#### Evaluation Workload

```math
\sum_{m \in M} n_m
```

Here, $M$ is the set of evaluated mutations, and $n_m$ is the number of tests selected for mutation $m$. The report
also contains the number of generated and evaluated mutations and the expected duration of each selected test set
when run against the original code.

These counts describe the workload that produces the measured time. They do not measure mutator quality.

#### Evaluation-Time Overhead

```math
\Delta T_m = T_m - T_m^{(0)}
```

```math
A_m^T = \frac{T_m}{T_m^{(0)}}
```

Here, $T_m$ is the wall time for evaluating mutation $m$, and $T_m^{(0)}$ is the wall time for its matched
baseline. The absolute overhead $\Delta T_m$ expresses the additional time. The amplification $A_m^T$ allows
comparison between mutations with different baseline times. An amplification near 1 means that mutant
evaluation took approximately the baseline time.

The report contains the absolute mutant and baseline times, together with the median and p95 overhead and
amplification, stratified by native `DetectionStatus`. Baselines close to zero and timed-out evaluations are reported
separately.

#### Peak-Memory Overhead

```math
\Delta R_m = R_m - R_m^{(0)}
```

```math
A_m^R = \frac{R_m}{R_m^{(0)}}
```

Here, $R_m$ is the peak resident set size for mutation $m$, and $R_m^{(0)}$ is the peak resident set size of its
matched baseline. The report contains the median and p95 per-mutation overhead $\Delta R_m$ and amplification
$A_m^R$. A positive overhead indicates that the mutant process reached a higher peak memory usage than its baseline.

#### End-to-End Latency and Total Resource Cost

The aggregate evaluation-time amplification is:

```math
A^T = \frac{\sum_{m \in M} T_m}
           {\sum_{m \in M} T_m^{(0)}}
```

This metric compares the total time spent evaluating mutants with the total time spent on their matched
baselines. End-to-end wall time, measured from mutation generation through reporting, remains a
separate user-visible measurement because parallel scheduling affects it.

At the run level, memory is reported as the maximum combined resident set size of the active Infection and mutant
processes. Absolute values and paired absolute and relative differences are reported per subject. The worker count
remains fixed between comparisons.

## Interpreting the Results

When comparing two implementations, examine the mutations that changed as well as the overall rates.
Suppose 70 of 100 mutations are actionable. A stricter guard removes 50 mutations, leaving 45 actionable
mutations out of 50. The actionability rate rises from 70% to 90%, yet the guard excludes 25 actionable
mutations. Reviewing those mutations helps identify which improvements the new implementation would miss.

The same distinction matters for cost. Generating fewer mutations can shorten a run even when individual
mutants take longer to evaluate. The [evaluation workload](#evaluation-workload) and
[end-to-end latency](#end-to-end-latency-and-total-resource-cost) help explain the difference.

Infection's complete native `DetectionStatus` distribution is retained as diagnostic context. Statuses remain
separate during collection. Any grouping is defined during analysis and identifies the Infection version.

Mutation score is not a mutator-performance metric. It primarily describes how a particular test suite detects a
particular mutation set. A high killed proportion can mean that a mutator creates obvious or redundant mutations. A
low proportion can mean weak tests, equivalent mutations, or subtle actionable gaps. Coverage rate is similarly a
property of the selected subjects, tests, tracer, and mutation locations. Neither provides sufficient evidence on
its own to accept or reject a mutator.

The number of generated mutations is workload, not quality. It is reported to explain total cost and corpus
coverage, but a mutator is not considered better merely because it produces more or fewer mutations.

<details>
<summary>Research basis and terminology</summary>

The conventional mutation score is the proportion of non-equivalent mutants that a test suite kills
[\[4\]](#ref-4), [\[7\]](#ref-7). Its
denominator and interpretation concern test effectiveness. Research on selective mutation also shows why mutation
count alone is insufficient: reducing the mutant set is useful only when the reduced set preserves the relevant
testing information [\[4\]](#ref-4), [\[8\]](#ref-8).

</details>

## Experimental Design

The study design determines which observations we can compare. We select projects and test frameworks,
fix the conditions for each [series](#runs-and-observations) and repeat runs to measure variation in outcomes and costs.

### One Mutator and One Test Framework per Run

Enabling another mutator can change which mutations Infection generates. For example, a mutator may skip a
transformation when another enabled mutator covers the same case. Filtering the results by mutator afterwards
cannot recover the suppressed mutations.

Combining test frameworks also changes what we observe. Suppose PHPUnit runs first and kills 80 of 100 mutants.
If the other 20 escape, only those 20 reach PHPStan. Their results tell us how PHPStan performs on mutants
that escaped PHPUnit. They tell us nothing about the time PHPStan would take or which mutants it would detect
among the other 80.

To study the same mutator with PHPUnit, PHPStan and Mago, we run three separate series and report each
independently. Each series has its own [control project](#preparing-the-control-project).
The [tooling guide](mutator-performance-tooling.md#isolating-mutators-and-test-frameworks)
describes current support for evaluating mutants with a static analyser alone.

### Project Selection and Study Conditions

Projects are selected for the code they contain. For example, to evaluate a mutator that changes `>=` to `>`,
we might select projects that use `>=` for input validation and loop conditions. Projects of different sizes or
with different mixes of unit and integration tests can also help reveal differences in evaluation cost.

Before the main study, we record the experimental conditions and sampling decisions.

- One revision of each project, including its tests, with fixed dependencies and extensions.
- The PHP and Infection versions used throughout the study and the test framework and its version for each series.
- Fixed CPU allocation, worker count, timeout policy, and Infection configuration.
- The [sampling frame](#populations-and-samples), randomisation procedure, classifications, rerun count, and exclusions.
- The actionability sample size required to achieve the desired precision.
- The weighting applied to projects.
- How to prepare the cache consistently before each run.

Mutations within the same file, revision, and project share source code and tests, so they are not independent.
Per-project results are published, and cross-project estimates account for clustering. The report states the
[unit of analysis](#units-of-observation-and-analysis) and includes confidence intervals rather than only point estimates.

Comparisons use a randomised or alternating run order and paired observations from the same project revisions. They
report absolute and relative effect sizes. Statistical significance alone does not establish practical importance.

### Preparing the Control Project

The control demonstrates how the selected test framework can detect the changes the mutator makes. During
preparation, the developer checks that each change has a realistic remedy and adjusts the tests or
analysis rules. A project can serve several test frameworks at the same revision if it meets the requirements
for each. Otherwise, prepare a separate control for each test framework.

The control must have no uncovered or escaped mutants. Adjust the timeout during preparation to avoid
skipped mutants. Investigate timeouts and errors. If one is unavoidable, use `@infection-ignore` with
a dedicated reason code. Every exclusion introduced during preparation needs a reason code, including
false positives and cases that would require unrealistic tests. Fix the revision and timeout before
collecting study observations.

For example, PHPStan might detect a change that no realistic PHPUnit test would catch. An annotation
added to the PHPUnit control would also prevent PHPStan from evaluating that mutant on the same revision.
Use a PHPStan control that leaves the mutation available for evaluation. Both reports show the change,
but only the PHPStan report provides evidence of detection.

Report the control separately. Preparing it can eliminate every test gap the mutator reveals. Including
it in a combined actionability rate would give the number of examples in the control undue influence
over the result for the other projects.

### Reliability Check

Outcome instability is a validity check on the experiment, not a quality metric for the mutator:

```math
\frac{\text{mutations whose native status changes across identical runs}}
     {\text{mutations evaluated repeatedly}}
```

The rerun schedule is fixed before the first result is observed. The same test framework also runs repeatedly on the
original code under the same conditions. The record includes status transitions, failing tests or diagnostics,
failure signatures and runtime dispersion. Instability associated with baseline failures is reported separately
from instability observed only under mutation.

High instability indicates that observed differences in status and timing may result from test or environmental
noise. It does not, by itself, show that the mutator is unreliable.

<details>
<summary>Research basis and terminology</summary>

Flaky test outcomes and non-deterministic coverage can change mutation-testing results. Shi, Bell, and Marinov found
non-deterministic coverage even for tests whose pass/fail outcome appeared stable, and showed that score differences
can be smaller than variation caused by flakiness [\[5\]](#ref-5). Repeated baseline and mutant runs are therefore
needed to quantify experimental noise.

</details>

## Evaluation Process

An evaluation starts with the decision contributors need to make about a mutator. They review the implementation
and run a small pilot before studying the mutations it generates across a collection of PHP projects.
The [experimental design](#experimental-design) determines which projects and mutations to study and how to
compare results. The [metrics](#what-we-measure) define how to calculate and interpret the results for each dimension.

### 1. Evaluation Claim

The evaluation claim describes:

- The transformation and the testing weakness or defect it is intended to expose.
- The contexts in which it does and does not apply.
- Positive, negative, and boundary examples.
- The PHP projects selected for the study and why they are relevant to the decision.
- The decision being considered and the evidence required to make it.

For a change to an existing mutator, the claim includes the expected effect. For example, a new guard may be
intended to remove equivalent mutations without removing actionable ones.

### 2. Transformation Review

The review of `canMutate()` and `mutate()` precedes the corpus study and establishes whether the mutator:

- Changes behaviour which a developer could reasonably want a test or static analyser to detect.
- Generates mutations that Infection can materialise and evaluate without reporting syntax errors.
- Avoids known equivalent, redundant, irrelevant, and arid mutations when they can be suppressed cheaply and safely.
- Preserves the node attributes needed to materialise the mutant.
- Does not unintentionally duplicate another enabled mutator.

The review flags transformations that can cause fatal errors or infinite loops for assessment of their
actionability and cost.

The canonical mutator test covers the accepted, rejected, and boundary examples. Passing it shows that the
implementation matches the declared transformation; it does not establish actionability on real projects.

Before the pilot, [prepare the control](#preparing-the-control-project) for each test framework. If this
work reveals no practical use for the transformation, the developer can stop here.

### 3. Pilot

A pilot runs the candidate mutator with one test framework on a few different subjects. When the pilot is small, every
mutation is inspected. The pilot identifies implementation faults, refines the classification rules, estimates the
runtime, and informs the sample size for the main study.

Pilot observations are excluded from the main result if the mutator or protocol changed in response to them.

### 4. Corpus Evaluation

On each subject we repeat the runs for the selected [mutator and test framework](#one-mutator-and-one-test-framework-per-run)
with `--with-uncovered` and `--with-ignored`. We record the status of every generated mutation and the
outcome and cost of each attempt. On projects outside the control, retain observed errors and timeouts.

After aggregating [repeated observations](#repeated-observations), run the automated review on the distinct
mutations eligible under the [study population rules](#study-populations) or a random sample of them.
Include ignored mutations in the review and report disputed exclusions. [Verify proposed tests](#verifying-proposed-tests)
before counting the improvements they demonstrate.

When comparing two implementations of a mutator, we run them separately with the same test framework on the same
subjects in the same environment. The comparison reports mutations added, removed and shared, together with
paired project-level results. Otherwise, aggregate totals can hide a regression in one project behind a larger project.

### 5. Evidence and Decision

The [evaluation report](#evaluation-report) contains raw counts, proportions, uncertainty intervals, cost
distributions, protocol deviations, and significant negative examples. It discusses validity, actionability,
and cost separately. The Infection team uses that evidence to make its decision.

## Evaluation Report

For each unavailable metric, the report explains what data is missing, why it is missing, and how this limits
the conclusions. For example, measuring a mutant's peak resident memory tells us how much memory its process
used at peak. To determine how much the mutation changed that peak, we also need the same measurement for
the original code.

The report covers the following points separately for each combination of mutator and test framework.

1. The declared transformation, decision rule, selected projects and revisions, environment, and number of runs.
2. Syntactic validity rate.
3. The actionability-classification table, raw category counts, actionability rate, unresolved proportion
   and uncertainty intervals. Group mutations that suggest the same improvement and include the results
   of running each proposed test.
4. Generated, ignored, uncovered and evaluated counts, the native status distribution, and ignored mutations
   by reason, including disputed exclusions.
5. Generation wall time, throughput, and peak memory.
6. Mutant and matched-baseline evaluation times, overhead and amplification by status, plus the selected-test
   workload when using a test runner.
7. Mutant and matched-baseline peak memory, their overhead and amplification, and maximum combined run-level memory.
8. End-to-end wall time and aggregate evaluation-time amplification.
9. Outcome and runtime instability.
10. Per-project results, identifying the control separately, the aggregation method and any deviations
    from the standard procedure disclosed by the person presenting the report.

No individual metric determines the decision. The evidence supports a mutator when its implementation is valid, its
mutations are sufficiently actionable on the selected projects, and its computational cost satisfies the decision
rule recorded before the study.

## Limitations

Repeating a run helps estimate variability on the [selected projects](#scope). It gives us no additional
evidence about projects outside that set. A result based on many mutations from a single project may depend
heavily on that project's coding practices and test suite.

Some measurements also require decisions about what to count. The
[tooling guide](mutator-performance-tooling.md#measurement-limitations) describes the data currently available
for these measurements.

### Memory Usage Policy and Terminology

The [peak-memory overhead](#peak-memory-overhead) calculation uses peak resident set size. A test framework's
memory figure may cover only part of the process's memory. A comparison requires the same measure, unit and
collection method for the mutant and the original code. The method for measuring combined resident memory
across concurrent processes remains open. Until it is defined, the run-level figure cannot support a decision.

### Exhaustion Rate and Crash Rate

An exhaustion rate could measure the proportion of evaluated mutations whose processes reach the memory limit.
A crash rate would also require a definition of which failures count as crashes and how to handle overlap with
memory exhaustion. Both rates remain open questions and are excluded from the decision.

## References

1. <a id="ref-1"></a>Goran Petrović, Marko Ivanković, Gordon Fraser, and René Just, "Practical Mutation Testing at
   Scale: A View from Google," _IEEE Transactions on Software Engineering_, vol. 48, no. 10, pp. 3900–3912, 2022,
   doi: [10.1109/TSE.2021.3107634][PracticalMutationTesting].
2. <a id="ref-2"></a>Goran Petrović and Marko Ivanković, "State of Mutation Testing at Google," _Proceedings of the
   40th International Conference on Software Engineering: Software Engineering in Practice_, pp. 163–171, 2018,
   doi: [10.1145/3183519.3183521][StateOfMutationTesting].
3. <a id="ref-3"></a>Goran Petrović, Marko Ivanković, Gordon Fraser, and René Just, "Does Mutation Testing Improve
   Testing Practices?", _Proceedings of the 43rd International Conference on Software Engineering_, pp. 910–920, 2021,
   doi: [10.1109/ICSE43902.2021.00087][MutationTestingPractices].
4. <a id="ref-4"></a>Alessandro Viola Pizzoleto, Fabiano Cutigi Ferrari, Jeff Offutt, Leo Fernandes, and Márcio
   Ribeiro, "A Systematic Literature Review of Techniques and Metrics to Reduce the Cost of Mutation Testing,"
   _Journal of Systems and Software_, vol. 157, 2019,
   doi: [10.1016/j.jss.2019.07.100][MutationCostReview].
5. <a id="ref-5"></a>August Shi, Jonathan Bell, and Darko Marinov, "Mitigating the Effects of Flaky Tests on
   Mutation Testing," _Proceedings of the 28th ACM SIGSOFT International Symposium on Software Testing and
   Analysis_, pp. 112–122, 2019,
   doi: [10.1145/3293882.3330568][FlakyTests].
6. <a id="ref-6"></a>Y. Ivanova and A. Khritankov, "RegularMutator: A Mutation Testing Tool for Solidity Smart
   Contracts," _Procedia Computer Science_, vol. 178, pp. 75–83, 2020,
   doi: [10.1016/j.procs.2020.11.009][RegularMutator].
7. <a id="ref-7"></a>Yue Jia and Mark Harman, "An Analysis and Survey of the Development of Mutation Testing," _IEEE
   Transactions on Software Engineering_, vol. 37, no. 5, pp. 649–678, 2011,
   doi: [10.1109/TSE.2010.62][MutationSurvey].
8. <a id="ref-8"></a>Lingming Zhang, Milos Gligoric, Darko Marinov, and Sarfraz Khurshid, "Operator-Based and Random
   Mutant Selection: Better Together," _Proceedings of the 28th IEEE/ACM International Conference on Automated
   Software Engineering_, pp. 92–102, 2013,
   doi: [10.1109/ASE.2013.6693070][MutantSelection].
9. <a id="ref-9"></a>Lingming Zhang, Darko Marinov, and Sarfraz Khurshid, "Faster Mutation Testing Inspired by Test
   Prioritization and Reduction," _Proceedings of the 2013 International Symposium on
   Software Testing and Analysis_, 2013,
   doi: [10.1145/2483760.2483782][FasterMutationTesting].
10. <a id="ref-10"></a>Pedro Delgado-Pérez, Ana Belén Sánchez, Sergio Segura, and Inmaculada Medina-Bulo,
    "Performance Mutation Testing," _Software Testing, Verification and Reliability_, vol. 30, no. 5, 2020,
    doi: [10.1002/stvr.1728][PerformanceMutationTesting].

## Glossary

The [mutation testing glossary][Nomenclature] defines [mutator](nomenclature.md#mutator),
[mutation](nomenclature.md#mutation), [mutant](nomenclature.md#mutant) and the stages of mutation analysis.
The terms below describe how we study a mutator in Infection.

### Planning a Study

- A **subject** is one PHP project at the revision selected for the study. Together the subjects form the
  **corpus**.
- A **control project** is a subject prepared to demonstrate which changes the selected test framework can
  detect and to document the exceptions.
- The **evaluation claim** describes what we want to establish about the mutator, for which subjects and
  for what decision.
- A **pilot** is a small preliminary study used to try out the procedure and estimate the work involved.
- The **protocol** is the plan for selecting subjects, running Infection, reviewing mutations and analysing
  results. A **protocol deviation** is a departure from that plan.
- A **decision rule** specifies how the evidence will inform a decision. An **acceptance threshold** is a
  numerical limit used in such a rule.
- A **metric** quantifies one aspect of performance. For example, the syntactic validity rate measures the
  proportion of distinct evaluated mutations for which Infection reported no syntax error.

### Units of Observation and Analysis

Suppose we want to know whether a change to a mutator improves syntactic validity across PHP projects.
For each project, we run Infection several times with each implementation on the same revision. We randomise
the run order, record the detection statuses and compare the two validity rates for each project.

| Term | Meaning | In this study |
|---|---|---|
| **Unit of observation** | The entity about which we record a measurement. | A mutation. We record whether Infection ever reported a syntax error for it. |
| **Experimental unit** | The smallest unit to which we can independently assign a condition in an experiment. | An Infection run. We choose the implementation for the whole run. |
| **Unit of analysis** | The entity that contributes one value or comparison to the analysis. | A project. Each contributes one difference between the two validity rates. |

These units depend on the question being studied. If we measure the total duration of each run, the run
itself is the unit of observation.

### Runs and Observations

- A **run** is one invocation of Infection on a subject with the selected mutator and test framework.
- A **series** groups all runs on one subject with the same mutator implementation and test framework
  under the same study conditions. Running `MatchArmRemoval` on Infection with PHPUnit three times
  gives three runs in one series. Running it with PHPStan starts a second series.
- A **round** includes one run from each selected series. With two subjects, two mutators and two
  test frameworks, three complete rounds produce 24 runs across eight series.
- An **observation** is a recorded result, such as a mutation's detection status in one run.
- A **distinct mutation** is a particular change made by a mutator at a source location in a subject.
  Seeing the same change there in five runs gives five observations of one mutation.
- A **test framework** is the tool used to detect mutants, such as a test runner or a static analyser (SA).
- A **mutant evaluation** determines the outcome for one mutant. An **evaluation attempt** is one invocation
  of a test framework. In a study run, only the selected test framework can attempt to detect the mutant.
- The **native detection status** is the outcome Infection records before the study groups results. For
  example, `killed by SA` means a static analyser detected the mutant. A status can also explain why no
  evaluation took place.
- A **killed mutant** was detected by the tests or static analysis. An **escaped mutant** survived the
  configured checks. An **uncovered mutant** has no associated tests covering its location.
- **Outcome instability** occurs when the same mutation's status changes across runs under the same conditions.
  A **flaky test** can pass in one run and fail in another under those conditions.

### Populations and Samples

- A **study population** is the full set of interest for a particular question. The **denominator** of a
  rate is the count we divide by. For actionability, we divide the number of actionable mutations by the
  number of [classified mutations](#study-populations).
- The **sampling frame** is the list from which we draw a **sample**, the subset selected for study.
  If we select 50 entries from a list of 500 distinct mutations, the **sample size** is 50.
- **Randomisation** uses chance to make a choice, such as which mutations to review or which implementation
  to run first.
- **Clustering** occurs when observations within a group are related. Mutations in one file may all depend on
  the same test, so one flaky test can affect many observations together.
- **Stratification** separates observations into groups for sampling or analysis. Reporting execution times
  separately for killed and escaped mutants is an example.
- **Aggregation** combines observations into a summary. **Weighting** determines how much each observation or
  group contributes. Averaging the project rates gives each project equal weight. Pooling the mutation counts
  gives larger mutation sets more influence.

### Actionability Review

- A **review** is an automated assessment of a mutation. Its **classification** is the
  [category](#actionability-rate) assigned to it. A result of `cannot determine` completes the review
  but leaves actionability unresolved. A human can override any judgement.
- An [**actionable mutation**](nomenclature.md#actionable-mutation) reveals a justified improvement.
  A [**productive mutation**](nomenclature.md#productive-mutation) reveals one the affected developer
  considers worthwhile.

### Estimates and Comparisons

- A **point estimate** is a single value calculated from a sample to estimate a population quantity.
  If 30 of 50 randomly sampled mutations are actionable and all 50 were classified, the estimated rate is 60%.
- An **uncertainty interval** expresses uncertainty around an estimate. A **confidence interval** is one
  example. A 95% confidence interval uses a method that would capture the true value in about 95% of repeated
  samples under the study's assumptions.
- **Precision** describes how narrowly the data let us estimate a value. At the same confidence level,
  a narrower interval indicates greater precision.
- **Paired observations** are measurements matched on the same unit, such as the validity rates of two mutator
  implementations on the same subject.
- An **effect size** measures the magnitude of a difference. A rise from 60% to 75% is an absolute increase
  of 15 percentage points and a relative increase of 25%.
- **Statistical significance** means a result meets a statistical test's threshold for evidence against a
  hypothesis such as no difference. **Practical importance** depends on whether the effect matters for the decision.

### Time and Memory

- **Wall time** measures elapsed time, including time spent waiting. Two concurrent processes can each run
  for ten seconds while only ten seconds elapse for the user.
- **Generation throughput** counts mutations generated per unit of time. **Evaluation workload** counts
  test selections across mutants. Selecting the same test for three mutants counts as three selections.
- A **matched baseline** measures the same test framework performing the same work on the original code under
  the same process conditions. **Nominal test time** estimates the duration of selected tests by adding
  their individual timings and excludes process startup.
- **Overhead** measures the difference from the baseline. **Amplification** expresses the ratio to it.
  A six-second evaluation with a four-second baseline has two seconds of overhead and 1.5× amplification.
- The **median** is the middle value of an ordered set, or the average of the two middle values.
  **p95** is the 95th percentile. A p95 of three seconds means that about 95% of observations took at most
  three seconds. **Dispersion** describes how widely those times vary.
- A **censored observation** gives only a bound on the value of interest. When a process times out after
  ten seconds, we know it had yet to finish at that point. Its eventual completion time is unknown.
- **Peak resident set size** is the largest amount of physical memory occupied by a process at any one time
  during the measurement.

[Benchmarking]: benchmarking.md
[FasterMutationTesting]: https://doi.org/10.1145/2483760.2483782
[FlakyTests]: https://doi.org/10.1145/3293882.3330568
[MutantSelection]: https://doi.org/10.1109/ASE.2013.6693070
[MutationCostReview]: https://doi.org/10.1016/j.jss.2019.07.100
[MutationSurvey]: https://doi.org/10.1109/TSE.2010.62
[MutationTestingPractices]: https://doi.org/10.1109/ICSE43902.2021.00087
[Nomenclature]: nomenclature.md
[PerformanceMutationTesting]: https://doi.org/10.1002/stvr.1728
[PracticalMutationTesting]: https://doi.org/10.1109/TSE.2021.3107634
[RegularMutator]: https://doi.org/10.1016/j.procs.2020.11.009
[StateOfMutationTesting]: https://doi.org/10.1145/3183519.3183521
