"""Offline reference checks against one installed TrialDesignBench release per process."""
from itertools import product
import json
from math import isclose
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch


_VERDICTS = ("pass", "fail", "unclear", "error")
_LEVELS = ("High", "Medium", "Low")
_WEIGHTS = (3, 2, 1)


def _matrix(schema, scoring, v2):
    """Compare the native and Studio scores with all 4**6 hand-calculated outcomes."""
    from backend.score_task import score_rubric

    rules = [("", kind, level) for kind in ("Add", "Deduct") for level in _LEVELS]
    question = _question(schema, "P-001", *rules)
    rubric = schema.RubricSet(task_id="practice", trial_id="synthetic", questions=(question,))
    ids = [c.criterion_id for _, c in question.criteria()]
    rows = [
        {vote: schema.CriterionResult(
            criterion_id=ids[i], question_id="P-001", dimension="",
            importance=_LEVELS[i % 3], scoring="Add" if i < 3 else "Deduct",
            verdict=vote, rationale="Synthetic verdict.",
        ) for vote in _VERDICTS}
        for i in range(6)
    ]
    cases = changed = below_zero = 0
    for votes in product(_VERDICTS, repeat=6):
        result = scoring.score_question([r[v] for r, v in zip(rows, votes, strict=True)])
        earned = sum(w for w, v in zip(_WEIGHTS, votes[:3]) if v == "pass")
        failed = sum(w for w, v in zip(_WEIGHTS, votes[3:]) if v == "fail")
        penalty = failed if v2 else 0
        counted = votes if v2 else votes[:3]
        assert (result.earned, result.possible) == (earned, 6), votes
        assert getattr(result, "penalty", None) == (penalty if v2 else None), votes
        assert result.score == max(0, earned - penalty) / 6, votes
        assert result.counts == {v: counted.count(v) for v in _VERDICTS}, votes
        if v2:
            # Reverse the incoming ID order. The trusted rubric defines polarity and weight.
            marks = dict(zip(reversed(ids), reversed(votes), strict=True))
            card = score_rubric(rubric, marks)
            item, = card["questions"]
            assert item["id"] == "P-001" and item["counts"] == result.counts, votes
            assert (item["earned"], item["possible"], item["penalty"]) == (earned, 6, penalty), votes
            assert item["score"] == card["mean"] == result.score, votes
            assert card["dimensions"] == {"extraction": result.score}, votes
            assert isclose(card["rubricPenalty"], min(earned, penalty) / 6), votes
            assert card["version"] == card["schemaVersion"] == "2", votes
        cases += 1
        changed += result.score != earned / 6
        below_zero += penalty > earned
    assert cases == 4096
    if v2:
        assert (changed, below_zero) == (1369, 1521)
        assert card["weights"] == dict(zip(_LEVELS, _WEIGHTS, strict=True))
        assert card["packageVersion"] == "1.8.0"
        assert card["revision"] == "1e44f0a024c29d842b143dec7ae5442df983d52f"
    else:
        with TestCase().assertRaises(ValueError):
            score_rubric(rubric, dict.fromkeys(ids, "pass"))

    # These two pins accept invalid negative configuration weights. A Studio adapter
    # must reject them before dispatch. Signed reward display weights are tested below.
    invalid = scoring.ScoringConfig(weights={"High": 3, "Low": -1})
    add = scoring.score_question([rows[0]["pass"], rows[2]["fail"]], invalid)
    deduct = scoring.score_question([rows[0]["pass"], rows[5]["fail"]], invalid)
    assert add.score == 1.5 and deduct.score == (4 / 3 if v2 else 1)
    return dict(cases=cases, different_from_add_only=changed, below_zero_clamped=below_zero,
                unsafe_negative_config=dict(add_score=add.score, deduct_score=deduct.score))


def _question(schema, qid, *rules):
    dimensions = {}
    for i, (dim, kind, level) in enumerate(rules, 1):
        dimensions.setdefault(dim, []).append(schema.Criterion(
            criterion_id=f"{qid}/c{i}", criterion=f"Synthetic check {i}.",
            scoring=kind, importance=level,
        ))
    question = schema.Question(
        id=qid, design_element="Others", question="Which rule applies to the synthetic visit?",
        question_type="extraction_only" if "" in dimensions else "derivation_required",
    )
    return schema.QuestionRubrics(question=question, rubrics=tuple(
        schema.Rubric(artifact="output.json", dimension=dim, criteria=tuple(criteria))
        for dim, criteria in dimensions.items()
    ))


