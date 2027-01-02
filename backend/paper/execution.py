"""Optional single-item Harbor replay of a frozen, structured paper solver response.

The controller supplies a verified, protocol-only public source and a server-side
PaperJobs result. Neither a browser answer nor an ordinary text trial is executable.
"""

from __future__ import annotations

import json
import re
import time
import unicodedata
from pathlib import Path
from threading import Lock
from uuid import uuid4

from scripts.harbor_pair.contract import validate

from ..ai_service import single_response_hash
from ..harbor_scoring import (
    _artifacts, _convert, bind_packets, bind_replay, judge_packet, score_single,
    validate_submission, verify_replay,
)
from .. import scoring_policy
from ..compile_task import DIMENSIONS
from ..harbor_service import ELEMENTS, VERSION, check, digest, launch, now, read, write
from ..solver_api import prepare_solver, validate_solver


def _intake(item, pid, *, archive=False):
    """Preserve Studio IDs privately across TDB's dimension reordering."""
    dimensions = DIMENSIONS if item["kind"] == "derivation_required" else ("",)
    criteria = item["criteria"]
    ids = [c["id"] for c in criteria]
    explicit = any("scoring" in c for c in criteria)
    kinds = ("Add", "Deduct") if archive or scoring_policy.channel() == "2" else ("Add",)
    check(
        len(ids) == len(set(ids)) and all(ids)
        and (not explicit or all(c.get("scoring") in kinds for c in criteria))
        and not any(c.get("scoring") == "Deduct" and c.get("checks") for c in criteria)
        and {c["dimension"] for c in criteria} == set(dimensions),
        "Check criterion scoring, IDs and required dimensions before a structured run.",
    )
    groups = [[c for c in criteria if c["dimension"] == dim] for dim in dimensions]
    check(all(any(c.get("scoring", "Add") == "Add" for c in group) for group in groups),
          "Include at least one Add criterion per dimension.")
    prompt = {
        "id": pid,
        "question": item["prompt"],
        "design_element": item["element"] if item["element"] in ELEMENTS else "Others",
        "design_element_other": "",
        "question_type": item["kind"],
        "rubrics": [
            {
                "artifact": "output.json",
                "dimension": dim,
                "criteria": [
                    {"criterion": c["text"], "importance": c["importance"], "scoring": c.get("scoring", "Add")}
                    for c in group
                ],
            }
            for group, dim in zip(groups, dimensions, strict=True)
        ],
    }
    return prompt, [[c["id"] for c in group] for group in groups]


def solver_payload(item: dict, document: str, pid: str = "P-001") -> dict:
    """The only source of the solver(single) payload, used for preview and replay."""
    scoring_policy.resolve()
    return _solver_payload(item, document, pid)


def _public_question(prompt, archive):
    if not archive:
        return _convert(prompt).question
    # Reading a frozen receipt does not import its private rubric into the current scorer.
    from trialdesignbench.schema import Question
    return Question(**{k: v for k, v in prompt.items() if k != "rubrics"})


def _solver_payload(item, document, pid, *, archive=False):
    """Also used to verify an archived solver receipt without opening a new run."""
    from trialdesignbench.build import OUTPUT_NOTE, default_template

    check(isinstance(document, str) and document.strip(), "Select a pinned protocol first.")
    prompt, _ = _intake(item, pid, archive=archive)
    question = _public_question(prompt, archive).skeleton()
    instruction = "\n\n".join([
        default_template().strip(),
        "## Sandbox\nUse only the supplied protocol as evidence. A separate isolated verifier "
        "runs the base R script twice. Never access files, install packages or use the network.",
        "## Evaluation question\n" + json.dumps({"prompt": [question]}, ensure_ascii=False, indent=2),
        OUTPUT_NOTE.strip(),
        "## Input document\n" + document,
    ])
    # A private rule can itself be a quote from an authorized source. Only the
    # authored public fields are checked here; the source comes from the server.
    private = [item.get("referenceAnswer"), item.get("rule")]
    for c in item["criteria"]:
        private.extend([c["text"], *c.get("checks", [])])
    def normalize(text):
        return " ".join(unicodedata.normalize("NFKC", text).casefold().split())

    public = normalize(question["question"] + "\n" + question["design_element"])
    for text in private:
        value = normalize(text or "")
        check(len(value) < 12 or value not in public,
              "Check the public question for private grading material.")
    payload = {"stage": "single", "content": json.dumps({"instruction": instruction}, ensure_ascii=False)}
    prepare_solver(payload)
    return payload


def _submission(prompt, payload, result, *, archive=False):
    receipt = result["receipt"]
    check(
        receipt.get("operation") == "solver" and receipt.get("status") == "completed"
        and receipt.get("payloadHash") == digest(payload)
        and receipt.get("responseHash") == single_response_hash(result["value"]),
        "Select the original completed structured solver response for this public task.",
    )
    fields = validate_solver(payload, result["value"])
    code = fields.pop("code")
    question = _public_question(prompt, archive)
    row = question.skeleton()
    row["output"] = {"dimensions": fields} if row["question_type"] == "derivation_required" else fields
    answer = {"output": {"output": [row]}, "code": code}
    if archive:
        _artifacts(question, answer)
    else:
        validate_submission(prompt, answer)
    return answer


