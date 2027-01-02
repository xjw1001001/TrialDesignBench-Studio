"""Offline, synthetic report, calibration and regrade probes for the pinned packages."""
from __future__ import annotations

from hashlib import sha256
import json
from math import isclose
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from trialdesignbench.grade import RscriptResult, grade_submission
from trialdesignbench.judge import FakeJudge
from trialdesignbench.report import ReportError, build_report
from trialdesignbench.schema import Criterion, Question, QuestionRubrics, Rubric, RubricSet
from trialdesignbench.scoring import SCORING_VERSION, ScoringConfig


_TASK = "fictional-visit"
_VERDICTS = {"P-001/answer/1": "pass", "P-001/answer/2": "fail"}


def _write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def _question():
    q = Question(id="P-001", design_element="Others", question_type="extraction_only",
                 question="Which visit is the final one on the fictional schedule?")
    add = Criterion(criterion_id="P-001/answer/1", criterion="Identifies day 30.",
                    importance="High", scoring="Add")
    deduct = Criterion(criterion_id="P-001/answer/2", criterion="Invents a mandatory blood draw.",
                       importance="Low", scoring="Deduct")
    rubric = Rubric(artifact="output.json", dimension="", criteria=(add, deduct))
    return QuestionRubrics(question=q, rubrics=(rubric,))


def _submission(folder, question):
    entry = question.question.skeleton()
    entry["output"]["extracted_value"] = "Day 30, with a mandatory blood draw."
    _write(folder / "output.json", {"output": [entry]})


def _grade(root, config=None):
    submission = root / "submission"
    question = _question()
    _submission(submission, question)
    (submission / "output.R").write_text("# Synthetic fixture. No R execution.", encoding="utf-8")
    log = submission / "trajectory.json"
    _write(log, {"schema_version": "ATIF-v1.7", "steps": [{"step_id": 1, "source": "user",
                                                         "message": "Read the schedule."}]})
    rubrics = RubricSet(task_id=_TASK, trial_id="fictional", questions=(question,))
    result = grade_submission(
        submission, rubrics, FakeJudge(_VERDICTS), scoring=config, trajectory_path=log,
        run_rscript=lambda *args: RscriptResult(0, "", ""),
        rubrics_sha256=sha256(rubrics.model_dump_json().encode()).hexdigest(),
    )
    assert result.grade.status == "ok" and result.grade.judge.name == "fake"
    return result.grade.model_dump(mode="json")


def write_v1_grade(path: Path) -> None:
    """Run under 1.7.3 before the v2 reader. Never overwrite an existing grade."""
    assert SCORING_VERSION == "1"
    with TemporaryDirectory() as folder:
        grade = _grade(Path(folder))
    assert grade["score"] == 1 and len(grade["questions"][0]["excluded_criteria"]) == 1
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as stream:
        json.dump(grade, stream)


def _refused(job, reason):
    try:
        build_report([job])
    except ReportError as exc:
        assert reason in str(exc), str(exc)
    else:
        raise AssertionError(f"report accepted invalid input: {reason}")


def _canary(job):
    from trialdesignbench.canary import CANARY_TASK_ID
    from trialdesignbench.cli.main import app
    from trialdesignbench.run import RunError, regrade_command
    from typer.testing import CliRunner

    tasks = job.parent / "rebuilt"
    (tasks / _TASK).mkdir(parents=True)
    recorded = job.parent / "old-location" / CANARY_TASK_ID
    _write(job / "config.json", {"tasks": [{"path": str(tasks / _TASK)}, {"path": str(recorded)}]})
    _write(job / "probe" / "result.json", {"task_name": CANARY_TASK_ID})
    status = job / "probe" / "verifier" / "canary.json"
    _refused(job, "network canary failed")
    _write(status, {"reasons": ["simulated isolation failure"]})
    _refused(job, "simulated isolation failure")
    _write(status, {"reasons": []})
    report = build_report([job])
    assert report.task_ids == (_TASK,) and len(report.trials) == 2

    try:
        regrade_command(job, tasks)
    except RunError as exc:
        assert "network canary trial" in str(exc)
    else:
        raise AssertionError("missing canary silently skipped")
    moved = job.parent / (job.name + ".tasks") / CANARY_TASK_ID
    moved.mkdir(parents=True)
    assert regrade_command(job, tasks)[4:] == ["-p", str(tasks), "-p", str(moved)]
    args = ["regrade", str(job), "--tasks", str(tasks), "--job-name", "separate", "--dry-run"]
    with patch("subprocess.run", side_effect=AssertionError("dry run launched a process")):
        cli = CliRunner().invoke(app, args, env={"COLUMNS": "4000", "NO_COLOR": "1"})
    assert cli.exit_code == 0 and cli.output.split().count("-p") == 2, cli.output
    recorded.mkdir(parents=True)
    assert regrade_command(job, tasks)[-1] == str(recorded)
    (tasks / CANARY_TASK_ID).mkdir()
    assert regrade_command(job, tasks)[4:] == ["-p", str(tasks)]
    return {"failed_or_missing_report": "rejected", "excluded_from_mean": True,
            "missing_task": "rejected", "dry_run_paths": 2, "recorded_and_deduplicated": True}


