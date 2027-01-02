"""Private, offline v2 reports. Never enroll a batch from uploaded grade files.

The producer keeps the manifest digest in its trusted records, separately from
the submission. No file in a report source can establish that trust.
"""
from __future__ import annotations

from collections import Counter
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .scoring_policy import MAX_WEIGHT, resolve


_Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
_Name = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$")]
_CANARY = "network-canary"


class _Record(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, allow_inf_nan=False)


class Receipt(_Record):
    """A new grade's provenance. Each digest covers the original bytes."""
    adapter: Literal["studio.report.v2"]
    scoringVersion: str
    schemaVersion: str
    packageVersion: str
    revision: Annotated[str, Field(pattern=r"^[a-f0-9]{40}$")]
    weights: dict[str, float]
    task: _Name
    trialId: str = Field(min_length=1)
    instructionHash: _Digest
    rubricHash: _Digest
    gradeHash: _Digest


class Trial(_Record):
    name: _Name
    task: _Name
    receipt: Receipt | None = None
    resultHash: _Digest | None = None
    canaryHash: _Digest | None = None


class _Manifest(_Record):
    format: Literal["studio.report.manifest.v2"]
    layout: Literal["harbor", "standalone"]
    configHash: _Digest | None
    trials: list[Trial] = Field(min_length=1)


class ReportRejected(ValueError):
    """Safe diagnostics. Do not expose grade content or upstream parser errors."""

    def __init__(self, issues):
        self.issues = issues
        super().__init__("Report preflight failed.")


def _digest(data):
    return sha256(data).hexdigest()


def _engine(config=None):
    engine, policy = resolve(config)
    if policy["scoringVersion"] != "2":
        raise ValueError("Reports require the opt-in v2 environment.")
    return engine, policy


def issue_grade(instruction: bytes, rubric: bytes, produce, *, config=None) -> tuple[bytes, Receipt]:
    """Trusted producer only. Pass the exact policy to a local grading function.

    The callable is internal application code, never a command, uploaded function
    or a loader for an existing grade.json. Keep the receipt outside the export.
    """
    engine, policy = _engine(config)
    from trialdesignbench.schema import RubricSet, TaskGrade

    if not instruction.strip():
        raise ValueError("Missing instruction.")
    private = RubricSet.model_validate_json(rubric, strict=True)
    # The private compiler emits the full schema. Do not accept omitted fields
    # silently populated from whichever package happens to be installed.
    if (_object(rubric) != private.model_dump(mode="json") or not private.questions
            or private.schema_version != policy["schemaVersion"]):
        raise ValueError("A complete matching private rubric is required.")
    expected, questions = [], []
    for q in private.questions:
        questions.append(q.question.id)
        criteria = [c for _, c in q.criteria()]
        if (not any(c.scoring == "Add" for c in criteria)
                or any(obj.schema_version != private.schema_version for obj in (q, q.question, *q.rubrics, *criteria))):
            raise ValueError("Invalid question in the private rubric.")
        expected.extend((q.question.id, block.dimension, c.criterion_id, c.importance, c.scoring)
                        for block, c in q.criteria())
    if len(set(questions)) != len(questions) or len({c[2] for c in expected}) != len(expected):
        raise ValueError("Duplicate question or criterion in the private rubric.")
    digest = _digest(rubric)
    grade = produce(private, engine, digest)
    if (not isinstance(grade, TaskGrade) or grade.task_id != private.task_id
            or grade.trial_id != private.trial_id or grade.rubrics_sha256 != digest
            or grade.scoring_version != policy["scoringVersion"] or grade.package_version != policy["packageVersion"]
            or engine.weights != policy["weights"]):
        raise ValueError("The producer returned a grade for another task or policy.")
    actual = [(c.question_id, c.dimension, c.criterion_id, c.importance, c.scoring)
              for q in grade.questions for c in q.criteria]
    if (expected != actual
            or any(c.question_id != q.question_id for q in grade.questions for c in q.criteria)
            or questions != [q.question_id for q in grade.questions]):
        raise ValueError("The grade does not match the ordered private rubric.")
    raw = (grade.model_dump_json(indent=2) + "\n").encode()
    return raw, Receipt(adapter="studio.report.v2", **policy, task=private.task_id, trialId=private.trial_id,
                        instructionHash=_digest(instruction), rubricHash=digest, gradeHash=_digest(raw))


