#!/usr/bin/env bash

set -euo pipefail

readonly INFECTION="../../../$1"

run() {
    local expected=$1
    shift
    php "$INFECTION" --no-progress --debug "$@"
    php verify.php "$expected"
}

run 1
run 1 --with-uncovered
run 2 --with-ignored
run 3 --with-ignored --with-uncovered
