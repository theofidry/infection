# Mutator evaluation

The [evaluation methodology](../../doc/mutator-evaluation-methodology.md) calls for separate runs
for each mutator and evaluator. Start with `UnwrapArrayValues` and `MatchArmRemoval` on these two subjects.

| Subject | Source and tests | Revision |
| --- | --- | --- |
| Brick Money | `corpus/brick-money/project` | Git submodule pinned by this repository |
| Infection | This repository's `src/` and `tests/phpunit/` | Current checkout |

Use a clean checkout and record `git rev-parse HEAD` and `git submodule status` before collecting
observations. Keep the same revisions and lock files for all repetitions. Each project uses its own
versions of PHPUnit and PHPStan.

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

## Check the original code

```sh
(
    cd tests/mutator-evaluation/corpus/brick-money/project || exit 1
    vendor/bin/phpunit
    vendor/bin/phpstan analyse
)
vendor/bin/phpunit
make phpstan
```

## Run a PHPUnit pilot

Each subject has a dedicated Infection configuration. Run the Infection executable from the subject's
working directory so it finds the subject's dependencies.

```sh
(
    cd tests/mutator-evaluation/corpus/brick-money/project || exit 1
    ../../../../../bin/infection -c ../infection.json5 --mutators=UnwrapArrayValues --threads=1 --with-uncovered --with-ignored
)
bin/infection -c tests/mutator-evaluation/corpus/infection/infection.json5 --mutators=UnwrapArrayValues --threads=1 --with-uncovered --with-ignored
```

The reports append to `var/mutator-evaluation/brick-money.jsonl` and `var/mutator-evaluation/infection.jsonl`.
Keep repetitions together. Move each report to a unique filename before switching to `MatchArmRemoval`
or changing the study conditions.

## Run a PHPStan pilot

After moving any previous reports, run the following from the repository root. The same report
paths now collect only PHPStan observations. The analyser checks the original project first.

```sh
(
    cd tests/mutator-evaluation/corpus/brick-money/project || exit 1
    ../../../../../bin/infection -c ../infection.json5 --mutators=UnwrapArrayValues --threads=1 \
        --static-analysis-only --static-analysis-tool=phpstan --with-ignored
)
bin/infection -c tests/mutator-evaluation/corpus/infection/infection.json5 --mutators=UnwrapArrayValues --threads=1 \
    --static-analysis-only --static-analysis-tool=phpstan --with-ignored
```

See the [tooling limitations](../../doc/mutator-performance-tooling.md#missing-observations)
before interpreting PHPStan results.
