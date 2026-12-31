Run all combinations of `--with-ignored` and `--with-uncovered`. One covered mutation has two
applicable annotations and two matching diff patterns. The uncovered mutation has only a named
annotation. Each exclusion must keep its origin and prevent evaluation.

The standalone analysis run uses the debug adapters to verify that only the analyser runs on the
original code and the eligible mutant. Both ignored mutations keep their exclusions without coverage.
