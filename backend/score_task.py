"""Preview TDB rubric arithmetic on human marks. No judge, R or reward gates."""
from __future__ import annotations

import re

_FIELDS = {"id", "question", "importance", "dimension", "verdict"}
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]*(?:/[A-Za-z0-9][A-Za-z0-9._:-]*)*")
_DIMENSIONS = {"", "extraction", "Inputs used", "Method", "Calculated value"}


def _validate(payload: dict) -> list[dict]:
    if not isinstance(payload, dict) or set(payload) != {"criteria"}:
        raise ValueError("Provide one criteria array containing manual Add verdicts.")
    rows = payload["criteria"]
    if not isinstance(rows, list) or not 1 <= len(rows) <= 500:
        raise ValueError("Choose between 1 and 500 criteria for manual scoring.")
    seen = set()
    kinds = {}
    for i, row in enumerate(rows, start=1):
        if not isinstance(row, dict) or set(row) != _FIELDS:
            raise ValueError(f"Criterion {i} needs exactly id, question, importance, dimension and verdict.")
        if not all(isinstance(v, str) for v in row.values()):
            raise ValueError(f"Criterion {i} requires text values for all five fields.")
        key, qid = row["id"], row["question"]
        if len(key) > 256 or not _ID.fullmatch(key):
            raise ValueError(f"Criterion {i} needs a valid identifier of up to 256 characters.")
        if key in seen:
            raise ValueError(f"Criterion {i} repeats an identifier. Each criterion must have a unique ID.")
        seen.add(key)
        if not re.fullmatch(r"P-[0-9]{3}", qid) or qid == "P-000":
            raise ValueError(f"Criterion {i} needs a question ID such as P-001.")
        if row["importance"] not in {"High", "Medium", "Low"}:
            raise ValueError(f"Criterion {i} importance must be High, Medium or Low.")
        if row["verdict"] not in {"pass", "fail", "unclear", "error"}:
            raise ValueError(f"Criterion {i} needs a pass, fail, unclear or error verdict.")
        if row["dimension"] not in _DIMENSIONS:
            raise ValueError(f"Criterion {i} needs Inputs used, Method, Calculated value or an empty extraction dimension.")
        extraction = row["dimension"] in {"", "extraction"}
        if kinds.setdefault(qid, extraction) != extraction:
            raise ValueError(f"{qid} mixes extraction and derivation criteria. Check the question ID.")
    return rows


def score_task(payload: dict, *, config=None) -> dict:
    """Return an equally weighted question mean and pooled dimension scores."""
    diagnostic = None
    if isinstance(payload, dict) and set(payload) == {"criteria", "keyIds"}:
        from packages.tdb_assist.screen import conclusion
        rows = _validate({"criteria": payload["criteria"]})
        if len({r["question"] for r in rows}) != 1:
            raise ValueError("Screen one draft question at a time.")
        diagnostic = conclusion(rows, payload["keyIds"])
    else:
        rows = _validate(payload)
    try:
        from trialdesignbench.scoring import (
            SCORING_VERSION, dimension_means, score_question, task_rubric_score,
        )
        from trialdesignbench.schema import CriterionResult, QuestionGrade
    except ImportError as exc:
        raise RuntimeError(
            "Manual scoring needs TrialDesignBench. Install it from requirements-dev.txt "
            "or add its src directory to PYTHONPATH, then restart Studio."
        ) from exc

    groups: dict[str, list[CriterionResult]] = {}
    for row in rows:
        qid = row["question"]
        groups.setdefault(qid, []).append(CriterionResult(
            criterion_id=row["id"], question_id=qid, importance=row["importance"],
            dimension="" if row["dimension"] == "extraction" else row["dimension"],
            scoring="Add", verdict=row["verdict"], rationale="Manual calibration",
        ))

    grades = []
    for qid, items in groups.items():
        native = score_question(items, config)
        grades.append(QuestionGrade(
            question_id=qid,
            question_type="derivation_required" if items[0].dimension else "extraction_only",
            design_element="Others", status="scored", score=native.score,
            earned_weight=native.earned, possible_weight=native.possible,
            counts=native.counts, criteria=tuple(items),
        ))
    return {
        **({"conclusion": diagnostic} if diagnostic else {}),
        "version": str(SCORING_VERSION),
        "mean": task_rubric_score(grades),
        "questions": [
            {"id": q.question_id, "score": q.score, "earned": q.earned_weight,
             "possible": q.possible_weight} for q in grades
        ],
        "dimensions": dimension_means(grades, config),
    }
