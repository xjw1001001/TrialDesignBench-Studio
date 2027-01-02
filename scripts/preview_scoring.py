"""Compile and score a fictional mixed rubric locally, without saving a scorecard.

Use the isolated 1.8.0 Python with STUDIO_SCORING_V2=1. Run with --list-ids
before supplying --rubric-hash HASH and one --verdict ID=VALUE for each ID.
All labels and answers are synthetic. No model, submission or Harbor is run.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.compile_task import compile_private
from backend.score_task import score_rubric
from scripts import dev


def synthetic_payload(*, all_add=False):
    data = dev.synthetic_workspace()
    check = data["decisions"][0]["questions"][0]["criteria"][1]
    # Keep the public question, document and IDs fixed while varying polarity.
    check["text"] = "Adds an extra fictional procedure."
    check["scoring"] = "Add" if all_add else "Deduct"
    return dev._build_input(data)


def preview(*, all_add=False, list_ids=False, rubric_hash=None, verdicts=()):
    task, rubric = compile_private(synthetic_payload(all_add=all_add))
    ids = [row["id"] for row in task["criteria"]]
    result = dict(synthetic=True, taskId=task["taskId"], criterionIds=ids,
                  instructionHash=task["instructionHash"], rubricHash=task["rubricHash"])
    if list_ids:
        if rubric_hash is not None or verdicts:
            raise ValueError("List IDs separately before supplying verdicts.")
        return result

    if verdicts or rubric_hash is not None:
        if rubric_hash != task["rubricHash"]:
            raise ValueError("Supply the current --rubric-hash from --list-ids.")
        marks = {}
        for pair in verdicts:
            key, _, value = pair.partition("=")
            if key in marks or key not in ids or value not in ("pass", "fail", "unclear", "error"):
                raise ValueError("Provide one ID=pass, fail, unclear or error per listed criterion.")
            marks[key] = value
    else:
        marks = dict.fromkeys(ids, "pass")
        marks["P-001/answer/2"] = "fail"
    # score_rubric requires the full set of IDs. A missing mark is never inferred.
    return dict(result, scores=score_rubric(rubric, marks))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all-add", action="store_true", help="Compare with the Add-only variant.")
    parser.add_argument("--list-ids", action="store_true", help="List ordered IDs and hashes without scoring.")
    parser.add_argument("--rubric-hash", help="Bind custom verdicts to the compiled rubric.")
    parser.add_argument("--verdict", dest="verdicts", action="append", default=[], metavar="ID=VALUE",
                        help="Supply once per ID, in any order.")
    try:
        result = preview(**vars(parser.parse_args(argv)))
    except (ValueError, RuntimeError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
