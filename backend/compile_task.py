"""Build one Studio release in scratch space using the trusted local TDB package.

Only the author sees both outputs. Neither the generated task nor submitted
content is executed. All source and build files disappear before returning.
"""

import json
import re
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

if TYPE_CHECKING:
    from trialdesignbench.schema import RubricSet

_MAX_CRITERIA = 500
DIMENSIONS = ("Inputs used", "Method", "Calculated value")
_RESERVED = re.compile(r"(?:aux|con|prn|nul|com[0-9]|lpt[0-9])(?:\.|$)", re.I)
_TrialId = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")]
_Text = Annotated[str, Field(min_length=1, max_length=16_000, pattern=r"\S")]


class _Model(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)


class _Criterion(_Model):
    criterion: _Text
    importance: Literal["High", "Medium", "Low"]
    scoring: Literal["Add"]


class _Rubric(_Model):
    artifact: Literal["output.json"]
    dimension: str = Field(max_length=32)
    criteria: list[_Criterion] = Field(min_length=1, max_length=_MAX_CRITERIA)


class _Prompt(_Model):
    id: str = Field(pattern=r"^P-[0-9]{3}$")
    design_element: str = Field(max_length=512)
    design_element_other: str = Field(max_length=512)
    question: _Text
    question_type: Literal["extraction_only", "derivation_required"]
    rubrics: list[_Rubric] = Field(min_length=1, max_length=3)


class _Comparison(_Model):
    trial_id: _TrialId
    username: str = Field(min_length=1, max_length=256)
    prompts: list[_Prompt] = Field(min_length=1, max_length=100)


class _Intake(_Model):
    # Submission metadata is never resolved as a filesystem path.
    submissionId: str = Field(max_length=768, pattern=r"^submissions/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+\.json$")
    submittedAt: str = Field(min_length=1, max_length=64)
    version: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    trial_id: _TrialId
    username: str = Field(min_length=1, max_length=256)
    comparison: _Comparison


# Keep _Prompt closed. Both the original compiler and contribution validation use it.
class _CriterionV2(_Criterion):
    scoring: Literal["Add", "Deduct"]


class _RubricV2(_Rubric):
    criteria: list[_CriterionV2] = Field(min_length=1, max_length=_MAX_CRITERIA)


class _PromptV2(_Prompt):
    rubrics: list[_RubricV2] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def require_credit(self):
        # TDB permits penalty-only dimensions. Studio requires a denominator
        # in every displayed dimension, including the extraction block.
        if any(not any(c.scoring == "Add" for c in r.criteria) for r in self.rubrics):
            raise ValueError("Each rubric dimension needs at least one Add criterion.")
        return self


class _ComparisonV2(_Comparison):
    prompts: list[_PromptV2] = Field(min_length=1, max_length=100)


class _IntakeV2(_Intake):
    comparison: _ComparisonV2


def _validate(payload: dict, *, model: type[_Intake] = _Intake) -> tuple[_Intake, bytes, str]:
    if not isinstance(payload, dict) or set(payload) != {"intake", "document"}:
        raise ValueError("Supply just one intake object and the source document text.")
    document = payload["document"]
    if not isinstance(document, str) or not document.strip() or len(document) > 4_100_000:
        raise ValueError("Select a non-empty source document of at most 4,100,000 characters.")
    try:
        document.encode("utf-8")
        raw = json.dumps(payload["intake"], ensure_ascii=False, allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, RecursionError):
        raise ValueError("Supply a valid UTF-8 document and JSON intake.") from None
    if len(raw) > 2 * 1024**2:
        raise ValueError("Split the release into intakes of at most 2 MiB.")
    if "\x00" in document or b"\\u0000" in raw:
        raise ValueError("Remove null characters from the source and intake.")
    try:
        intake = model.model_validate(payload["intake"])
    except ValidationError as exc:
        issue = exc.errors(include_input=False, include_url=False)[0]
        if issue["type"] == "extra_forbidden":
            raise ValueError("Remove extra fields. Studio assigns criterion IDs during compilation.") from None
        # The path contains only declared fields and array indices.
        field = ".".join(map(str, issue["loc"])) or "intake"
        raise ValueError(f"Invalid {field}. {issue['msg']}.") from None
    comparison = intake.comparison
    if (intake.trial_id != comparison.trial_id or ".." in intake.trial_id
            or intake.trial_id.endswith(".") or _RESERVED.match(intake.trial_id)):
        raise ValueError("Use one matching, filename-safe trial ID in both intake fields.")
    if intake.username != comparison.username:
        raise ValueError("The two intake usernames must match.")
    seen = set()
    count = 0
    for index, prompt in enumerate(comparison.prompts, 1):
        if prompt.id != f"P-{index:03}":
            raise ValueError("Use unique, sequential question IDs starting with P-001.")
        key = " ".join(prompt.question.split()).casefold()
        if key in seen:
            raise ValueError(f"Remove the duplicate question in {prompt.id}.")
        seen.add(key)
        expected = ("",) if prompt.question_type == "extraction_only" else DIMENSIONS
        if tuple(r.dimension for r in prompt.rubrics) != expected:
            raise ValueError(f"Check the rubric dimensions for {prompt.id} against its question type.")
        count += sum(len(r.criteria) for r in prompt.rubrics)
    if count > _MAX_CRITERIA:
        kind = "" if model is _IntakeV2 else "Add "
        raise ValueError(f"Include at most {_MAX_CRITERIA} {kind}criteria per task.")
    return intake, raw, document


