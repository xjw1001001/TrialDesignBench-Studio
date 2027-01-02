"""Replay and independently grade one API workflow against a frozen Harbor pair."""

from __future__ import annotations

import json
import re
import time
import uuid
from pathlib import Path
from threading import Lock

from fastapi import HTTPException, Request
from starlette.concurrency import run_in_threadpool

from scripts.harbor_pair.contract import MAX_ANSWER, check_submission, parse

from .harbor_scoring import (
    ARMS, _convert, bind_packets, judge_packet, score_single, validate_submission, verify_replay,
)
from .harbor_service import (
    VERSION,
    check,
    digest,
    encode,
    launch,
    now,
    read,
    selected,
    write,
)
from .solver_api import RECIPE, RECIPES

STAGES = ("plan", "evidence", "method", "draft", "audit", "final")
HASHES = ("taskHash", "protocolHash", "rubricHash")
LIMIT = 10 * 1024**2


def _id(value):
    check(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{32}", value), "Choose a valid run ID.")
    return value


def _valid_fallback(call, stage, version, kind):
    if "fallback" not in call:
        return True
    if version != RECIPE["version"]:
        return False
    if stage == "plan":
        return call["fallback"] in (["requirements"], ["search_terms"], ["requirements", "search_terms"])
    return stage == "method" and kind == "extraction_only" and call["fallback"] == ["formulas"]


def _trace(trace, protocol_hash, page_count, kind):
    """Check the shape of browser receipts. They do not attest to provider identity."""
    check(
        isinstance(trace, dict)
        and set(trace) == {"version", "model", "protocolHash", "calls", "sourcePages"}
        and isinstance(trace["version"], str)
        and trace["version"] in RECIPES
        and trace["protocolHash"] == protocol_hash
        and isinstance(trace["model"], str)
        and 0 < len(trace["model"].strip()) <= 200,
        "Check the workflow version, model and protocol fingerprint.",
    )
    pages = trace["sourcePages"]
    check(
        isinstance(pages, list)
        and pages
        and all(type(p) is int and 1 <= p <= page_count for p in pages)
        and len(set(pages)) == len(pages),
        "Source pages must refer to distinct pages of this protocol.",
    )
    calls = trace["calls"]
    check(isinstance(calls, list) and len(calls) == len(STAGES), "Provide all six API receipts.")
    for stage, call in zip(STAGES, calls, strict=True):
        check(
            isinstance(call, dict)
            and set(call) - {"fallback"}
            == {"stage", "requestHash", "responseHash", "inputTokens", "outputTokens", "model"}
            and call["stage"] == stage
            and _valid_fallback(call, stage, trace["version"], kind)
            and isinstance(call["model"], str)
            and 0 < len(call["model"].strip()) <= 200
            and call["model"] == calls[0]["model"]
            and all(
                isinstance(call[k], str) and re.fullmatch(r"[0-9a-f]{64}", call[k])
                for k in ("requestHash", "responseHash")
            )
            and all(
                call[k] is None or type(call[k]) is int and 0 <= call[k] < 2**31
                for k in ("inputTokens", "outputTokens")
            ),
            "Check the six ordered API receipts.",
        )


def _bind_final(trace, answer):
    # Match the solver's JSON.stringify(value) in recipe field order, including
    # literal Unicode. Canonical key sorting would change this receipt.
    recipe = RECIPES[trace["version"]]
    row = answer["output"]["output"][0]
    extraction = row["question_type"] == "extraction_only"
    fields = recipe["extraction" if extraction else "derivation"]
    values = row["output"] if extraction else row["output"]["dimensions"]
    final = {k: answer["code"] if k == "code" else values[k] for k in fields}
    check(
        all(isinstance(v, str) and v.strip() for v in final.values())
        and digest(json.dumps(final, ensure_ascii=False, separators=(",", ":")))
        == trace["calls"][-1]["responseHash"],
        "The answer or R script differs from the final API receipt.",
    )


def validate_single_history(root, before, incoming):
    """A browser can store a checkpoint returned by the local runner, never substitute a grade."""

    def index(data):
        entries = {}
        for project in data["projects"]:
            pairs = {p["id"]: p for p in project.get("harborPairs", [])}
            attempts = project.get("solverAttempts", [])
            check(isinstance(attempts, list), "Invalid solver history.")
            for item in attempts:
                check(isinstance(item, dict), "Invalid solver record.")
                key = _id(item.get("id"))
                pair = pairs.get(_id(item.get("pairId")))
                check(
                    key not in entries
                    and pair
                    and pair.get("status") == "scored"
                    and item.get("projectId") == project["id"]
                    and item.get("trialId") == pair["trialId"]
                    and all(item.get(k) == pair[k] for k in HASHES),
                    "Keep each workflow result with its original Harbor pair.",
                )
                entries[key] = item
        return entries

    prior, new = index(before), index(incoming)
    check(prior.keys() <= new.keys(), "Keep all previous workflow attempts.")
    for key, attempt in new.items():
        if prior.get(key) == attempt:
            continue
        check(
            key not in prior or prior[key]["status"] not in ("scored", "failed"),
            "Closed workflow records cannot be changed.",
        )
        check(
            read(root / key / "state.json")["attempt"] == attempt,
            "Reopen the current workflow checkpoint.",
        )


class SingleService:
    def __init__(self, storage, store, launcher=launch):
        self.root = Path(storage) / "harbor-single"
        self.store = store
        self.launcher = launcher
        self.lock = Lock()
        self.process = None
        self.active = None

    def source(self, pair_id):
        path = self.root.parent / "harbor" / _id(pair_id)
        frozen = read(path / "state.json")
        task = read(path / "task.json")
        pair = frozen["pair"]
        verify_replay(frozen, pair, pair.get("answers"))
        version = pair.get("scoringVersion", "1")
        check(
            all(score.get("version") == version for score in pair.get("scores", {}).values()),
            f"Workflow replay requires a frozen scoring v{version} pair.",
        )
        if version == "2":
            policy = frozen["scoringContract"]["policy"]
            check(set(pair.get("scores", {})) == set(ARMS) and all(
                score["requestHash"] == frozen["judgePackets"][arm]["requestHash"]
                and score["contractHash"] == pair["contractHash"]
                and all(score[k] == policy[k] for k in ("schemaVersion", "packageVersion", "revision", "weights"))
                for arm, score in pair["scores"].items()
            ), "The comparison scores do not match the saved v2 policy.")
        prompt = frozen["prompt"]
        data = self.store.read()["data"]
        project = selected(data["projects"], pair["projectId"])
        check(
            pair["status"] == "scored"
            and pair == selected(project.get("harborPairs", []), pair_id)
            and pair["trialId"] in project["trialIds"]
            and pair_id == task["runId"]
            and task["promptId"] == prompt["id"] == pair["promptId"]
            and prompt["question"] == pair["prompt"]
            and pair["taskHash"] == digest(task["instruction"])
            and pair["rubricHash"] == digest(prompt["rubrics"]),
            "The historical comparison or its frozen task has changed.",
        )
        doc = selected(data["trials"], pair["trialId"])["workflowProtocol"]
        pages = [s["text"] for s in doc["sections"]]
        check(
            pages and digest(pages) == doc["hash"] == pair["protocolHash"],
            "The protocol no longer matches the historical comparison.",
        )
        public = {
            "question": _convert(prompt).question.skeleton(),
            "pages": pages,
            **{k: pair[k] for k in HASHES},
        }
        return public, frozen, task["instruction"]

    def start(self, body):
        public, frozen, instruction = self.source(body["pairId"])
        pair = frozen["pair"]
        check("control" in pair.get("scores", {}), "Select a scored control before replay.")
        answer, trace = body["answer"], body["trace"]
        _trace(trace, pair["protocolHash"], len(public["pages"]), public["question"]["question_type"])
        check_submission(answer, pair["promptId"])
        check(len(encode(answer)) <= MAX_ANSWER, "Keep the workflow answer under 1 MiB.")
        validate_submission(frozen["prompt"], answer)
        _bind_final(trace, answer)
        check(
            self.process is None or self.process.poll() is not None,
            "Another workflow replay is running. Wait until it finishes.",
        )
        key = uuid.uuid4().hex
        path = self.root / key
        attempt = {
            "id": key,
            "pairId": pair["id"],
            "created": now(),
            "status": "running",
            "answer": answer,
            "trace": trace,
            **{k: pair[k] for k in ("projectId", "trialId", *HASHES)},
        }
        replay = pair["replay"]
        state = {
            "attempt": attempt,
            "started": time.time(),
            "prompt": frozen["prompt"],
            "indexes": frozen["indexes"],
            "runtime": {k: replay[k] for k in ("harborVersion", "imageId", "image")},
            "oldTrialIds": [replay[k]["trialId"] for k in ("control", "skill")],
            "scoreVersion": pair["scores"]["control"]["version"],
        }
        if state["scoreVersion"] == "2":
            state["scoringContract"] = frozen["scoringContract"]
            attempt.update(scoringVersion="2", contractHash=pair["contractHash"])
            bind_packets(state, attempt, {"workflow": answer})
        # Only the immutable public task and the new submission go to Harbor.
        path.mkdir(mode=0o700, parents=True, exist_ok=False)
        write(
            path / "task.json",
            {
                "instruction": instruction,
                "promptId": pair["promptId"],
                "runId": key,
                "workflow": answer,
            },
        )
        write(path / "state.json", state)
        try:
            self.process = self.launcher(path)
            self.active = key
        except (RuntimeError, OSError):
            attempt.update(status="failed", message="Could not start the local Harbor runtime.")
            write(path / "state.json", state)
        return {"attempt": attempt}

    def refresh(self, path, state):
        attempt = state["attempt"]
        output = path / "result.json"
        if not output.is_file():
            if time.time() - state["started"] > 600 or (
                self.active == attempt["id"] and self.process.poll() is not None
            ):
                attempt.update(status="failed", message="Harbor stopped without a result. Check Docker.")
                write(path / "state.json", state)
            return
        try:
            result = read(output)
            trial = result["workflow"]
            passed = trial["status"] == "passed"
            check(
                result["runId"] == attempt["id"]
                and result["taskHash"] == attempt["taskHash"]
                and result["harborVersion"] == VERSION
                and all(result[k] == v for k, v in state["runtime"].items())
                and result["skillHash"] is None
                and trial["skillHash"] is None
                and isinstance(trial["trialId"], str)
                and trial["trialId"]
                and trial["trialId"] not in state["oldTrialIds"]
                and trial["status"] in ("passed", "failed")
                and type(trial["reward"]) is int
                and trial["reward"] == int(passed)
                and isinstance(trial["reason"], str)
                and bool(trial["reason"]) != passed
                and isinstance(trial["stdout"], str)
                and (not passed or trial["stdout"].strip())
                and trial["answerHash"] == digest(attempt["answer"]["output"])
                and trial["codeHash"] == digest(attempt["answer"]["code"]),
                "No matching Harbor verifier report.",
            )
            # A measured zero stays visible even when a judge accepts the text.
            attempt.update(status="replayed", replay={**state["runtime"], **trial})
            if not passed:
                attempt["message"] = (
                    "R execution failed. A separate text grade cannot change that result."
                )
        except (ValueError, KeyError, TypeError, OSError, RecursionError):
            attempt.update(
                status="failed",
                message="Harbor returned an incomplete or mismatched report. Check the original image and task.",
            )
        write(path / "state.json", state)

    def call(self, action, body):
        with self.lock:
            if action == "preview":
                check(set(body) == {"pairId"}, "Choose one scored Harbor pair.")
                return self.source(body["pairId"])[0]
            if action == "replay":
                check(
                    set(body) == {"pairId", "confirm", "answer", "trace"} and body["confirm"] is True,
                    "Confirm the workflow submission before replay.",
                )
                return self.start(body)
            check(
                (
                    action == "grade"
                    and set(body) == {"id", "confirm", "reply"}
                    and body["confirm"] is True
                )
                or (action == "status" and set(body) == {"id"}),
                "Check the requested workflow step.",
            )
            key = _id(body["id"])
            path = self.root / key
            state = read(path / "state.json")
            attempt = state["attempt"]
            check(attempt["id"] == key, "The workflow attempt changed.")
            if attempt["status"] in ("running", "replayed"):
                verify_replay(state, attempt, {"workflow": attempt.get("answer")})
            if attempt["status"] == "running":
                self.refresh(path, state)
            if action == "grade":
                check(attempt["status"] == "replayed", "Wait for a measured execution before grading.")
                score = score_single(state["prompt"], attempt["answer"], body["reply"], context=key,
                                     contract_hash=attempt.get("contractHash"))
                check(score["version"] == state["scoreVersion"], "The TDB scoring version changed.")
                for row in score["criteria"]:
                    row["criterionId"] = state["indexes"][row["rubricIndex"]][row["criterionIndex"]]
                attempt.update(status="scored", score=score)
                write(path / "state.json", state)
            view = {"attempt": attempt}
            if attempt["status"] == "replayed":
                view["packet"] = (state["judgePackets"]["workflow"] if attempt.get("scoringVersion") == "2"
                                  else judge_packet(state["prompt"], attempt["answer"], context=key))
            return view


def install_single(app, read_payload, store, storage):
    service = SingleService(storage, store)
    app.state.harbor_single = service

    @app.post("/api/harbor-single/{action}")
    async def single(action: str, request: Request):
        if request.headers.get("x-studio-client") != "local":
            raise HTTPException(403, "Open the local Studio workflow.")
        raw = await read_payload(request, "application/json", LIMIT)
        try:
            return await run_in_threadpool(service.call, action, parse(raw, LIMIT))
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(422, str(exc)[:320]) from None
        except (TypeError, KeyError, IndexError, AttributeError, ImportError, OSError, RecursionError):
            raise HTTPException(
                422, "Check the saved pair, workflow checkpoint and TDB setup."
            ) from None
