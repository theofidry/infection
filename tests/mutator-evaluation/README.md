# Mutator evaluation

The [evaluation methodology](../../doc/mutator-evaluation-methodology.md) calls for separate runs
for each mutator and evaluator. Start with `UnwrapArrayValues` and `MatchArmRemoval` on these two subjects.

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

| Control | Shared by PHPUnit and PHPStan | Additional PHPUnit cases |
| --- | --- | --- |
| `UnwrapArrayValues` | Returning an associative array or a filtered array with gaps violates a `list<string>` return type. | Exporting a JSON array and a positionally indexed row requires consecutive numeric keys. |
| `MatchArmRemoval` | Each of three delivery methods needs a fee. Removing any arm makes the enum match incomplete. | The shipping zone depends on three grouped countries, one separate country and a default destination. |

PHPUnit covers `src/` and `phpunit-only/`. The latter contains scenarios where a type check alone
cannot establish the full behaviour. The verifier runs Infection with `--with-uncovered --with-ignored` and checks
that PHPUnit kills all four array mutants and all eight match mutants. One additional call in
`RecipientExport::names()` has the exclusion reason `EQUIVALENT` because `array_keys()` already returns
a list. The report records it as the fifth mutation with status `ignored`.

The verifier uses `infection.phpstan.json5` and `--static-analysis-only` for the shared cases in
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
with an in-memory database.

```sh
composer install
money=tests/mutator-evaluation/corpus/brick-money
git submodule update --init -- "$money/project"
cp "$money/composer.lock" "$money/project/composer.lock"
composer install --working-dir="$money/project"
```

Brick Money ignores its lock file. We keep a copy next to the submodule so subsequent installations
resolve to the same versions. Its source, tests and evaluator configurations need no patches.

## Run the pilot

After preparing both projects, run one round from the repository root with Bash, Git, PHP and `jq`
available. One round runs all eight combinations of project, evaluator and mutator.

```sh
tests/mutator-evaluation/run-pilot
```

For repeated observations, pass the number of complete rounds. For example, the following command
starts a fresh pilot with three observations per mutation if all rounds generate the same population.

```sh
tests/mutator-evaluation/run-pilot 3
```

The runner uses one worker and reuses the project caches. Even rounds run in reverse order.
Each invocation of Infection checks the original project with the selected evaluator before
evaluating mutants. PHPUnit includes uncovered code. PHPStan runs with `--static-analysis-only`.
Both include ignored mutations. A failed command stops the pilot and leaves the logs for diagnosis.

### Inspect the results

The runner prints a new directory under `var/mutator-evaluation/` for each pilot.
The following files describe the pilot and its results.

| File | Contents |
| --- | --- |
| `settings.json` | PHP and Infection versions, PHP extensions, number of rounds, run order and cache policy |
| `brick-money.json`, `infection.json` | Git revision, working tree changes, Composer lock file hash and evaluator versions |
| `runs.jsonl` | One entry per completed run with its series, round, run ID, command, population size and status counts |

Each series has its own directory, for example `brick-money/phpstan/UnwrapArrayValues/`.
It contains the resolved `infection.json`, a console log and a summary for each round
(`1.log`, `1.json`, and so on), and the append-only `observations.jsonl` for the
[review tool](../../devTools/mutator-performance-review/README.md). The runner checks the new
observations against Infection's total and rejects duplicate mutation IDs within a run.
If a run generates no mutations, its entry has a null run ID.

Use one round to check the workflow. See the [tooling limitations](../../doc/mutator-performance-tooling.md#missing-observations)
before interpreting timing or validity measurements.
