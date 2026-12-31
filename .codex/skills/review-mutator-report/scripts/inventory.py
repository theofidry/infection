"""List review units or save completed judgements for a mutator report."""

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import NamedTemporaryFile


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


def inventory(key, path, expected, *, mutation_id=None, status=None):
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
        if (mutation_id and identity != mutation_id) or (status and status not in statuses):
            continue
        meta = next(iter(history.values()))["mutation"]
        result = dict(series=key, id=identity, mutator=meta["mutatorName"], source=meta["source"],
                      statuses=dict(statuses), runIds=list(history))
        if expected is not None:
            result["missingRunIds"] = [run for run in expected if run not in history]
        if mutation_id:
            result["observations"] = list(history.values())
        yield result


IGNORED = "non-actionable — ignored"
CLASSIFICATIONS = {
    "actionable — tests",
    "actionable — subject",
    "non-actionable — already tested",
    "non-actionable — equivalent",
    "non-actionable — irrelevant or arid",
    IGNORED,
    "cannot determine",
}


def completed_reviews(batch, mutations):
    if not isinstance(batch, list) or not batch:
        raise ValueError("Expected a non-empty JSON array of reviews")

    reviews = {}
    for entry in batch:
        identity = entry["mutationId"]
        label = entry["classification"]
        if identity not in mutations or identity in reviews:
            raise ValueError(f"Unknown or repeated mutation ID: {identity}")
        statuses = mutations[identity].keys()
        if statuses == {"not covered"}:
            raise ValueError(f"Uncovered mutation outside the review population: {identity}")
        if label not in CLASSIFICATIONS or (label == IGNORED) != (statuses == {"ignored"}):
            raise ValueError(f"Invalid classification for {identity}: {label}")
        if not isinstance(entry["rationale"], str) or not entry["rationale"].strip():
            raise ValueError(f"Missing rationale for {identity}")
        review = dict(mutationId=identity, reviewer="Automated", classification=label, rationale=entry["rationale"])
        for field in ("proposedImprovement", "uncertainty", "exclusionDispute"):
            value = entry.get(field)
            if value is not None and not isinstance(value, str):
                raise ValueError(f"Expected text for {field} on {identity}")
            review[field] = value
        if review["exclusionDispute"] and label != IGNORED:
            raise ValueError(f"Only ignored mutations can have exclusion disputes: {identity}")
        reviews[identity] = review
    return reviews


def read_reviews(path):
    if path.is_symlink():
        raise ValueError(f"Refusing to replace symbolic link {path}")
    if not path.exists():
        return {}
    saved = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(saved, dict) or not all(isinstance(item, dict) for item in saved.values()):
        raise ValueError(f"Invalid reviews file: {path}")
    return saved


def save(path, batch):
    existing = read_reviews(path)
    additions = {key: value for key, value in batch.items() if key not in existing}
    if additions:
        merged = {**existing, **additions}
        with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
        try:
            temporary.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            if read_reviews(path) != existing:
                raise ValueError(f"Reviews changed during save: {path}")
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
        if read_reviews(path) != merged:
            raise ValueError(f"Reviews changed after save: {path}")
    print(json.dumps(dict(path=str(path), saved=list(additions), preserved=sorted(batch.keys() & existing.keys()))))


def save_batch(args, parser):
    if args.status or args.id:
        parser.error("Use --id and --status only when listing mutations")
    if args.report.is_dir() and not args.series:
        parser.error("Choose one --series per batch")
    (key, path, expected), = series(args.report, args.series)
    if path.suffix != ".jsonl" or path.is_symlink():
        parser.error("Expected an observations JSONL file")
    if key:
        if path.resolve().parent != args.report.resolve() / key:
            parser.error("Series path must stay inside the evaluation")
        target = path.with_name("reviews.json")
    else:
        if path.name == "observations.jsonl" and (path.resolve().parent / "../../../runs.jsonl").exists():
            parser.error("Use the evaluation directory and --series")
        target = path.with_name(f"{path.stem}-reviews.json")
    mutations = {row["id"]: row["statuses"] for row in inventory(key, path, expected)}
    save(target, completed_reviews(json.load(sys.stdin), mutations))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="Evaluation directory or standalone observations JSONL")
    parser.add_argument("--series", help="Project/test-framework/mutator key from runs.jsonl")
    parser.add_argument("--status", help="Match any round and retain the whole history")
    parser.add_argument("--id", help="Include full evidence for this exact mutation ID")
    parser.add_argument("--save", action="store_true", help="Merge a JSON array of reviews from stdin")
    args = parser.parse_args()
    if args.save:
        save_batch(args, parser)
        return

    for key, path, expected in series(args.report, args.series):
        for result in inventory(key, path, expected, mutation_id=args.id, status=args.status):
            print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError) as error:
        sys.exit(f"Cannot process report: {error}")