def save_manifest(path: Path, layout: str, trials: list[Trial], *, config: bytes | None = None) -> str:
    """Write the trusted producer's complete roster once. Store the returned digest independently."""
    batch = _Manifest(format="studio.report.manifest.v2", layout=layout, trials=trials,
                      configHash=None if config is None else _digest(config))
    raw = batch.model_dump_json().encode()
    with path.open("xb") as output:
        output.write(raw)
    return _digest(raw)


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate key")
    return result


def _number(value):
    number = float(value)
    if not isfinite(number):
        raise ValueError("nonfinite value")
    return number


def _object(raw):
    parsed = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique, parse_constant=_number, parse_float=_number)
    if not isinstance(parsed, dict):
        raise ValueError("object expected")
    return parsed


def _read(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("regular file required")
    return path.read_bytes()


def _directory(path):
    return path.is_dir() and not path.is_symlink() and not path.is_junction()


def _grade(data, raw, receipt, fail):
    """Check raw markers before Pydantic can supply schema defaults."""
    from trialdesignbench.schema import TaskGrade

    def marker(obj, prefix):
        if not isinstance(obj, dict) or obj.get("schema_version") != "2":
            fail(prefix + "schema_version", "missing or incompatible schema")

    marker(data, "")
    for key in ("judge", "submission"):
        marker(data.get(key), key + ".")
    for key in ("checks", "network_violations", "questions"):
        if not isinstance(data.get(key), list):
            fail(key, "expected array")
            continue
        for i, obj in enumerate(data[key]):
            prefix = f"{key}[{i}]."
            marker(obj, prefix)
            if key == "questions" and isinstance(obj, dict) and isinstance(obj.get("criteria"), list):
                for j, c in enumerate(obj["criteria"]):
                    marker(c, f"{prefix}criteria[{j}].")
    for field, expected in (("scoring_version", "2"), ("package_version", receipt.packageVersion),
                            ("task_id", receipt.task), ("trial_id", receipt.trialId),
                            ("rubrics_sha256", receipt.rubricHash)):
        if data.get(field) != expected:
            fail(field, "missing or different from the producer record")
    try:
        grade = TaskGrade.model_validate_json(raw, strict=True)
    except ValidationError:
        fail("grade.json", "invalid native task grade")
        return
    if not 0 <= grade.score <= 1 or (grade.status != "ok" and grade.score != 0):
        fail("score", "invalid reward for the recorded execution status")


def _canary(data):
    if not isinstance(data, dict):
        return False
    probes = data.get("probe")
    if data.get("reasons") != [] or not isinstance(probes, dict) or "setup" not in probes:
        return False
    for phase in probes.values():
        if not isinstance(phase, dict):
            return False
        blocked, allowed = phase.get("blocked"), phase.get("allowed", {})
        if (not isinstance(blocked, dict) or not blocked or not isinstance(allowed, dict)
                or any(type(x) is not int or x <= 0 for x in blocked.values())
                or any(type(x) is not int or x != 0 for x in allowed.values())):
            return False
    return True


def valid_trial_counts(config: dict, trial_tasks: list[str]) -> bool:
    """Check counts after the caller has compared task IDs with the full expected set."""
    samples, agents = config.get("n_samples", 1), config.get("agents", [{}])
    return (bool(trial_tasks) and type(samples) is int and samples > 0
            and isinstance(agents, list) and bool(agents)
            and all(n == samples * len(agents) for n in Counter(trial_tasks).values()))


def _collect(source, batch, policy, snapshot):
    from trialdesignbench.report import _task_id

    issues, identities = [], {}
    trials = batch.trials
    harbor = batch.layout == "harbor"
    names = {r.name for r in trials}
    tasks = {r.task for r in trials}

    def fail(field, reason):
        issues.append(dict(task=trial.task if trial else None, trial=trial.name if trial else None,
                           field=field, reason=reason))

    def capture(relative, expected):
        """Copy only authenticated report inputs to a private, one-use snapshot."""
        field = relative.name
        path = source / relative
        try:
            if not _directory(path.parent):
                raise ValueError
            raw = _read(path)
            data = _object(raw)
        except (ValueError, OSError, RecursionError):
            fail(field, "missing, unreadable or invalid JSON")
            return None, None
        if not expected or _digest(raw) != expected:
            fail(field, "unbound or changed file")
            return data, raw
        dest = snapshot / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw)
        return data, raw

    trial = None
    if harbor and _CANARY not in tasks:
        fail("canary.json", "Harbor requires a network canary in the trusted trial roster")
    if len({n.casefold() for n in names}) != len(trials) or not tasks - {_CANARY}:
        fail("trials", "duplicate trial or no scored task")
    if not _directory(source) or {p.name for p in source.iterdir() if p.is_dir()} != names:
        fail("trials", "directory differs from the expected trial roster")
    if issues:
        raise ReportRejected(issues)
    if harbor:
        config, _ = capture(Path("config.json"), batch.configHash)
        paths = config.get("tasks") if config else None
        if (not isinstance(paths, list)
                or any(not isinstance(t, dict) or not isinstance(t.get("path"), str) for t in paths)
                or {Path(t["path"]).name for t in paths} != tasks or len(paths) != len(tasks)):
            fail("config.json.tasks", "expected tasks or canary differ")
        if config and not valid_trial_counts(config, [record.task for record in trials]):
            fail("config.json.n_samples", "incomplete or extra trials for the declared job")
    elif batch.configHash or (source / "config.json").exists():
        fail("config.json", "unexpected Harbor metadata")
    weights = None
    for trial in trials:
        name, task = trial.name, trial.task
        if not _directory(source / name):
            fail("trials", "linked directories are unsupported")
            continue
        folder = Path(name)
        if harbor:
            if (source / name / "grade.json").exists():
                fail("grade.json", "ambiguous layout")
            result, _ = capture(folder / "result.json", trial.resultHash)
            if (not result or result.get("trial_name") != name or not isinstance(result.get("task_name"), str)
                    or _task_id(result["task_name"]) != task):
                fail("result.json", "trial or task identity mismatch")
            folder /= "verifier"
            if task == _CANARY:
                probe, _ = capture(folder / "canary.json", trial.canaryHash)
                if (trial.receipt or not result or result.get("exception_info") is not None
                        or not probe or not _canary(probe)):
                    fail("canary.json", "missing or failed network canary")
                continue
        elif (trial.name != task or trial.resultHash or (source / name / "result.json").exists()
              or (source / name / "verifier" / "grade.json").exists()):
            fail("trials", "unexpected standalone task identity or result")
        rec = trial.receipt
        if task == _CANARY or trial.canaryHash or not rec or rec.task != task:
            fail("receipt", "missing or mismatched producer record")
            continue
        for key in ("schemaVersion", "scoringVersion", "packageVersion", "revision"):
            if getattr(rec, key) != policy[key]:
                fail("receipt." + key, "incompatible installed scorer")
        if (set(rec.weights) != set(policy["weights"])
                or any(not 0 < x <= MAX_WEIGHT for x in rec.weights.values())
                or (weights is not None and weights != rec.weights)):
            fail("receipt.weights", "missing, invalid or mixed weights")
        if weights is None:
            weights = rec.weights
        identity = rec.trialId, rec.rubricHash, rec.instructionHash
        if identities.setdefault(task, identity) != identity:
            fail("receipt", "different private rubric, public instruction or revision for this task")
        data, raw = capture(folder / "grade.json", rec.gradeHash)
        if data is not None:
            _grade(data, raw, rec, fail)
    if issues:
        raise ReportRejected(issues)
    return weights


