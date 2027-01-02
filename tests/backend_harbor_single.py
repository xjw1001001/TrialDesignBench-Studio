"""Fictional single-workflow comparison. No API, Docker, workspace or R installation needed."""

import json
import unittest
from copy import deepcopy
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.harbor_service import VERSION, digest, prepare, read, write
from backend.harbor_scoring import bind_packets, score_pair
from backend.harbor_single import (
    STAGES,
    SingleService,
    install_single,
    validate_single_history,
)
from scripts.harbor_pair.__main__ import collect
from scripts.harbor_pair.__main__ import prepare as prepare_job
from scripts.harbor_pair.contract import validate

if __package__:
    from .backend_harbor_service import (
        SELECT,
        SKILL_TEXT,
        TEXT,
        answer,
        judge_reply,
        workspace,
    )
else:
    from backend_harbor_service import (
        SELECT,
        SKILL_TEXT,
        TEXT,
        answer,
        judge_reply,
        workspace,
    )

PAIR = "b" * 32
RUNTIME = {"harborVersion": VERSION, "imageId": "sha256:" + "a" * 64, "image": "example:test"}


def submission():
    value = answer({"requestHash": "external"}, "6")
    del value["requestHash"]
    return value


def score_fixture(frozen):
    """Old v1 fixtures have sparse history. A v2 workflow requires both genuine score cards."""
    pair = frozen["pair"]
    if pair.get("scoringVersion") == "2":
        frozen["order"] = ["control", "skill"]
        pair["answers"] = {arm: submission() for arm in frozen["order"]}
        bind_packets(frozen, pair, pair["answers"])
        replies = {arm: judge_reply(packet) for arm, packet in frozen["judgePackets"].items()}
        pair["scores"] = score_pair(frozen["prompt"], pair["answers"], replies, context=pair["id"],
                                    contract_hash=pair["contractHash"])


