"""Preview TDB rubric arithmetic on human marks. No judge, R or reward gates."""
from __future__ import annotations

import re

from .scoring_policy import resolve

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
    config, policy = resolve(config)
    card = _score(rows, {}, config, policy)
    return {**({"conclusion": diagnostic} if diagnostic else {}), **card}


def verify_new_v1(card, config):
    """Verify a proposed new card before append. Never apply to stored history."""
    rows = []
    for link in card["links"]:
        for c in link["criteria"]:
            # V1 builds have implicit Add criteria. An explicit all-Add v2
            # judgment still belongs to v2, even after a process rollback.
            if "scoring" in c or c["question"] != link["question"]:
                raise ValueError("Invalid Add mapping.")
            rows.append(dict(id=c["id"], question=c["question"], dimension=c["dimension"],
                             importance=c["importance"], verdict=card["verdicts"][c["id"]]))
    if score_task({"criteria": rows}, config=config) != card["scores"]:
        raise ValueError("Proposed scores differ from the scoring contract.")


def score_rubric(rubric, verdicts: dict[str, str], *, config=None) -> dict:
    """Internal v2 arithmetic for a server-owned RubricSet. Never accept rubric data from /api/score."""
    config, policy = resolve(config)
    if policy["scoringVersion"] != "2":
        raise ValueError("Scoring a mixed rubric requires the isolated v2 engine.")
    from trialdesignbench.schema import RubricSet

    if not isinstance(rubric, RubricSet) or not isinstance(verdicts, dict):
        raise ValueError("A private RubricSet and verdicts keyed by criterion ID are required.")
    rows, kinds, questions = [], {}, set()
    for group in rubric.questions:
        q = group.question
        if q.id in questions or not group.rubrics:
            raise ValueError("Each question needs a unique ID and a nonempty rubric.")
        questions.add(q.id)
        if any(r.schema_version != "2" for r in (rubric, group, q, *group.rubrics)):
            raise ValueError("A v2 rubric cannot mix schema versions.")
        has_credit = False
        for block in group.rubrics:
            if not block.criteria or (block.dimension == "") != (q.question_type == "extraction_only"):
                raise ValueError("Check rubric dimensions and question type.")
            if block.dimension == "extraction":
                raise ValueError("Use an empty dimension for an extraction rubric.")
            for criterion in block.criteria:
                key = criterion.criterion_id
                if criterion.schema_version != "2" or criterion.scoring not in ("Add", "Deduct"):
                    raise ValueError("Each criterion requires schema v2 and an explicit scoring kind.")
                if key in kinds or key not in verdicts:
                    raise ValueError("Supply exactly one verdict for each distinct criterion ID.")
                kinds[key] = criterion.scoring
                has_credit |= criterion.scoring == "Add"
                rows.append(dict(id=key, question=q.id, importance=criterion.importance,
                                 dimension=block.dimension, verdict=verdicts[key]))
        if not has_credit:
            raise ValueError("Every scored question requires at least one Add criterion.")
    if kinds.keys() != verdicts.keys():
        raise ValueError("Unknown verdict ID for the supplied rubric.")
    return _score(_validate({"criteria": rows}), kinds, config, policy)


def _score(rows, kinds, config, policy):
    from trialdesignbench.scoring import dimension_means, score_question, task_rubric_score
    from trialdesignbench.schema import CriterionResult, QuestionGrade

    v2 = policy["scoringVersion"] == "2"

    groups: dict[str, list[CriterionResult]] = {}
    for row in rows:
        qid = row["question"]
        groups.setdefault(qid, []).append(CriterionResult(
            criterion_id=row["id"], question_id=qid, importance=row["importance"],
            dimension="" if row["dimension"] == "extraction" else row["dimension"],
            scoring=kinds[row["id"]] if kinds else "Add", verdict=row["verdict"], rationale="Manual calibration",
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
            **({"penalty_weight": native.penalty} if v2 else {}),
        ))
    result = {
        "version": policy["scoringVersion"],
        "mean": task_rubric_score(grades),
        "questions": [
            {"id": q.question_id, "score": q.score, "earned": q.earned_weight,
             "possible": q.possible_weight,
             **({"penalty": q.penalty_weight, "counts": q.counts} if v2 else {})} for q in grades
        ],
        "dimensions": dimension_means(grades, config),
    }
    if v2:
        from trialdesignbench.scoring import task_rubric_penalty
        result.update(schemaVersion=policy["schemaVersion"], packageVersion=policy["packageVersion"],
                      revision=policy["revision"], weights=policy["weights"],
                      rubricPenalty=task_rubric_penalty(grades))
    return result