def _calibration(folder):
    from trialdesignbench.calibration import calibrate_judges

    question = _question()
    case = folder / "visit" / "extra-procedure"
    _write(case.parent / "question.json", dict(question.model_dump(mode="json"),
                                              source="The last visit is on day 30. No blood draw is needed."))
    _submission(case, question)
    _write(case / "labels.json", {"description": "Fictional extra procedure", "split": "holdout",
                                  "labels": {k: {"expected": v, "rationale": "Synthetic label"}
                                             for k, v in _VERDICTS.items()}})
    judges = [lambda: FakeJudge(_VERDICTS), lambda: FakeJudge(default="pass")]
    result = calibrate_judges(folder, judges, split="holdout", repeats=2, concurrency=1).report
    matched, missed = result.judges
    assert result.scoring_version == "2" and result.calibration_set.reviewed_answers == 0
    assert matched.overall.verdicts == matched.overall.agree == 4
    assert missed.by_scoring["Add"].agree == 2 and missed.by_scoring["Deduct"].false_accept == 2
    return {"fake_judges": 2, "repeats": 2, "matched": 4, "deduct_false_accepts": 2}


def run(major: int, legacy_grade: Path) -> dict:
    """Characterize upstream behavior. A mixed-weight mean is a migration blocker."""
    assert major == 2 and SCORING_VERSION == "2"
    old_bytes = legacy_grade.read_bytes()
    old = json.loads(old_bytes)
    assert old["scoring_version"] == "1" and old["package_version"] == "1.7.3"
    with TemporaryDirectory() as folder:
        root = Path(folder).resolve()
        job = root / "job"
        default = _grade(root)
        assert default["package_version"] == "1.8.0" and isclose(default["score"], 2 / 3)
        for name in ("first", "second"):
            _write(job / name / "result.json", {"task_name": _TASK, "trial_name": name})
            _write(job / name / "verifier" / "grade.json", default)
        control = build_report([job])
        assert control.scoring_version == "2" and len(control.trials) == 2
        assert isclose(control.agents[0].mean_score, 2 / 3)
        standalone = root / "legacy-only"
        _write(standalone / _TASK / "grade.json", old)
        _refused(standalone, "scoring version 1")
        second = job / "second" / "verifier" / "grade.json"
        for foreign in (old, dict(default, scoring_version="1")):
            _write(second, foreign)
            _refused(job, "scoring version 1")
        # A missing version is an errored attempt, and the aggregate still includes its zero.
        _write(second, {k: v for k, v in default.items() if k != "scoring_version"})
        unknown = build_report([job])
        assert unknown.trials[1].status == "error" and unknown.trials[1].score == 0
        assert isclose(unknown.agents[0].mean_score, 1 / 3)
        # A version field alone does not constrain the payload to the claimed schema.
        _write(second, dict(default, schema_version="1"))
        assert build_report([job]).trials[1].status == "graded"
        # Record the real upstream gap. The same version and rubric hash do not imply equal weights.
        custom = _grade(root, ScoringConfig(weights={"High": 1, "Medium": 2, "Low": 1}))
        assert custom["score"] == 0 and custom["rubrics_sha256"] == default["rubrics_sha256"]
        _write(second, custom)
        mean = build_report([job]).agents[0].mean_score
        assert isclose(mean, 1 / 3)
        _write(second, default)
        canary = _canary(job)
        calibration = _calibration(root / "calibration")
        assert legacy_grade.read_bytes() == old_bytes
        return {"control_mean": control.agents[0].mean_score, "legacy_only": "rejected",
                "mixed_versions": "rejected", "missing_version": "error_counted_as_zero",
                "schema_marker_only_mismatch": "accepted",
                "version_only_mismatch": "rejected", "mixed_weights": "accepted",
                "mixed_weights_mean": mean, "canary": canary, "calibration": calibration}