def checked_report(source: Path, manifest: Path, manifest_sha256: str) -> dict:
    """Validate every attempt before allowing TDB to aggregate the captured bytes."""
    stage = "policy"
    try:
        _, policy = _engine()
        from trialdesignbench.report import build_report

        stage = "manifest"
        raw = _read(manifest)
        if manifest.resolve().is_relative_to(source.resolve()) or _digest(raw) != manifest_sha256:
            raise ValueError
        batch = _Manifest.model_validate(_object(raw))
        stage = "trials"
        with TemporaryDirectory(prefix="studio-private-report-") as folder:
            snapshot = Path(folder) / "verified"
            weights = _collect(source, batch, policy, snapshot)
            stage = "report"
            report = build_report([snapshot])
            if (report.schema_version != "2" or report.scoring_version != "2"
                    or report.package_version != policy["packageVersion"]
                    or len(report.trials) != sum(t.task != _CANARY for t in batch.trials)):
                raise ValueError
            agents = [dict(agent=a.agent, model=a.model, effort=a.effort, mean=a.mean_score,
                           errored=len(a.errored_trials)) for a in report.agents]
            return dict(policy={**policy, "weights": weights}, trials=len(report.trials),
                        tasks=len(report.task_ids), agents=agents)
    except ReportRejected:
        raise
    except (OSError, ValueError, TypeError, RuntimeError, KeyError, AttributeError, OverflowError, RecursionError):
        raise ReportRejected([dict(task=None, trial=None, field=stage,
                                   reason="invalid, unavailable or untrusted report input")]) from None