def _adapter_edges(schema, scoring, v2):
    """Ensure client verdicts cannot grant themselves a weight, polarity or schema."""
    from backend.score_task import score_rubric, score_task

    expect = TestCase()
    row = dict(id="c1", question="P-001", importance="High", dimension="", verdict="pass")
    payload = {"criteria": [row]}
    other = "1" if v2 else "2"
    # Package and flag must agree. Reusing this process also checks that a
    # prior successful score does not cache the opt-in across calls.
    with patch.dict(os.environ):
        if v2:
            os.environ["STUDIO_SCORING_V2"] = "0"
        else:
            os.environ["STUDIO_SCORING_V2"] = "1"
        with expect.assertRaises(ValueError):
            score_task(payload)
        with expect.assertRaises(ValueError):
            score_task(payload, config=scoring.ScoringConfig(version=other))
    with expect.assertRaises(ValueError):
        score_task(payload, config=scoring.ScoringConfig(version=other))
    with expect.assertRaises(ValueError):
        score_task({"criteria": [dict(row, scoring="Deduct")]})
    if not v2:
        assert score_task(payload) == dict(version="1", mean=1, dimensions={"extraction": 1},
                                           questions=[dict(id="P-001", score=1, earned=3, possible=3)])
        return dict(cases=0, mixedRejected=True, clientPolarityRejected=True, wrongEnvironmentRejected=True)

    # Identical check IDs and verdicts can belong to different scoring contracts.
    # The very first check may be a deduction, even if a previous call used Add.
    marks = {"P-001/c1": "fail", "P-001/c2": "pass"}
    for kind, possible, penalty, score in (("Add", 4, 0, .25), ("Deduct", 1, 3, 0)):
        q = _question(schema, "P-001", ("", kind, "High"), ("", "Add", "Low"))
        spec = schema.RubricSet(task_id="practice", trial_id="synthetic", questions=(q,))
        item, = score_rubric(spec, marks)["questions"]
        assert (item["earned"], item["possible"], item["penalty"], item["score"]) == (1, possible, penalty, score)

    # A penalty in one question must not eat another question's points. Within
    # a question, dimension scores floor separately from the overall net.
    first = _question(schema, "P-001", ("Inputs used", "Add", "High"),
                      ("Method", "Add", "Low"), ("Method", "Deduct", "High"),
                      ("Calculated value", "Add", "Medium"), ("Calculated value", "Deduct", "High"))
    second = _question(schema, "P-002", ("Inputs used", "Add", "Low"), ("Method", "Add", "High"),
                       ("Calculated value", "Add", "Low"))
    third = _question(schema, "P-003", ("", "Add", "Low"))
    rubric = schema.RubricSet(task_id="practice", trial_id="synthetic", questions=(first, second, third))
    ids = [c.criterion_id for q in rubric.questions for _, c in q.criteria()]
    votes = ("pass", "pass", "fail", "fail", "fail", "unclear", "pass", "pass", "pass")
    verdicts = dict(zip(ids, votes, strict=True))
    weights = dict(High=5, Medium=1, Low=2)
    card = score_rubric(rubric, verdicts, config=scoring.ScoringConfig(weights=weights))
    assert card["weights"] == weights
    assert [(q["id"], q["earned"], q["possible"], q["penalty"], q["score"]) for q in card["questions"]] == [
        ("P-001", 7, 8, 10, 0), ("P-002", 7, 9, 0, 7 / 9), ("P-003", 2, 2, 0, 1)]
    assert isclose(card["mean"], 16 / 27) and isclose(card["rubricPenalty"], 7 / 24)
    assert card["dimensions"] == {"Inputs used": 5 / 7, "Method": 5 / 7,
                                  "Calculated value": 2 / 3, "extraction": 1}
    assert verdicts == dict(zip(ids, votes, strict=True))

    for invalid in (-1, 0, float("inf"), float("nan"), True):
        with expect.assertRaises(ValueError):
            score_rubric(rubric, verdicts, config=scoring.ScoringConfig(weights=dict(weights, High=invalid)))
    with expect.assertRaises(ValueError):
        score_rubric(rubric, verdicts, config=scoring.ScoringConfig(version="1"))
    missing = verdicts.copy()
    del missing[ids[2]]  # A missing Deduct verdict is not a pass.
    for invalid in (missing, dict(verdicts, unknown="pass"), dict(missing, unknown="pass"),
                    {**verdicts, ids[2]: "unknown"}, {**verdicts, ids[2]: {"verdict": "pass", "scoring": "Add"}}):
        with expect.assertRaises(ValueError):
            score_rubric(rubric, invalid)
    for change in ("duplicate", "schema", "nested_schema", "no_add"):
        raw = rubric.model_dump()
        criterion = raw["questions"][2]["rubrics"][0]["criteria"][0]
        if change == "duplicate":
            criterion["criterion_id"] = ids[0]
        elif change == "schema":
            raw["schema_version"] = "1"
        elif change == "nested_schema":
            criterion["schema_version"] = "1"
        else:
            criterion["scoring"] = "Deduct"
        malformed = schema.RubricSet.model_validate(raw)
        with expect.assertRaises(ValueError):
            score_rubric(malformed, {k: v for k, v in verdicts.items() if change != "duplicate" or k != ids[-1]})
    return dict(cases=4096, clientPolarityRejected=True, polarityFromRubric=True, wrongEnvironmentRejected=True,
                invalidWeightsRejected=True,
                invalidVerdictsRejected=True, schemaMismatchRejected=True, noAddRejected=True,
                customWeights=weights, mean=card["mean"], rubricPenalty=card["rubricPenalty"],
                dimensions=card["dimensions"])


