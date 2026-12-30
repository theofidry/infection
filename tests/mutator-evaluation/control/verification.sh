#!/usr/bin/env bash

# Source from the control project directory. Keep both reports for the duration of this verification.
root=$(cd ../../../.. && pwd)
scratch=$(mktemp -d)

trap 'rm -rf "$scratch"' EXIT

# Check the expected PHPUnit kills ($1), kills shared with PHPStan ($2) and ignored mutations ($3).
verify_phpunit() {
    local kills=$1 shared=$2 ignored=$3
    local report=$scratch/phpunit.json

    "$root/bin/infection" --with-uncovered --with-ignored --no-progress --no-interaction --logger-json="$report"

    # An ignored mutation contributes to the population but has no evaluation attempt.
    jq -er --arg source "$PWD/src/" --argjson kills "$kills" --argjson shared "$shared" --argjson ignored "$ignored" '
        [.killed[] | select(.mutator.originalFilePath | startswith($source))] as $mutants |
        if .stats.totalMutantsCount == ($kills + $ignored) and .stats.ignoredCount == $ignored
            and .stats.killedCount == $kills and ($mutants | length) == $shared
        then $mutants[].id
        else error("Expected \($kills) PHPUnit kills (\($shared) shared) and \($ignored) ignored")
        end
    ' "$report" > "$scratch/ids"
}

# Check the shared mutation IDs from verify_phpunit and the PHPStan diagnostic identifier ($1).
verify_phpstan() {
    local diagnostic=$1
    local analysis=$scratch/phpstan.json

    "$root/bin/infection" -c infection.phpstan.json5 --static-analysis-only --with-ignored \
        --no-progress --no-interaction --logger-json="$analysis"

    # Match the shared mutations by ID and check PHPStan's JSON before the verbose stderr output.
    jq -er --rawfile ids "$scratch/ids" --arg expected "$diagnostic" '
        if .stats.totalMutantsCount == .stats.killedByStaticAnalysisCount
            and ([.killedByStaticAnalysis[].id] | sort) == ($ids | split("\n") | map(select(length > 0)) | sort)
        then .killedByStaticAnalysis[]
        else error("PHPStan must detect exactly the shared mutants")
        end |
        (.processOutput | split("\n")[0] | fromjson) as $result |
        if $result.errors == [] and [$result.files[].messages[].identifier] == [$expected]
        then "\(.id) \($expected)"
        else error("Expected only \($expected) for \(.id), got \($result)")
        end
    ' "$analysis"
}
