"""Check one Studio intake export locally with the pinned TrialDesignBench package.

Example from the project root (Python 3.12 and TDB on the import path):
    python scripts/check_intake.py path/to/intake.json
For other studies pass --document path/to/reviewed.md. No network, Docker,
agent, judge or submitted code is used. Temporary task files are discarded.
"""

import argparse
import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

DATA = Path(__file__).resolve().parents[1] / "data"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def document_for(trial_id, source):
    if source:
        return source.read_text(encoding="utf-8")
    if not (DATA / "fulltext.json").is_file():
        raise ValueError("Supply --document pointing to an authorized text or Markdown source.")
    for trial in read_json(DATA / "trials.json"):
        if trial["doi"].lower().replace("/", "_") == trial_id:
            pages = read_json(DATA / "fulltext.json")[trial["id"]]
            return "\n\n".join(
                f"## PDF page {i}\n\n{text}" for i, text in enumerate(pages, 1)
            )
    raise ValueError("Supply an explicit --document for this trial.")


def check(args):
    if args.tdb_src:
        sys.path.insert(0, str(args.tdb_src.resolve()))
    from trialdesignbench import build, dataset

    intake = read_json(args.intake)
    source = document_for(intake["trial_id"], args.document)
    if not source.strip():
        raise ValueError("The source document contains no text.")
    prompts = intake["comparison"]["prompts"]
    task_id = dataset.task_id_from_trial_id(intake["trial_id"])
    with TemporaryDirectory(prefix="tdb-check-") as temp:
        root = Path(temp)
        (root / f"{task_id}.md").write_text(source, encoding="utf-8")
        dataset.import_intake([args.intake], root / "dataset", documents_dir=root)
        issues = dataset.check_dataset(root / "dataset")
        if issues:
            raise ValueError("\n".join(issues))
        build.build_tasks(
            root / "dataset", root / "tasks",
            options=build.BuildOptions(image="offline-placeholder:check"),
        )
        task = root / "tasks" / task_id
        instruction = (task / "instruction.md").read_text(encoding="utf-8")
        questions = read_json(task / "tests" / "rubrics.json")["questions"]
        if [q["question"]["id"] for q in questions] != [q["id"] for q in prompts]:
            raise ValueError("Question IDs changed during import.")
        criteria = [c for q in questions for r in q["rubrics"] for c in r["criteria"]]
        if not criteria or any(c["scoring"] != "Add" for c in criteria):
            raise ValueError("Only non-empty Add rubrics qualify for this check.")
        if len({c["criterion_id"] for c in criteria}) != len(criteria):
            raise ValueError("Duplicate criterion ID in generated rubrics.")
        if any(c["criterion"] in instruction for c in criteria):
            raise ValueError("A full criterion appears in the agent instruction.")
        for text in args.private_text:
            if text in instruction or text in json.dumps(intake, ensure_ascii=False):
                raise ValueError("A specified reviewer note appears in exported content.")
        if args.expect_first and criteria[0]["criterion"] != args.expect_first:
            raise ValueError("The first criterion differs from the expected revision.")
        print(f"{task_id} | import, check and task build passed")
        print(f"{len(questions)} questions, {len(criteria)} distinct Add criteria")
        print("No complete criterion text in agent instruction.")
        if args.expect_first:
            print("First private criterion matches the expected revision.")
        if args.private_text:
            print("Specified reviewer text absent from intake and instruction.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("intake", type=Path)
    parser.add_argument("--document", type=Path, help="UTF-8 Markdown or text")
    parser.add_argument("--tdb-src", type=Path, help="Trusted local TDB src directory")
    parser.add_argument("--private-text", action="append", default=[], help="Text that must be absent")
    parser.add_argument("--expect-first", help="Exact expected first private criterion")
    try:
        check(parser.parse_args())
    except (ValueError, ImportError, OSError, KeyError, IndexError, TypeError) as exc:
        parser.exit(1, f"Check failed. {exc}\n")