class SingleRunner(unittest.TestCase):
    def test_one_arm_without_exchange_or_skill(self):
        data = {"instruction": TEXT, "promptId": "P-037", "workflow": submission()}
        validate(data, None, single=True)
        for extra in [{"skillText": "secret"}, {"control": submission()}, {"trace": {}}]:
            with self.assertRaises(ValueError):
                validate({**data, **extra}, None, single=True)
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            with self.assertRaises(ValueError):
                validate(data, root, single=True)
            cfg = prepare_job(root, data, "fixture:test", None, single=True)
            self.assertEqual(cfg["n_concurrent_trials"], 1)
            (agent,) = cfg["agents"]
            self.assertEqual(agent["skills"], [])
            self.assertIsNone(agent["kwargs"]["skill_hash"])
            self.assertEqual(agent["kwargs"]["arm"], "workflow")
            self.assertFalse((root / "skills").exists())
            self.assertEqual(read(root / "submitted/workflow/answer.json"), submission())
            folder = root / "job"
            (folder / "agent").mkdir(parents=True)
            (folder / "verifier").mkdir()
            write(
                folder / "result.json",
                {
                    "id": "trial",
                    "config": {"agent": agent},
                    "verifier_result": {"rewards": {"reward": 1}},
                },
            )
            hashes = {"codeHash": "code", "answerHash": "answer"}
            write(
                folder / "agent/delivery.json",
                {**hashes, "taskHash": "task", "skillHash": None, "arm": "workflow"},
            )
            write(folder / "verifier/replay.json", {**hashes, "reason": "", "stdout": "6"})
            self.assertEqual(collect(root, "task", None)["workflow"]["reward"], 1)
            with self.assertRaises(ValueError):
                collect(root, "task", "injected")

    def test_local_only_and_safe_paths(self):
        async def payload(request, media_type, limit):
            return await request.body()

        with TemporaryDirectory() as tmp:
            app = FastAPI()
            install_single(app, payload, Mock(), tmp)
            with TestClient(app) as client:
                url = "/api/harbor-single/preview"
                self.assertEqual(client.post(url, json={}).status_code, 403)
                client.headers["x-studio-client"] = "local"
                for bad in ({"pairId": "../outside"}, {"pairId": PAIR}, [], {}):
                    self.assertEqual(client.post(url, json=bad).status_code, 422)


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.data = workspace()
        self.store = Mock()
        self.store.read.return_value = {"data": self.data}
        self.launch = Mock()
        self.launch.return_value.poll.return_value = None
        self.service = SingleService(self.root, self.store, self.launch)
        old = self.root / "harbor" / PAIR
        old.mkdir(parents=True)
        skill = self.root / "SKILL.md"
        skill.write_text(SKILL_TEXT, encoding="utf-8")
        with patch("backend.harbor_service.SKILL", skill):
            frozen = prepare(self.data, SELECT)
        write(old / "task.json", {**frozen.pop("public"), "runId": PAIR})
        pair = frozen["pair"]
        pair.update(
            id=PAIR,
            status="scored",
            answers={"control": "old answer"},
            replay={**RUNTIME, "control": {"trialId": "old"}, "skill": {"trialId": "old-skill"}},
            scores={"control": {"version": "1"}},
        )
        score_fixture(frozen)
        self.data["projects"][0]["harborPairs"] = [pair]
        write(old / "state.json", frozen)
        trace = {
            "version": "1.0.0",
            "protocolHash": digest([TEXT]),
            "model": "example-model",
            "sourcePages": [1],
            "calls": [
                {
                    "stage": stage,
                    "requestHash": digest(stage),
                    "responseHash": digest(stage + " output"),
                    "model": "example-model",
                    "inputTokens": 10,
                    "outputTokens": None,
                }
                for stage in STAGES
            ],
        }
        submitted = submission()
        fields = submitted["output"]["output"][0]["output"]["dimensions"]
        trace["calls"][-1]["responseHash"] = digest(
            json.dumps({**fields, "code": submitted["code"]}, ensure_ascii=False, separators=(",", ":"))
        )
        self.body = {"pairId": PAIR, "confirm": True, "answer": submitted, "trace": trace}

    def replay(self):
        attempt = self.service.call("replay", self.body)["attempt"]
        self.key = attempt["id"]
        self.path = self.service.root / self.key
        self.assertEqual(attempt["status"], "running")
        self.launch.assert_called_once_with(self.path)
        task = read(self.path / "task.json")
        validate(task, None, single=True)
        self.assertEqual(task["workflow"], submission())
        self.assertNotIn("old answer", json.dumps(task))
        self.assertNotIn(SKILL_TEXT, json.dumps(task))
        report = {
            **RUNTIME,
            "runId": self.key,
            "taskHash": attempt["taskHash"],
            "skillHash": None,
            "workflow": {
                "trialId": "fresh",
                "status": "passed",
                "reward": 1,
                "reason": "",
                "stdout": "6",
                "skillHash": None,
                "answerHash": digest(submission()["output"]),
                "codeHash": digest(submission()["code"]),
            },
        }
        return report

    def status(self):
        return self.service.call("status", {"id": self.key})

    def test_only_public_question_and_pinned_pages(self):
        data = {"pairId": PAIR}
        preview = self.service.call("preview", data)
        self.assertEqual(set(preview), {"question", "pages", "taskHash", "protocolHash", "rubricHash"})
        self.assertEqual(preview["pages"], [TEXT])
        for secret in (
            "PRIVATE",
            "old answer",
            "The expected sum is six.",
            SKILL_TEXT,
            "example-solver",
        ):
            self.assertNotIn(secret, json.dumps(preview))
        self.data["trials"][0]["workflowProtocol"]["sections"][0]["text"] = "different page"
        with self.assertRaises(ValueError):
            self.service.call("preview", data)
        with self.assertRaises(ValueError):
            self.service.call("replay", self.body)
        self.launch.assert_not_called()

    def test_reviewed_figure_reaches_both_solvers_without_changing_a_frozen_task(self):
        path = self.root / "harbor" / PAIR
        previous = read(path / "task.json")
        text = ("[Studio reviewed figure · physical page 1]\n"
                "Figure 1. Left -> Right [0.25]\n[End of figure transcript]\n\n" + TEXT)
        doc = self.data["trials"][0]["workflowProtocol"]
        doc["sections"][0]["text"] = text
        doc["hash"] = digest([text])
        with self.assertRaises(ValueError):
            self.service.call("preview", {"pairId": PAIR})
        with patch("backend.harbor_service.SKILL", self.root / "SKILL.md"):
            frozen = prepare(self.data, SELECT)
        key = "c" * 32
        new = path.parent / key
        new.mkdir()
        frozen["pair"].update(id=key, status="scored")
        score_fixture(frozen)
        self.data["projects"][0]["harborPairs"].append(frozen["pair"])
        task = {**frozen.pop("public"), "runId": key}
        write(new / "task.json", task)
        write(new / "state.json", frozen)
        preview = self.service.call("preview", {"pairId": key})
        self.assertEqual(preview["pages"], [text])
        self.assertEqual(preview["protocolHash"], digest([text]))
        self.assertEqual(task["instruction"].count(text), 1)
        self.assertNotIn("PRIVATE", task["instruction"])
        self.assertNotIn(SKILL_TEXT, json.dumps(preview))
        self.assertEqual(read(path / "task.json"), previous)
        self.launch.assert_not_called()

    def test_invalid_receipts_answers_and_missing_confirmation(self):
        trace = self.body["trace"]
        for changes in (
            {"version": "0.1"},
            {"sourcePages": [2]},
            {"protocolHash": "x"},
            {"calls": trace["calls"][1:]},
            {"calls": trace["calls"][::-1]},
        ):
            with patch.dict(trace, changes), self.assertRaises(ValueError):
                self.service.call("replay", self.body)
        for target, changes in [
            (self.body, {"confirm": 1}),
            (self.body["answer"], {"code": ""}),
            (self.body["answer"], {"code": "print(999)"}),
            (self.body["answer"]["output"]["output"][0], {"question": "Changed"}),
            (trace["calls"][0], {"outputTokens": -1}),
            (trace["calls"][1], {"model": "different-model"}),
            (trace["calls"][-1], {"responseHash": "f" * 64}),
            (trace["calls"][0], {"extra": True}),
        ]:
            with patch.dict(target, changes), self.assertRaises(ValueError):
                self.service.call("replay", self.body)
        self.launch.assert_not_called()

    def test_only_current_plan_can_report_a_fallback_for_derivation(self):
        trace = self.body["trace"]
        for version, stage, fallback in [
            ("1.0.0", 0, ["requirements"]),
            ("1.1.0", 0, ["unknown"]),
            ("1.1.0", 0, ["search_terms", "search_terms"]),
            ("1.1.0", 2, ["formulas"]),
            ("1.1.0", 5, ["code"]),
        ]:
            trace["version"] = version
            with patch.dict(trace["calls"][stage], fallback=fallback), self.assertRaises(ValueError):
                self.service.call("replay", self.body)
        self.launch.assert_not_called()
        trace["calls"][0]["fallback"] = ["requirements", "search_terms"]
        self.replay()

    def test_closed_grades_are_independent_and_immutable(self):
        report = self.replay()
        self.assertNotIn("packet", self.status())
        with self.assertRaises(ValueError):
            self.service.call("grade", {"id": self.key, "confirm": True, "reply": {}})
        write(self.path / "result.json", report)
        self.service = SingleService(self.root, self.store, self.launch)
        packet = self.status()["packet"]
        for secret in ("old answer", "example-model", self.key, SKILL_TEXT):
            self.assertNotIn(secret, json.dumps(packet))
        data = {"id": self.key, "confirm": True, "reply": judge_reply(packet)}
        with patch.dict(data["reply"], {"requestHash": "0" * 64}), self.assertRaises(ValueError):
            self.service.call("grade", data)
        attempt = self.service.call("grade", data)["attempt"]
        self.assertEqual(attempt["status"], "scored")
        self.assertEqual(attempt["score"]["mean"], 1)
        self.assertEqual(
            [c["criterionId"] for c in attempt["score"]["criteria"]], ["inputs", "how", "total"]
        )
        self.assertEqual(self.status(), {"attempt": attempt})
        with self.assertRaises(ValueError):
            self.service.call("grade", data)
        saved = deepcopy(self.data)
        saved["projects"][0]["solverAttempts"] = [attempt]
        validate_single_history(self.service.root, self.data, saved)
        forged = deepcopy(saved)
        forged["projects"][0]["solverAttempts"][0]["score"]["mean"] = 0
        for old, new in [(self.data, forged), (saved, forged), (saved, self.data)]:
            with self.assertRaises(ValueError):
                validate_single_history(self.service.root, old, new)

    def test_text_grade_does_not_change_execution_failure(self):
        report = self.replay()
        report["workflow"].update(status="failed", reward=0, reason="R failed", stdout="")
        write(self.path / "result.json", report)
        view = self.status()
        self.assertEqual(view["attempt"]["status"], "replayed")
        final = self.service.call(
            "grade", {"id": self.key, "confirm": True, "reply": judge_reply(view["packet"])}
        )
        self.assertEqual(final["attempt"]["score"]["mean"], 1)
        self.assertEqual(final["attempt"]["replay"]["reward"], 0)
        self.assertEqual(final["attempt"]["replay"]["status"], "failed")

    def test_mismatches_and_missing_results_do_not_release_grading(self):
        report = self.replay()
        initial = read(self.path / "state.json")
        for target, changes in [
            (report, {"imageId": "changed"}),
            (report, {"taskHash": "changed"}),
            (report["workflow"], {"trialId": "old"}),
            (report["workflow"], {"status": "error"}),
            (report["workflow"], {"skillHash": "unexpected"}),
            (report["workflow"], {"codeHash": "altered"}),
        ]:
            write(self.path / "state.json", initial)
            with patch.dict(target, changes):
                write(self.path / "result.json", report)
            view = self.status()
            self.assertEqual(view["attempt"]["status"], "failed")
            self.assertNotIn("packet", view)
