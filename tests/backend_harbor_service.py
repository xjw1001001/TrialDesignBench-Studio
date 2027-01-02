"""Exercise Studio's local Harbor checkpoints with fictional data and a fake process."""

import json
import unittest
from copy import deepcopy
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.ai_service import AIService, single_response_hash
from backend.harbor_service import (
    VERSION,
    HarborService,
    digest,
    install_harbor,
    read,
    validate_harbor_history,
    write,
)

SELECT = {
    "projectId": "project",
    "decisionId": "decision",
    "questionId": "q",
    "model": "example-solver",
    "judge": "example-judge",
}
QUESTION = "Derive the total and describe your method."
TEXT = "Fictional protocol. Add the two groups of two and four."
SKILL_TEXT = "Synthetic skill. Check each calculation twice."


def workspace():
    # Studio criterion order intentionally differs from the TDB dimension order.
    criteria = [
        {"id": key, "dimension": dim, "text": text, "scoring": "Add", "importance": weight}
        for key, dim, text, weight in [
            ("how", "Method", "Uses addition.", "Low"),
            ("total", "Calculated value", "The expected sum is six.", "High"),
            ("inputs", "Inputs used", "Lists both group sizes.", "Medium"),
        ]
    ]
    q = {
        "id": "q",
        "kind": "derivation_required",
        "prompt": QUESTION,
        "element": "Sample size and power",
        "label": "PRIVATE label",
        "referenceAnswer": "PRIVATE solution",
        "criteria": criteria,
    }
    doc = {"hash": digest([TEXT]), "sections": [{"id": "s", "text": TEXT, "page": "1"}]}
    d = {
        "id": "decision",
        "trialId": "trial",
        "projectId": "project",
        "status": "approved",
        "revision": 3,
        "category": "Sample size",
        "questions": [q],
        "intake": {"promptId": "P-037"},
        "evidence": [{"sectionId": "s", "quote": "two and four"}],
    }
    return {
        "projects": [{"id": "project", "trialIds": ["trial"]}],
        "decisions": [d],
        "trials": [{"id": "trial", "workflowProtocol": doc}],
        "reviews": [{"note": "PRIVATE review"}],
    }


def answer(request, value):
    output = {
        "dimensions": {"inputs_used": "Two and four", "method": "Addition", "calculated_value": value}
    }
    row = {
        "id": "P-037",
        "question": QUESTION,
        "question_type": "derivation_required",
        "design_element": "Sample size and power",
        "output": output,
    }
    return {
        "requestHash": request["requestHash"],
        "output": {"output": [row]},
        "code": f"print({value})",
    }


def judge_reply(packet):
    incorrect = "print(5)" in packet["content"]
    ids = packet["schema"]["$defs"]["_Row"]["properties"]["criterion_id"]["enum"]
    marks = [
        {
            "criterion_id": cid,
            "verdict": "fail" if incorrect and "/calculated-value/" in cid else "pass",
            "rationale": "Compared the answer with the criterion.",
            "evidence": "Two and four" if i == 0 else "",
        }
        for i, cid in enumerate(ids)
    ]
    return {"requestHash": packet["requestHash"], "results": marks}