def _replay(report, row, answer):
    trial = report["workflow"]
    passed = trial["status"] == "passed"
    check(
        report["runId"] == row["id"] and report["taskHash"] == row["taskHash"]
        and report["harborVersion"] == VERSION and report["image"] == "tdb-studio-r:2"
        and re.fullmatch(r"sha256:[a-f0-9]{64}", report["imageId"])
        and report["skillHash"] is None and trial["skillHash"] is None
        and isinstance(trial["trialId"], str) and trial["trialId"].strip()
        and trial["answerHash"] == digest(answer["output"]) and trial["codeHash"] == digest(answer["code"])
        and trial["status"] in ("passed", "failed")
        and type(trial["reward"]) is int and trial["reward"] == int(passed)
        and isinstance(trial["reason"], str) and bool(trial["reason"]) != passed
        and isinstance(trial["stdout"], str) and len(trial["stdout"]) <= 16_384
        and (not passed or trial["stdout"].strip()),
        "The verifier report does not match this submission.",
    )
    return {
        **{k: report[k] for k in ("image", "imageId", "harborVersion")},
        **{k: trial[k] for k in ("trialId", "status", "reason", "stdout", "reward", "answerHash", "codeHash")},
    }


class PaperExecution:
    """Persist independent, private checkpoints outside the runner's public job directory."""

    def __init__(self, storage: Path, launcher=launch):
        self.root = Path(storage) / "paper-executions"
        self.launcher = launcher
        self.lock = Lock()
        self.active = self.process = None

    def _dir(self, version_id):
        check(isinstance(version_id, str) and version_id, "Select a paper version.")
        return self.root / digest(version_id)

    def start(self, version_id, item, document, pid, result, *, confirm):
        check(confirm is True, "Explicitly confirm the isolated Harbor replay.")
        folder = self._dir(version_id)
        payload = solver_payload(item, document, pid)
        prompt, indexes = _intake(item, pid)
        answer = _submission(prompt, payload, result)
        instruction = json.loads(payload["content"])["instruction"]
        with self.lock:
            for prev in self._history(version_id):
                if prev["runId"] == result["runId"] and prev["itemId"] == item["id"] and prev["status"] != "failed":
                    return self._view(self._load(version_id, prev["id"]))
            check(self.process is None or self.process.poll() is not None, "Another replay is running.")
            key = uuid4().hex
            task = dict(instruction=instruction, promptId=pid, runId=key, workflow=answer)
            validate(task, None, single=True)
            row = dict(id=key, versionId=version_id, itemId=item["id"], runId=result["runId"],
                       taskHash=digest(instruction), rubricHash=digest(prompt["rubrics"]),
                       created=now(), status="running")
            state = dict(row=row, prompt=prompt, indexes=indexes, answer=answer, started=time.time())
            bind_replay(state, row)
            bind_packets(state, row, {"workflow": answer})
            # The fixed launcher selects --single for a harbor-single subdirectory.
            work = folder / "harbor-single" / key
            work.mkdir(mode=0o700, parents=True, exist_ok=False)
            write(work / "task.json", task)
            write(folder / (key + ".json"), state)
            try:
                self.process = self.launcher(work)
                self.active = key
            except (OSError, RuntimeError):
                row.update(status="failed", message="Harbor unavailable. Check the isolated runtime.")
                write(folder / (key + ".json"), state)
            return row

    def _load(self, version_id, key, *, listing=False):
        check(isinstance(key, str) and re.fullmatch(r"[a-f0-9]{32}", key), "Invalid replay ID.")
        path = self._dir(version_id) / (key + ".json")
        state = read(path)
        row = state["row"]
        check(row["id"] == key and row["versionId"] == version_id, "The replay does not match this version.")
        if row["status"] != "running":
            return state
        try:
            verify_replay(state, row, {"workflow": state.get("answer")})
        except (ValueError, RuntimeError):
            if listing:
                return state
            raise
        report = path.parent / "harbor-single" / key / "result.json"
        if report.is_file():
            try:
                replay = _replay(read(report), row, state["answer"])
                row.update(status="replayed", replay=replay)
            except (ValueError, OSError, KeyError, TypeError, RecursionError):
                row.update(status="failed", message="Incomplete or mismatched Harbor verifier report.")
        elif time.time() - state["started"] > 600 or (key == self.active and self.process.poll() is not None):
            row.update(status="failed", message="No verifier result. Check the local Harbor runtime and image.")
        else:
            return state
        write(path, state)
        return state

    @staticmethod
    def _view(state):
        row = state["row"]
        if row["status"] == "replayed":
            verify_replay(state, row, {"workflow": state["answer"]})
            packet = (state["judgePackets"]["workflow"] if row.get("scoringVersion") == "2"
                      else judge_packet(state["prompt"], state["answer"], context=row["id"]))
            return {**row, "packet": packet}
        return row

    def _history(self, version_id):
        folder = self._dir(version_id)
        rows = [self._load(version_id, path.stem, listing=True)["row"] for path in folder.glob("*.json")]
        return sorted(rows, key=lambda row: row["created"], reverse=True)

    def history(self, version_id):
        with self.lock:
            return self._history(version_id)

    def status(self, version_id, execution_id, *, include_packet=True, require_current=False):
        with self.lock:
            state = self._load(version_id, execution_id)
            if require_current:
                verify_replay(state, state["row"], {"workflow": state["answer"]})
            return self._view(state) if include_packet else state["row"]

    def grade(self, version_id, execution_id, reply, *, confirm):
        check(confirm is True, "Confirm importing the independent judgment.")
        with self.lock:
            state = self._load(version_id, execution_id)
            row = state["row"]
            check(row["status"] == "replayed", "Only an ungraded, measured replay can be graded.")
            verify_replay(state, row, {"workflow": state["answer"]})
            score = score_single(state["prompt"], state["answer"], reply, context=execution_id,
                                 contract_hash=row.get("contractHash"))
            for c in score["criteria"]:
                c["criterionId"] = state["indexes"][c["rubricIndex"]][c["criterionIndex"]]
            row.update(status="scored", score=score)
            write(self._dir(version_id) / (execution_id + ".json"), state)
            return row