def _preview(task_id: str, prompts: list[_Prompt], public: bytes, private: bytes, *, mixed=False) -> dict:
    instruction = public.decode("utf-8")
    questions = json.loads(private)["questions"]
    if [q["question"]["id"] for q in questions] != [p.id for p in prompts]:
        raise ValueError("The build changed question IDs. Check the exported questions.")
    criteria = []
    seen = set()
    allowed = ("Add", "Deduct") if mixed else ("Add",)
    for question in questions:
        qid = question["question"]["id"]
        for rubric in question["rubrics"]:
            for item in rubric["criteria"]:
                cid, text = item["criterion_id"], item["criterion"]
                if not cid or cid in seen or item["scoring"] not in allowed:
                    raise ValueError(f"Check {qid} for duplicate IDs or unsupported scoring.")
                seen.add(cid)
                # TDB renders question strings as JSON and document text as Markdown.
                variants = {
                    text.replace("\r\n", "\n").replace("\r", "\n"),
                    json.dumps(text, ensure_ascii=False)[1:-1],
                }
                if any(variant in instruction for variant in variants):
                    raise ValueError(f"A complete private criterion for {qid} appears in the public "
                                     "instruction. Reword it or remove it from the source or question.")
                criteria.append({"id": cid, "question": qid, "dimension": rubric["dimension"],
                                 "text": text, "importance": item["importance"],
                                 **({"scoring": item["scoring"]} if mixed else {})})
    if len(criteria) != sum(len(r.criteria) for p in prompts for r in p.rubrics):
        raise ValueError("The built criterion count differs from the submitted rubric.")
    return {
        "taskId": task_id, "instruction": instruction, "criteria": criteria,
        "instructionHash": sha256(public).hexdigest(), "rubricHash": sha256(private).hexdigest(),
    }


def _build(intake: _Intake, raw: bytes, document: str) -> tuple[str, bytes, bytes]:
    try:
        from trialdesignbench import build, dataset
        task_id = dataset.task_id_from_trial_id(intake.trial_id)
    except (ImportError, AttributeError):
        raise RuntimeError("Install TrialDesignBench from requirements-dev.txt or add its trusted src directory "
                           "to the server's PYTHONPATH and restart Studio.") from None

    if (not isinstance(task_id, str) or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", task_id)
            or len(task_id) > 96 or _RESERVED.match(task_id)):
        raise ValueError("The trial ID produces an unsafe task name. Change the trial ID.")
    try:
        with TemporaryDirectory(prefix="tdb-studio-") as scratch:
            root = Path(scratch)
            source, data, tasks = root / "source", root / "dataset", root / "tasks"
            source.mkdir()
            (source / f"{task_id}.md").write_text(document, encoding="utf-8", newline="\n")
            intake_file = root / "intake.json"
            intake_file.write_bytes(raw)
            dataset.import_intake([intake_file], data, documents_dir=source)
            if dataset.check_dataset(data):
                raise ValueError
            build.build_tasks(data, tasks, options=build.BuildOptions(image="offline-placeholder:check"))
            public = (tasks / task_id / "instruction.md").read_bytes()
            private = (tasks / task_id / "tests" / "rubrics.json").read_bytes()
    except ValueError:
        kind = "" if isinstance(intake, _IntakeV2) else "Add "
        raise ValueError("TrialDesignBench rejected the dataset. Check the source, questions "
                         f"and {kind}rubrics, then export again.") from None
    except (OSError, AttributeError, TypeError):
        raise RuntimeError("Unable to build locally. Check the pinned TrialDesignBench "
                           "installation and access to temporary storage.") from None
    return task_id, public, private


def compile_task(payload: dict) -> dict:
    """Validate an Add-only Studio intake and return the original author preview."""
    intake, raw, document = _validate(payload)
    task_id, public, private = _build(intake, raw, document)
    return _preview(task_id, intake.comparison.prompts, public, private)


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate fields in the private rubric.")
    return fields


def compile_private_bytes(payload: dict) -> tuple[dict, "RubricSet", bytes]:
    """Internal v2 compiler. Keep both the model and the exact hashed bytes private."""
    from .scoring_policy import resolve

    _, policy = resolve()
    if policy["scoringVersion"] != "2":
        raise ValueError("Private mixed compilation requires the isolated v2 engine.")
    from trialdesignbench import dataset
    from trialdesignbench.schema import RubricSet

    intake, raw, document = _validate(payload, model=_IntakeV2)
    task_id, public, private = _build(intake, raw, document)
    # Reconstruct the ordered mapping from the validated intake. Compare raw
    # JSON before model defaults could fill in a missing nested schema marker.
    submission = dataset.IntakeSubmission(Path("intake.json"), sha256(raw).hexdigest(), intake.model_dump())
    _, groups = dataset.convert_prompts(submission)
    rubric = RubricSet(task_id=task_id, trial_id=intake.trial_id, questions=groups)
    if json.loads(private, object_pairs_hook=_unique_fields) != rubric.model_dump(mode="json"):
        raise ValueError("The built private rubric differs from the ordered v2 intake.")
    preview = _preview(task_id, intake.comparison.prompts, public, private, mixed=True)
    return preview, rubric, private


def compile_private(payload: dict) -> tuple[dict, "RubricSet"]:
    """Build the author preview and the trusted rubric used by score_rubric."""
    preview, rubric, _ = compile_private_bytes(payload)
    return preview, rubric