class HarborRoute(unittest.TestCase):
    def test_local_header_and_invalid_payload(self):
        async def read_payload(request, media_type, limit):
            self.assertEqual((media_type, limit), ("application/json", 10 * 1024**2))
            return await request.body()

        with TemporaryDirectory() as folder:
            app = FastAPI()
            install_harbor(app, read_payload, Mock(), folder)
            with TestClient(app) as client:
                url = "/api/harbor/status"
                self.assertEqual(client.post(url, json={}).status_code, 403)
                client.headers["x-studio-client"] = "local"
                for body in [[], {"id": "../outside"}, {"id": "a" * 32}]:
                    self.assertEqual(client.post(url, json=body).status_code, 422)


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class HarborWorkflow(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        skill = self.root / "synthetic" / "SKILL.md"
        skill.parent.mkdir()
        skill.write_text(SKILL_TEXT, encoding="utf-8")
        self.enterContext(patch("backend.harbor_service.SKILL", skill))
        self.store = Mock()
        self.data = workspace()
        self.store.read.return_value = {"data": self.data}
        self.launcher = Mock(side_effect=self.launch)
        self.service = HarborService(self.root, self.store, launcher=self.launcher)

    def launch(self, path):
        self.process = Mock()
        self.process.poll.return_value = None
        return self.process

    def preview(self):
        self.view = self.service.call("preview", SELECT)
        self.key = self.view["pair"]["id"]
        self.path = self.service.root / self.key
        self.exchange = self.path / "exchange"
        self.confirm = {"id": self.key, "confirm": True}
        self.assertFalse(self.path.exists())

    def start(self):
        self.preview()
        self.service.call("start", self.confirm)
        self.task = read(self.path / "task.json")

    def status(self):
        return self.service.call("status", {"id": self.key})

    def requests(self):
        write(self.exchange / "control-request.json", {"instruction": self.task["instruction"]})
        self.assertNotIn("solvers", self.status())
        write(
            self.exchange / "skill-request.json",
            {"instruction": self.task["instruction"], "skillText": self.task["skillText"]},
        )
        result = self.status()
        self.assertIn("answerDeadline", result)
        solvers = result["solvers"]
        self.assertNotIn("skillText", solvers["control"])
        self.assertEqual(solvers["skill"]["instruction"], solvers["control"]["instruction"])
        self.assertEqual(solvers["skill"]["skillText"], SKILL_TEXT)
        return {"control": answer(solvers["control"], "5"), "skill": answer(solvers["skill"], "6")}

    def deliver(self):
        self.start()
        answers = self.requests()
        view = self.service.call("answer", dict(self.confirm, answers=answers))
        self.assertEqual(view["pair"]["status"], "answered")
        self.assertNotIn("packets", view)
        result = {
            "runId": self.key,
            "harborVersion": VERSION,
            "image": "fictional",
            "imageId": "sha256:" + "a" * 64,
            "taskHash": digest(self.task["instruction"]),
            "skillHash": digest(SKILL_TEXT),
        }
        for arm in ("control", "skill"):
            data = read(self.exchange / f"{arm}-answer.json")
            self.assertEqual(set(data), {"code", "output"})
            result[arm] = {
                "trialId": f"test-{arm}",
                "status": "passed",
                "reward": 1,
                "reason": "",
                "stdout": data["code"],
                "skillHash": digest(SKILL_TEXT) if arm == "skill" else None,
                "codeHash": digest(data["code"]),
                "answerHash": digest(data["output"]),
            }
        return result

    def test_approval_source_and_evidence_required(self):
        d = self.data["decisions"][0]
        doc = self.data["trials"][0]["workflowProtocol"]
        criterion = d["questions"][0]["criteria"][0]
        for target, changes in [
            (d, {"status": "draft"}),
            (d, {"evidence": []}),
            (d["evidence"][0], {"quote": "missing excerpt"}),
            (doc, {"hash": "stale"}),
            (self.data["projects"][0], {"trialIds": []}),
            (criterion, {"scoring": "Deduct"}),
            (criterion, {"id": "inputs"}),
            (criterion, {"text": TEXT}),
            (criterion, {"text": SKILL_TEXT}),
        ]:
            with patch.dict(target, changes), self.assertRaises(ValueError):
                self.preview()
        self.launcher.assert_not_called()

    def test_confirmation_expiry_and_frozen_preview(self):
        self.preview()
        with self.assertRaises(ValueError):
            self.service.call("start", {"id": self.key, "confirm": 1})
        with (
            patch("backend.harbor_service.time.monotonic", return_value=float("inf")),
            self.assertRaises(ValueError),
        ):
            self.service.call("start", self.confirm)
        self.data["decisions"][0]["questions"][0]["criteria"][0]["text"] = "Changed criterion."
        with self.assertRaises(ValueError):
            self.service.call("start", self.confirm)
        self.launcher.assert_not_called()

    def test_only_public_task_and_one_active_process(self):
        self.start()
        self.launcher.assert_called_once_with(self.path)
        self.assertEqual(
            self.task,
            {
                "instruction": self.view["instruction"],
                "skillText": self.view["skillText"],
                "promptId": "P-037",
                "runId": self.key,
            },
        )
        self.assertIn(TEXT, self.task["instruction"])
        for hidden in (
            "PRIVATE",
            "Uses addition.",
            "The expected sum is six.",
            "Lists both group sizes.",
            SKILL_TEXT,
        ):
            self.assertNotIn(hidden, self.task["instruction"])
        with self.assertRaises(ValueError):
            self.service.call("start", self.confirm)
        self.preview()
        with self.assertRaises(ValueError):
            self.service.call("start", self.confirm)
        self.assertEqual(self.launcher.call_count, 1)

    def test_no_half_delivery_or_premature_grade(self):
        self.start()
        answers = self.requests()
        with self.assertRaises(ValueError):
            self.service.call("answer", {"id": self.key, "answers": answers})
        wrong = deepcopy(answers["skill"])
        wrong["output"]["output"][0]["id"] = "P-001"
        for invalid in (wrong, answers["control"], dict(answers["skill"], extra=True)):
            with self.assertRaises(ValueError):
                self.service.call("answer", dict(self.confirm, answers=dict(answers, skill=invalid)))
            self.assertFalse(list(self.exchange.glob("*-answer.json")))
        with self.assertRaises(ValueError):
            self.service.call("grade", dict(self.confirm, replies=[]))
        self.assertEqual(self.status()["pair"]["status"], "prepared")

    def matched_requests(self):
        self.start()
        answers = self.requests()
        # Construct real Studio preview fingerprints for the two public packets.
        # No model is invoked and the mocked plan has no credentials.
        ai = AIService(self.root, env={}, provider_call=Mock(side_effect=AssertionError))
        ai.plan = Mock(current=True)
        ai.plan_models["answer"] = SELECT["model"]
        receipts = {}
        for index, arm in enumerate(("control", "skill")):
            packet = read(self.exchange / f"{arm}-request.json")
            payload = {
                "stage": "single",
                "content": json.dumps(packet, ensure_ascii=False, separators=(",", ":")),
            }
            *_, config, limit, fingerprint = ai._prepare({"operation": "solver", "payload": payload})
            self.assertIsNone(limit)
            receipts[arm] = ai._receipt(config, "solver", fingerprint)
            submission = answers[arm]
            values = submission["output"]["output"][0]["output"]["dimensions"]
            receipts[arm].update(
                status="completed",
                model="resolved-example",
                inputTokens=500 + index,
                outputTokens=50,
                responseHash=single_response_hash({**values, "code": submission["code"]}),
            )
        self.service.recent_calls = lambda: [receipts["skill"], receipts["control"]]
        ids = {arm: item["id"] for arm, item in receipts.items()}
        return {**self.confirm, "answers": answers, "receiptIds": ids}, receipts

    def test_matching_receipts_retain_only_the_two_public_call_summaries(self):
        body, receipts = self.matched_requests()
        pair = self.service.call("answer", body)["pair"]
        self.assertEqual(pair["status"], "answered")
        fields = ("model", "requestedModel", "billing", "requestHash", "inputTokens", "outputTokens")
        expected = {arm: {k: r[k] for k in fields} for arm, r in receipts.items()}
        self.assertEqual(pair["answerReceipts"], expected)
        self.service.recent_calls = None
        self.assertEqual(self.status()["pair"]["answerReceipts"], expected)
        for arm in receipts:
            self.assertEqual(set(read(self.exchange / f"{arm}-answer.json")), {"output", "code"})

    def test_missing_or_swapped_receipts_block_both_deliveries(self):
        body, receipts = self.matched_requests()
        ids = body["receiptIds"]
        for bad in [
            {"control": ids["control"]},
            {**ids, "skill": "expired-id"},
            {**ids, "control": ids["skill"]},
            {"control": ids["skill"], "skill": ids["control"]},
        ]:
            with self.subTest(ids=bad), self.assertRaises(ValueError):
                self.service.call("answer", {**body, "receiptIds": bad})
        for recent in (None, lambda: [receipts["control"]]):
            self.service.recent_calls = recent
            with self.assertRaises(ValueError):
                self.service.call("answer", body)
        self.assertEqual(self.status()["pair"]["status"], "prepared")
        self.assertFalse(list(self.exchange.glob("*-answer.json")))

    def test_matched_call_rejects_edits_to_either_r_code_or_derived_answer(self):
        original, _ = self.matched_requests()
        for arm, field in [("control", "calculated_value"), ("skill", "code")]:
            edited = deepcopy(original)
            submission = edited["answers"][arm]
            if field == "code":
                submission["code"] = "print(8)"
            else:
                submission["output"]["output"][0]["output"]["dimensions"][field] = "8"
            with self.subTest(arm=arm, field=field), self.assertRaises(ValueError):
                self.service.call("answer", edited)
            self.assertFalse(list(self.exchange.glob("*-answer.json")))
        self.assertEqual(self.service.call("answer", original)["pair"]["status"], "answered")

    def test_mismatched_provider_or_model_receipts_cannot_claim_a_matched_run(self):
        body, receipts = self.matched_requests()
        for field, value in [
            ("model", "different-resolved-model"),
            ("requestedModel", "different-requested-model"),
            ("status", "failed"),
            ("operation", "judge"),
            ("billing", "openai"),
            ("host", "example.invalid"),
            ("requestHash", "0" * 64),
            ("responseHash", "1" * 64),
        ]:
            with self.subTest(field=field), patch.dict(receipts["skill"], {field: value}):
                with self.assertRaises(ValueError):
                    self.service.call("answer", body)
                self.assertFalse(list(self.exchange.glob("*-answer.json")))
                self.assertNotIn("answerReceipts", self.status()["pair"])

    def test_real_tdb_scores_follow_blind_packets_and_original_criterion_ids(self):
        from trialdesignbench import scoring

        result = self.deliver()
        write(self.path / "result.json", result)
        view = self.status()
        self.assertEqual(view["pair"]["status"], "replayed")
        self.assertEqual(len(view["packets"]), 2)
        for packet in view["packets"]:
            self.assertIn("The expected sum is six.", packet["content"])
            self.assertNotIn("PRIVATE", json.dumps(packet))
            self.assertNotIn(SKILL_TEXT, json.dumps(packet))
            self.assertNotEqual("print(5)" in packet["content"], "print(6)" in packet["content"])
        replies = [judge_reply(packet) for packet in reversed(view["packets"])]
        with self.assertRaises(ValueError):
            self.service.call("grade", {"id": self.key, "replies": replies})
        with self.assertRaises(ValueError):
            self.service.call("grade", dict(self.confirm, replies=[replies[0]] * 2))
        with patch.object(scoring, "score_question", wraps=scoring.score_question) as native:
            scored = self.service.call("grade", dict(self.confirm, replies=replies))
        # Native v2 additionally scores each of the three dimensions for both answers.
        self.assertEqual(native.call_count, 8 if scoring.SCORING_VERSION == "2" else 2)
        pair = scored["pair"]
        self.assertEqual(pair["status"], "scored")
        scores = pair["scores"]
        self.assertEqual((scores["control"]["mean"], scores["skill"]["mean"]), (0.5, 1))
        self.assertEqual(pair["replay"]["control"]["reward"], 1)
        self.assertEqual(
            [(row["criterionId"], row["verdict"]) for row in scores["control"]["criteria"]],
            [("inputs", "pass"), ("how", "pass"), ("total", "fail")],
        )
        self.service = HarborService(self.root, self.store, launcher=self.launcher)
        self.assertEqual(self.status(), {"pair": pair})
        saved = deepcopy(self.data)
        saved["projects"][0]["harborPairs"] = [pair]
        validate_harbor_history(self.service.root, self.data, saved)
        forged = deepcopy(saved)
        forged["projects"][0]["harborPairs"][0]["scores"]["control"]["mean"] = 1
        for old, new in [(self.data, forged), (saved, forged), (saved, self.data)]:
            with self.assertRaises(ValueError):
                validate_harbor_history(self.service.root, old, new)
        with self.assertRaises(ValueError):
            self.service.call("grade", dict(self.confirm, replies=replies))

    def test_replay_identity_and_execution_gate(self):
        for arm, change in [
            (None, {"runId": "0" * 32}),
            (None, {"taskHash": "stale"}),
            ("skill", {"trialId": "test-control"}),
            ("control", {"skillHash": "unexpected"}),
            ("skill", {"codeHash": "changed"}),
            ("control", {"answerHash": "changed"}),
            ("control", {"stdout": ""}),
            ("control", {"reward": True}),
            ("skill", {"trialId": None}),
            ("control", {"reward": 0, "status": "failed"}),
        ]:
            with self.subTest(arm=arm, change=change):
                result = self.deliver()
                (result[arm] if arm else result).update(change)
                write(self.path / "result.json", result)
                self.process.poll.return_value = 0
                view = self.status()
                self.assertEqual(view["pair"]["status"], "failed")
                self.assertNotIn("packets", view)

    def test_corrupt_files_and_process_errors_stop_polling(self):
        for scenario in ("bad request", "bad result", "non-object", "launch error", "process exit"):
            with self.subTest(scenario=scenario):
                self.launcher.side_effect = (
                    OSError("example") if scenario == "launch error" else self.launch
                )
                self.start()
                if scenario == "bad request":
                    write(self.exchange / "control-request.json", {"instruction": "wrong task"})
                    write(self.exchange / "skill-request.json", {})
                if scenario == "bad result":
                    (self.path / "result.json").write_bytes(b"{broken")
                if scenario == "non-object":
                    (self.path / "result.json").write_bytes(b"[]")
                if scenario == "process exit":
                    self.process.poll.return_value = 1
                view = self.status()
                self.assertEqual(view["pair"]["status"], "failed")
                self.assertEqual(view, self.status())
                if scenario != "launch error":
                    self.process.poll.return_value = 1
