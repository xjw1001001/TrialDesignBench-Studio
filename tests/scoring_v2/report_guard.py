"""Studio's guarded report entry. Keep native reporting.py as an independent control."""
from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from trialdesignbench.grade import RscriptResult, grade_submission
from trialdesignbench.judge import FakeJudge
from trialdesignbench.schema import RubricSet
from trialdesignbench.scoring import ScoringConfig

from backend.report_validation import ReportRejected, Trial, checked_report, issue_grade, save_manifest
if __package__:
    from . import reporting as fixture
else:
    import reporting as fixture


def _hash(raw):
    return sha256(raw).hexdigest()


def _issue(root, task, weights, status):
    submission = root / "fictional-answer"
    question = fixture._question()
    fixture._submission(submission, question)
    rubric = RubricSet(task_id=task, trial_id="fictional", questions=(question,))
    (submission / "output.R").write_text("# Never executed", encoding="utf-8")
    log = submission / "trajectory.json"
    fixture._write(log, {"steps": []})

    def produce(private, engine, rubric_hash):
        verdicts = fixture._VERDICTS if status != "zero" else dict.fromkeys(fixture._VERDICTS, "fail")
        judge = FakeJudge(default="error") if status == "error" else FakeJudge(verdicts)
        return grade_submission(
            submission, private, judge, trajectory_path=log, scoring=engine,
            run_rscript=lambda *args: RscriptResult(1 if status == "zeroed" else 0, "", ""),
            rubrics_sha256=rubric_hash,
        ).grade

    config = ScoringConfig(weights=weights) if weights else None
    return issue_grade(f"Public task {task}".encode(), rubric.model_dump_json().encode(), produce, config=config)


class Batch:
    """Producer-side records are independent of the directory being reported."""

    def __init__(self, root, layout, weights=None, status="ok"):
        self.folder = root
        self.source = root / "grades"
        self.layout = layout
        self.trials = []
        self.config = None
        self.grades = []
        self.probes = []
        harbor = layout == "harbor"
        for i in range(2):
            task = "visit" if harbor else f"visit-{i}"
            name = f"attempt-{i}" if harbor else task
            path = self.source / name
            result = None
            if harbor:
                result = self.result(name, task)
                path /= "verifier"
            raw, receipt = _issue(root, task, weights if i else None, status if i else "ok")
            path.mkdir(parents=True, exist_ok=True)
            self.grades.append(path / "grade.json")
            self.grades[-1].write_bytes(raw)
            self.trials.append(Trial(name=name, task=task, resultHash=result, receipt=receipt))
        if harbor:
            tasks = [{"path": task} for task in ("visit", "network-canary")]
            fixture._write(self.source / "config.json", {"tasks": tasks, "n_samples": 2, "agents": [{}]})
            self.config = (self.source / "config.json").read_bytes()
            for name in ("probe-1", "probe-2"):
                result = self.result(name, "network-canary")
                probe = self.source / name / "verifier" / "canary.json"
                fixture._write(probe, {"probe": {"setup": {"blocked": {"fictional": 7}}}, "reasons": []})
                self.probes.append(probe)
                self.trials.append(Trial(name=name, task="network-canary", resultHash=result,
                                         canaryHash=_hash(probe.read_bytes())))
        self.seal()

    def result(self, name, task):
        path = self.source / name / "result.json"
        fixture._write(path, {"task_name": "trialdesignbench/" + task, "trial_name": name})
        return _hash(path.read_bytes())

    def seal(self):
        self.manifest = self.folder / f"private-{len(list(self.folder.glob('private-*')))}.json"
        self.anchor = save_manifest(self.manifest, self.layout, self.trials, config=self.config)

    def report(self):
        return checked_report(self.source, self.manifest, self.anchor)

    def rejected(self, field):
        with patch("trialdesignbench.report.build_report", side_effect=AssertionError("premature aggregation")):
            try:
                self.report()
            except ReportRejected as exc:
                assert field in {i["field"] for i in exc.issues}, exc.issues
                return exc.issues
        raise AssertionError(f"unexpectedly accepted {field}")


def _mutations(batch):
    target = batch.grades[1]
    original = target.read_bytes()
    cases = [("scoring_version", "1"), ("package_version", "1.7.3"),
         ("rubrics_sha256", "a" * 64), ("task_id", "other"),
         ("trial_id", "other"), ("schema_version", "1"), ("questions.0.schema_version", "1"),
         ("questions.0.criteria.0.schema_version", "1"), ("judge.schema_version", None),
         ("submission.schema_version", 2), ("checks.0.schema_version", True)]
    for path, value in cases:
        data = json.loads(original)
        *keys, key = path.split(".")
        obj = data
        for part in keys:
            obj = obj[int(part)] if part.isdigit() else obj[part]
        for remove in (False, True):
            if remove:
                del obj[key]
            else:
                obj[key] = value
            fixture._write(target, data)
            batch.rejected(path.replace(".0.", "[0]."))
    invalid = [None, 2, True, "unknown", 0, "v2", 2.0, {}]
    for value in invalid:
        fixture._write(target, dict(json.loads(original), scoring_version=value))
        batch.rejected("scoring_version")
    target.write_bytes(original + b"\n")
    batch.rejected("grade.json")
    target.unlink()
    batch.rejected("grade.json")
    target.write_bytes(original)
    return len(cases) * 2 + len(invalid) + 2


def run() -> dict:
    stats = {"rejectedGrades": 0}
    with TemporaryDirectory(prefix="studio-report-guard-") as temp:
        root = Path(temp)
        for layout in ("standalone", "harbor"):
            batch = Batch(root / layout, layout)
            control = batch.report()
            assert control["trials"] == 2 and len(control["agents"]) == 1
            assert control["tasks"] == (1 if layout == "harbor" else 2)
            assert control["agents"][0]["mean"] == 2 / 3
            stats[layout + "Mean"] = control["agents"][0]["mean"]
            stats["rejectedGrades"] += _mutations(batch)
            for level, weight in (("High", 1), ("Medium", 7)):
                weights = dict(High=3, Medium=2, Low=1)
                weights[level] = weight
                changed = Batch(root / (layout + level), layout, weights=weights)
                if level == "Medium":
                    first, second = (json.loads(p.read_bytes()) for p in changed.grades)
                    assert first["questions"] == second["questions"]
                changed.rejected("receipt.weights")
            if layout == "harbor":
                probe = batch.probes[0]
                probe.unlink()
                batch.rejected("canary.json")
                fixture._write(probe, {"reasons": ["fixture failure"]})
                batch.rejected("canary.json")
                # A complete-looking job can omit the probe from both its
                # configuration and its signed roster. Never aggregate it.
                for path in batch.probes:
                    attempt = path.parent.parent
                    attempt.rename(batch.folder / attempt.name)
                batch.trials = [row for row in batch.trials if row.task != "network-canary"]
                config = json.loads(batch.config)
                config["tasks"] = [{"path": "visit"}]
                batch.config = json.dumps(config).encode()
                (batch.source / "config.json").write_bytes(batch.config)
                batch.seal()
                batch.rejected("canary.json")
        for state in ("zero", "zeroed", "error"):
            actual = Batch(root / state, "harbor", status=state).report()
            assert actual["agents"][0]["mean"] == 1 / 3 and actual["trials"] == 2
            assert actual["agents"][0]["errored"] == int(state == "error")
    return dict(stats, mixedWeightsBlocked=True, missingVersionBlocked=True, schemaMismatchBlocked=True,
                changedGradeBlocked=True, canaryChecked=True, missingCanaryRosterBlocked=True,
                zeroRewardsRetained=True)
