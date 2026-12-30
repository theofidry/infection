"""Group an evaluation directory or standalone report into review units without changing the report."""

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path


def records(path):
    with path.open(encoding="utf-8") as stream:
        for line, text in enumerate(stream, 1):
            if not text.strip():
                continue
            try:
                yield json.loads(text)
            except ValueError as error:
                raise ValueError(f"{path} line {line}: {error}") from error


def series(report, selected):
    if report.is_file():
        if selected or report.name == "runs.jsonl":
            raise ValueError("Pass the evaluation directory to select a series")
        yield None, report, None
        return

    runs = {}
    for run in records(report / "runs.jsonl"):
        key = run["series"]
        if not re.fullmatch(r"[\w-]+/[\w-]+/[\w-]+", key):
            raise ValueError(f"Invalid series {key!r}")
        if selected and selected != key:
            continue
        counts = runs.setdefault(key, {})
        run_id = run["runId"]
        if run_id is None and run["mutations"] == 0:
            continue
        if not run_id or run_id in counts:
            raise ValueError(f"Missing or repeated run ID in {key}")
        counts[run_id] = run["mutations"]
    if not runs:
        raise ValueError("No matching completed series")
    for key, counts in runs.items():
        yield key, report / key / "observations.jsonl", counts


def inventory(key, path, expected, args):
    groups = defaultdict(dict)
    counts = Counter()
    for row in records(path):
        mutation = row["mutation"]
        identity, run = mutation["id"], row["runId"]
        if not identity or not run or not row["detectionStatus"]:
            raise ValueError(f"Missing ID or status in {path}")
        if key and mutation["mutatorName"] != key.split("/")[-1]:
            raise ValueError(f"Wrong mutator in {path}")
        history = groups[identity]
        if run in history:
            raise ValueError(f"Duplicate mutation {identity} in run {run}")
        if history and next(iter(history.values()))["mutation"] != mutation:
            raise ValueError(f"Inconsistent metadata for {identity} in {path}")
        history[run] = row
        counts[run] += 1
    if expected is not None and dict(counts) != {k: v for k, v in expected.items() if v}:
        raise ValueError(f"Run counts disagree with runs.jsonl for {key}")

    for identity, history in groups.items():
        statuses = Counter(row["detectionStatus"] for row in history.values())
        if (args.id and identity != args.id) or (args.status and args.status not in statuses):
            continue
        meta = next(iter(history.values()))["mutation"]
        result = dict(series=key, id=identity, mutator=meta["mutatorName"], source=meta["source"],
                      statuses=dict(statuses), runIds=list(history))
        if expected is not None:
            result["missingRunIds"] = [run for run in expected if run not in history]
        if args.id:
            result["observations"] = list(history.values())
        yield result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="Evaluation directory or standalone observations JSONL")
    parser.add_argument("--series", help="Project/test-framework/mutator key from runs.jsonl")
    parser.add_argument("--status", help="Match any round and retain the whole history")
    parser.add_argument("--id", help="Include full evidence for this exact mutation ID")
    args = parser.parse_args()
    for key, path, expected in series(args.report, args.series):
        for result in inventory(key, path, expected, args):
            print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(f"Cannot inventory report: {error}")