def _entry(q):
    entry = q.question.skeleton()
    if "dimensions" in entry["output"]:
        entry["output"]["dimensions"].update(inputs_used="1 and 2", method="Sum", calculated_value="3")
    else:
        entry["output"]["extracted_value"] = "3"
    return entry


def _grade_pair(schema, grade, judge, questions):
    """Use the actual submission and reward APIs. The R runner is a stub."""
    rubrics = schema.RubricSet(task_id="practice", trial_id="synthetic", questions=questions)
    with TemporaryDirectory(prefix="tdb-arithmetic-") as folder:
        root = Path(folder)
        payload = {"output": [_entry(q) for q in questions]}
        (root / "output.json").write_text(json.dumps(payload), encoding="utf-8")
        (root / "output.R").write_text("# Offline fixture", encoding="utf-8")
        trajectory = root / "trajectory.json"
        trajectory.write_text('{"steps":[]}', encoding="utf-8")
        return grade.grade_submission(
            root, rubrics, judge, trajectory_path=trajectory,
            run_rscript=lambda *_: grade.RscriptResult(0, "", ""),
        )


def _pair_checks(schema, grade, fake_judge, first, v2):
    other = _question(schema, "P-002", ("Method", "Add", "High"))
    outcomes = {}
    for vote in _VERDICTS:
        judge = fake_judge({"P-001/c2": vote}, default="pass")
        run = _grade_pair(schema, grade, judge, (first, other))
        task = run.grade
        a, b = task.questions
        penalized = v2 and vote == "fail"
        error = v2 and vote == "error"
        assert a.status == ("error" if error else "scored") and b.status == "scored"
        assert a.score == (0 if penalized else 1) and b.score == 1
        assert task.rubric_score == (.5 if penalized else 1)
        assert task.by_dimension == {"Method": .75 if penalized else 1}
        assert task.status == ("error" if error else "ok")
        assert task.score == (0 if error else task.rubric_score)
        detail = grade.reward_details(run)["P-001"]["criteria"]
        assert detail[0]["weight"] == 1 and detail[0]["value"] == 1
        if v2:
            assert len(detail) == len(a.criteria) == 2
            assert detail[1]["weight"] == -3 and detail[1]["value"] == int(penalized)
            assert a.penalty_weight == (3 if penalized else 0)
            assert task.rubric_penalty == (.5 if penalized else 0)
            assert task.rubric_score + task.rubric_penalty == 1
        else:
            assert len(detail) == len(a.criteria) == 1
            assert [c.criterion_id for c in a.excluded_criteria] == ["P-001/c2"]
        outcomes[vote] = dict(status=a.status, question=a.score, task_mean=task.rubric_score,
                              reward=task.score, pooled_method=task.by_dimension["Method"],
                              raw_penalty=getattr(a, "penalty_weight", None),
                              mean_loss=getattr(task, "rubric_penalty", None))
    return outcomes


