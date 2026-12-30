# Mutator evaluation

The [evaluation methodology](../../doc/mutator-evaluation-methodology.md) calls for separate runs
for each mutator and test framework. Start with `UnwrapArrayValues` and `MatchArmRemoval` on these two subjects.

| Subject | Source and tests | Revision |
| --- | --- | --- |
| Brick Money | `corpus/brick-money/project` | Git submodule pinned by this repository |
| Infection | This repository's `src/` and `tests/phpunit/` | Current checkout |

Use a clean checkout for study measurements. Keep the same revisions and lock files for all
repetitions. Each project uses its own versions of PHPUnit and PHPStan.

## Verify the controls

The [controls](../../doc/mutator-evaluation-methodology.md#preparing-the-control-project) use the
repository's locked dependencies. From the repository root, run the following with Bash, `jq` and
a PHP coverage driver available.

```sh
composer install
tests/mutator-evaluation/control/verify
```

To verify a single control, run its own script.

```sh
tests/mutator-evaluation/control/unwrap-array-values/verify
tests/mutator-evaluation/control/match-arm-removal/verify
```

Each control defines its expected results in its executable `verify` script.
The [shared checks](control/verification.sh) compare the PHPUnit and PHPStan results.
The top-level verifier runs every `control/*/verify` and exits with a failure if any control fails.

| Control | Shared by PHPUnit and PHPStan | Additional PHPUnit cases |
| --- | --- | --- |
| `UnwrapArrayValues` | Returning an associative array or a filtered array with gaps violates a `list<string>` return type. | Exporting a JSON array and a positionally indexed row requires consecutive numeric keys. |
| `MatchArmRemoval` | Each of three delivery methods needs a fee. Removing any arm makes the enum match incomplete. | The shipping zone depends on three grouped countries, one separate country and a default destination. |

PHPUnit covers `src/` and `phpunit-only/`. The latter contains scenarios where a type check alone
cannot establish the full behaviour. Both controls run Infection with `--with-uncovered --with-ignored`.
PHPUnit must kill all four array mutants and all eight match mutants. One additional call in
`RecipientExport::names()` has the exclusion reason `EQUIVALENT` because `array_keys()` already returns
a list. The report records it as the fifth mutation with status `ignored`.

Each verifier uses `infection.phpstan.json5` and `--static-analysis-only` for the shared cases in
`src/`. PHPStan checks the original code at maximum level and evaluates each mutant. The verifier
matches the mutation IDs against the PHPUnit run and checks for exactly one diagnostic per mutant.
The two array mutants must produce `return.type` and the three enum mutants must produce `match.unhandled`.
The controls disable ShipMonk's dead method, property and enum case checks because the temporary
mutant files fall outside the paths where the extension recognises `@api`.

Each control appends to separate reports in `var/mutator-evaluation/control/phpunit/` and
`var/mutator-evaluation/control/phpstan/`. Keep these separate from corpus measurements.

## Prepare the corpus projects

Run the commands below from the Infection repository root. Only the PHPUnit runs need a coverage driver.
Brick Money's PHPUnit bootstrap requires `intl`, and its database tests use `pdo_sqlite`
with an in-memory database. The runner checks both PHP CLI extensions before creating
or cleaning the report directory.

```sh
composer install
money=tests/mutator-evaluation/corpus/brick-money
git submodule update --init -- "$money/project"
cp "$money/composer.lock" "$money/project/composer.lock"
composer install --working-dir="$money/project"
```

Brick Money ignores its lock file. We keep a copy next to the submodule so subsequent installations
resolve to the same versions. Its source, tests and test framework configurations need no patches.

## Run an evaluation

Use the same runner for a small [pilot](../../doc/mutator-evaluation-methodology.md#3-pilot)
and a full corpus evaluation.

After preparing both projects, run one round from the repository root with Bash, Git, PHP and `jq`
available. By default, one round runs all eight combinations of project, test framework and mutator.

```sh
tests/mutator-evaluation/run-evaluation 1
```

Run without arguments or with `--help` to see the options. Pass `--mutator` once with a single
name or a comma-separated list of distinct names without spaces. Each mutator runs separately
on both projects with both test frameworks.

```sh
tests/mutator-evaluation/run-evaluation --mutator MatchArmRemoval,UnwrapArrayValues
```

The runner verifies each selected mutator's control once before the first round.
If a control fails, the runner stops before creating or cleaning the evaluation directory.

Use `--report-dir` to name the evaluation directory. The path can be absolute or relative to
the current working directory.
For example, the following command creates an evaluation named `match-arms` in the review tool's picker.

```sh
tests/mutator-evaluation/run-evaluation --mutator MatchArmRemoval \
    --report-dir devTools/mutator-performance-review/var/reports/match-arms
```

**Reusing an evaluation directory replaces its results.** The runner clears the previous run list,
observations, generated configurations, summaries and logs, including those for mutators
omitted from the new run. It keeps manual `reviews.json` files. Choose a new directory to keep
the previous observations or to start with independent reviews. The runner refuses to clean
unrelated directories or evaluations containing symbolic links.

For repeated observations, pass the number of complete rounds. For example, the following command
starts a fresh evaluation with three observations per mutation if all rounds generate the same population.

```sh
tests/mutator-evaluation/run-evaluation 3
```

The runner uses one worker and reuses the project caches. Even rounds run in reverse order.
Each invocation of Infection checks the original project with the selected test framework before
evaluating mutants. PHPUnit includes uncovered code. PHPStan runs with `--static-analysis-only`.
Both include ignored mutations. A failed command stops the evaluation and leaves the logs for diagnosis.

### Inspect the results

The runner prints the evaluation directory. By default it creates
`evaluation-<timestamp>-<suffix>` under `devTools/mutator-performance-review/var/reports/`.
The picker recognises evaluation directories by their `runs.jsonl` file, regardless of the
directory name. If you choose another location, copy the directory there to review it.
The following files describe the evaluation and its results.

| File | Contents |
| --- | --- |
| `settings.json` | PHP and Infection versions, PHP extensions, number of rounds, run order and cache policy |
| `brick-money.json`, `infection.json` | Git revision, working tree changes, Composer lock file hash and test framework versions |
| `runs.jsonl` | One entry per completed run with its series, round, run ID, command, population size and status counts |

The runner sets `logs.mutatorPerformance` in the generated configuration for each series.
The `series` field in `runs.jsonl` gives the directory as `project/testFramework/mutator`.
For example, `brick-money/phpstan/UnwrapArrayValues` contains the results for PHPStan
evaluating `UnwrapArrayValues` on Brick Money.
Each series directory contains the resolved `infection.json`, a console log and a summary for each round
(`1.log`, `1.json`, and so on), and the append-only `observations.jsonl` for the
[review tool](../../devTools/mutator-performance-review/README.md). The runner checks the new
observations against Infection's total and rejects duplicate mutation IDs within a run.
If a run generates no mutations, its entry has a null run ID.

Start the review tool from the repository root.

```sh
make mutator-performance-review
```

Open <http://localhost:8000> and select the evaluation by its directory name.
Choose a project and mutator, then open **Compare** to see PHPUnit and PHPStan outcomes
side by side. Selecting an outcome opens its [review](../../devTools/mutator-performance-review/README.md#review-an-evaluation).
The app saves edits in `reviews.json` in the corresponding series directory.

Use one round to check the workflow. See the [tooling limitations](../../doc/mutator-performance-tooling.md#missing-observations)
before interpreting timing or validity measurements.
