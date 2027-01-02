"""Read-only comparison with a single signed ZIP via TDB's own schema and metrics."""

import io
import json
import re
import tempfile
from pathlib import Path
from zipfile import ZipFile

from fastapi import HTTPException

from ..scoring_policy import V2_VERSION
from .export import archive
from .model import check


def _check_schema(*sections):
    # Native models default a missing schema_version to the installed version.
    # A saved report must carry its own explicit markers, including the counts.
    check(
        all("schema_version" in s.model_fields_set and s.schema_version == "2" for s in sections),
        "Expected an explicit v2 schema throughout the calibration report.",
    )


def read_report(record, payload):
    signed = archive(record)
    try:
        from trialdesignbench.calibration import load_set, metrics
        from trialdesignbench.provenance import digest_tree
        from trialdesignbench.schema import CalibrationReport
    except ImportError as exc:
        raise HTTPException(
            503, "Report preview needs the pinned TDB 1.8.0 calibration package."
        ) from exc

    # Strict JSON accepts the native array and timestamp representations without
    # silently turning strings or booleans into counts.
    report = CalibrationReport.model_validate_json(json.dumps(payload, allow_nan=False), strict=True)
    _check_schema(report, report.calibration_set)
    check(
        report.package_version == V2_VERSION
        and report.scoring_version == "2"
        and report.repeats > 0
        and report.judges,
        "Expected a TDB 1.8.0 scoring v2 calibration report with judgments.",
    )
    with tempfile.TemporaryDirectory() as folder:
        # Server-generated names and contents only. No uploaded paths or scripts run.
        root = Path(folder)
        with ZipFile(io.BytesIO(signed)) as z:
            z.extractall(root)
        check(
            digest_tree(root) == report.calibration_set.digest,
            "Report digest differs. Run calibrate on this edition alone.",
        )
        answers = load_set(root)
    expected = {
        (a.id, c.criterion_id): (c.scoring, c.criterion, a.labels.labels[c.criterion_id])
        for a in answers
        for _, c in a.question.criteria()
    }
    split = record["data"]["item"]["split"]
    info = report.calibration_set
    check(
        report.split in (None, split)
        and info.questions == 1
        and info.answers == info.reviewed_answers == len(answers)
        and info.labels == len(expected),
        "Report scope differs from this signed edition.",
    )
    for run in report.judges:
        _check_schema(
            run, run.judge, run.overall, *run.by_split.values(),
            *run.by_scoring.values(), *run.judgments,
        )
        check(
            run.judge.name.strip()
            and run.judge.votes > 0
            and re.fullmatch(r"[0-9a-f]{64}", run.judge.prompt_sha256),
            "Invalid calibration judge metadata.",
        )
        check(
            len(run.judgments) == len(expected)
            and {(j.answer_id, j.criterion_id) for j in run.judgments} == expected.keys(),
            "Duplicate, unexpected or missing judgments.",
        )
        for j in run.judgments:
            kind, text, label = expected[j.answer_id, j.criterion_id]
            check(
                j.scoring == kind
                and j.criterion == text
                and j.split == split
                and j.expected == label.expected
                and j.expected_rationale == label.rationale
                and len(j.verdicts) == len(j.rationales) == report.repeats,
                "Judgment differs from the signed labels or repeat settings.",
            )
        check(
            run.overall == metrics(run.judgments)
            and run.by_split == {split: run.overall}
            and run.by_scoring
            == {
                k: metrics(j for j in run.judgments if j.scoring == k)
                for k in {j.scoring for j in run.judgments}
            },
            "Counts do not match upstream judgments.",
        )
    return report.model_dump(mode="json")