def _schema_checks(schema, task, v2):
    from pydantic import ValidationError

    assert task.schema_version == task.scoring_version == schema.SCHEMA_VERSION
    for record, field in ((task, "rubric_penalty"), (task.questions[0], "penalty_weight")):
        raw = record.model_dump()
        if v2:
            raw.pop(field)
        else:
            raw[field] = 0
        try:
            type(record).model_validate(raw)
        except ValidationError as exc:
            assert [(e["loc"], e["type"]) for e in exc.errors()] == [
                ((field,), "missing" if v2 else "extra_forbidden")
            ]
        else:
            raise AssertionError(f"Accepted an incompatible {field} field layout")


def run(major: int) -> dict:
    """Run in a fresh interpreter for each pin. No Studio state or providers are used."""
    if not __debug__ or major not in (1, 2):
        raise ValueError("Use scoring version 1 or 2 and enable assertions.")
    from trialdesignbench import grade, schema, scoring
    from trialdesignbench.judge import FakeJudge

    v2 = major == 2
    assert scoring.SCORING_VERSION == schema.SCHEMA_VERSION == str(major)
    assert ("excluded_criteria" in schema.QuestionGrade.model_fields) == (not v2)

    assert scoring.majority_verdict(["fail", "pass"]) == "unclear"
    assert scoring.majority_verdict(["pass", "pass", "error"]) == "error"
    config = scoring.ScoringConfig()
    first = _question(schema, "P-001", ("Method", "Add", "Low"), ("Method", "Deduct", "High"))
    only = _question(schema, "P-003", ("", "Deduct", "High"))
    judge = FakeJudge()
    absent, _ = grade.grade_question(first, None, None, judge, config)
    skipped, _ = grade.grade_question(only, only.question.skeleton(), None, judge, config)
    assert not judge.calls
    unanswered = [r.verdict for r in absent.criteria]
    assert unanswered == (["fail", "pass"] if v2 else ["fail"])
    assert absent.status == "scored" and absent.score == 0 and getattr(absent, "penalty_weight", 0) == 0
    assert skipped.score is None and skipped.status == "unscorable"
    assert scoring.task_rubric_score([skipped]) is None and scoring.dimension_means([skipped]) == {}
    assert scoring.task_rubric_score([skipped, absent]) == 0

    # With the same credit, judge errors block reward while unclear answers do not.
    extraction = _question(schema, "P-005", ("", "Add", "High"))
    for vote in ("unclear", "error"):
        judge = FakeJudge({"P-005/c1": vote}, default="pass")
        task = _grade_pair(schema, grade, judge, (first, extraction)).grade
        assert task.by_dimension == {"Method": 1, "extraction": 0}
        assert task.rubric_score == .5 and task.score == (0 if vote == "error" else .5)
        assert task.status == ("error" if vote == "error" else "ok")
        _schema_checks(schema, task, v2)

    # A penalty in Method cannot reduce Inputs used in the dimension summary.
    # A dimension with only a penalty has no denominator and is omitted.
    multi = _question(schema, "P-004", ("Inputs used", "Add", "High"), ("Method", "Add", "Low"),
                      ("Method", "Deduct", "High"), ("Calculated value", "Deduct", "Low"))
    judge = FakeJudge({"P-004/c3": "fail", "P-004/c4": "fail"}, default="pass")
    combined, _ = grade.grade_question(multi, _entry(multi), None, judge, config)
    dimensions = scoring.dimension_means([combined])
    assert combined.score == (0 if v2 else 1)
    assert dimensions == {"Inputs used": 1, "Method": 0 if v2 else 1}
    return dict(version=major, matrix=_matrix(schema, scoring, v2), adapter=_adapter_edges(schema, scoring, v2),
                unanswered=unanswered,
                deduct_only=skipped.status, dimensions=dimensions,
                deduct_verdicts=_pair_checks(schema, grade, FakeJudge, first, v2))
