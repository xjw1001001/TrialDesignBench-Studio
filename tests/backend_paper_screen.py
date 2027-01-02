"""Private difficulty comparisons use synthetic documents, models and results only."""
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from uuid import uuid4

from fastapi import HTTPException
from pydantic import ValidationError

from backend.ai_service import AIService
from backend.paper import screen
from backend.paper.api import Stage, Workbench
from backend.paper.store import Papers, encode
from backend.scoring_policy import channel


class ScreenTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        db = SimpleNamespace(path=folder / "test.sqlite3")
        self.ai = AIService(folder, env={"OPENAI_API_KEY": "fictional-token-for-this-test"},
                            provider_call=self.fail)
        self.wb = Workbench(db, self.ai, folder)
        self.results = []
        self.wb.jobs.results = lambda version: self.results if version == self.v["id"] else []
        docs = {"Protocol": "A fictional diary is collected on days 2 to 6.", "SAP": "Hidden appendix."}
        sources = {role: self.wb.db.document("project", "trial", role, {"pages": [text]})
                   for role, text in docs.items()}
        self.item = dict(id="N-05", prompt="Can a diary be collected on day six?",
                         evidence=[dict(doc="Protocol", page=1, quote=docs["Protocol"])],
                         referenceAnswer="Private reference.", rule="Private boundary rule.",
                         criteria=[
                             dict(id="decisive", dimension="", text="Private conclusion.", importance="High",
                                  checks=["Cites day six.", "Says it is eligible."]),
                             dict(id="extra", dimension="", text="Explains the range.", importance="Low", checks=[]),
                         ])
        self.contents = dict(items=[self.item], sources=sources, sapIds=[], carried=[], topics=[])
        if channel() == "2":
            self.contents["scoreChannel"] = "2"
        self.v = self.wb.db.append("project", "trial", "author", "draft", self.contents)
        self.plan = dict(itemId="N-05", owner="reviewer", models=["model-a", "model-b"], keys=["decisive"])

    def view(self):
        return self.wb.view(self.v)["screens"]["N-05"]

    def lock(self, **updates):
        body = screen.ScreenPlan(**{**self.plan, **updates})
        self.assertEqual(screen.lock(self.wb, self.v, body), {"ok": True})
        return self.view()["id"]

    def decide(self, plan_id):
        return screen.decide(self.wb, self.v, screen.ScreenDecision(
            owner="SME", itemId="N-05", screenId=plan_id, note="Inspect the boundary case."))

    def request(self, op, slot, **updates):
        body = dict(ids=["N-05"], screenId=self.view()["id"], stage="screen_" + op, slot=slot)
        calls, _ = self.wb.requests(self.v, Stage(**{**body, **updates}))
        call, = calls
        return call

    def finish(self, slot, verdicts=None):
        key, op, payload, model = self.request("judge" if verdicts else "answer", slot)
        model = model or "first-judge"
        receipt = dict(model=model, requestedModel=model, id=uuid4().hex, billing="openai", host="api.openai.com")
        if verdicts:
            value = dict(verdicts=[dict(id=c["id"], verdict=verdict, rationale="Fictional assessment.")
                                   for c, verdict in zip(payload["questions"][0]["criteria"], verdicts, strict=True)])
        else:
            value = dict(answers=[dict(id="P-001", answer="Answer " + str(slot), code="")])
        self.results.append(dict(stage="screen_" + op, key=key, receipt=receipt, value=value))

    def test_plan_requires_distinct_available_model_ids_and_private_high_criteria(self):
        for update in [dict(models=["model-a", "MODEL-A"]), dict(models=["sk-secret", "model-b"]),
                       dict(models=["model-a", "fictional-token-for-this-test"]), dict(keys=["extra"]),
                       dict(keys=["decisive", "decisive"]), dict(keys=["unknown"]), dict(itemId="N-06"),
                       dict(screenId="stale")]:
            with self.subTest(update=update), self.assertRaises(HTTPException):
                self.lock(**update)
        for update in [dict(models=["model-a"]), dict(keys=[]), dict(gradeId="foreign")]:
            with self.subTest(update=update), self.assertRaises(ValidationError):
                self.lock(**update)
        self.ai.plan.current = {"id": "offline"}
        self.ai.plan.models = [{"slug": "model-a"}]
        with self.assertRaises(HTTPException):
            self.lock()
        self.ai.plan.models.append({"slug": "model-b"})
        self.lock()

    def test_packets_are_blind_and_slots_cannot_repeat_or_replace_successes(self):
        prior = self.lock()
        _, op, public, model = self.request("answer", 0)
        self.assertEqual((op, model), ("answer", "model-a"))
        self.assertEqual(self.request("answer", 1)[2], public)
        self.assertIn("fictional diary", public["instruction"])
        self.assertEqual(public["questions"], [dict(id="P-001", prompt=self.item["prompt"])])
        for secret in ["Hidden appendix", "Private", "decisive", "reviewer", "model-", "day six."]:
            self.assertNotIn(secret, encode(public))
        for update in [dict(screenId="stale"), dict(fresh=True), dict(feedback="extra"), dict(counts=[1])]:
            with self.subTest(update=update), self.assertRaises(HTTPException):
                self.request("answer", 0, **update)
        with self.assertRaises(HTTPException):
            self.request("judge", 0)
        self.finish(0)
        _, op, private, _ = self.request("judge", 0)
        self.assertEqual(op, "judge")
        self.assertIn("Cites day six.", encode(private))
        for secret in ["decisive", "model-", "Private reference", "reviewer", "Hidden appendix"]:
            self.assertNotIn(secret, encode(private))
        self.finish(0, ["pass"] * 3)
        with self.assertRaises(HTTPException):
            self.decide(prior)
        with self.assertRaises(HTTPException):
            self.lock(screenId=prior, models=["replacement", "model-b"])
        with self.assertRaises(HTTPException):
            self.lock(models=["model-a", "replacement"])
        updated = self.lock(screenId=prior, models=["model-a", "replacement"])
        self.assertNotEqual(updated, prior)
        with self.assertRaises(HTTPException):
            self.request("answer", 1, screenId=prior)
        for op in ("answer", "judge"):
            with self.subTest(op=op), self.assertRaises(HTTPException):
                self.request(op, 0)
        self.assertEqual(self.request("answer", 1)[-1], "replacement")
        self.finish(1)
        self.assertEqual(self.request("judge", 1)[-1], "first-judge")
        self.finish(1, ["fail", "pass", "pass"])
        self.assertEqual(self.view()["status"], "compare")
        with self.assertRaises(HTTPException):
            self.decide(prior)
        self.decide(updated)
        self.assertEqual(self.view()["decision"]["owner"], "SME")
        self.assertEqual(len([e for e in Papers(self.wb.db.path).events(self.v["id"]) if e["type"] == "screen"]), 2)

    def test_first_results_only_and_no_transfer_to_paper_or_new_editions(self):
        self.lock()
        self.finish(0)
        answer, = self.results
        self.results.insert(0, dict(answer, stage="answer", value={}))
        self.results.append(dict(answer, value={}))
        self.assertEqual(self.view()["entries"][0]["answer"], answer)
        self.finish(0, ["fail", "pass", "pass"])
        grade = self.results[-1]
        self.results.insert(0, dict(grade, stage="judge", value={}))
        self.results.append(dict(grade, value={}))
        self.assertEqual(self.view()["entries"][0]["grade"], grade)
        self.assertEqual(self.view()["status"], "pending")
        self.assertEqual(self.wb.view(self.v)["reviews"], {"N-05": {}})
        self.assertIsNone(self.wb.view(self.v)["score"])
        child = self.wb.db.append("project", "trial", "author", "revision", self.contents, self.v)
        self.assertEqual(self.wb.view(child)["screens"], {})
        self.wb.db.record(self.v["id"], {"type": "freeze"})
        with self.assertRaises(HTTPException):
            self.request("answer", 1)

    def test_outcomes_use_formal_weights_once_and_flag_unclear_split_checks(self):
        self.lock()
        self.finish(0)
        self.finish(1)
        passes = ["pass"] * 3
        miss = ["pass", "fail", "pass"]
        for first, second, status, score in [
            (passes, passes, "revise", 1),
            (["pass", "pass", "fail"], passes, "check_partial", 0.75),
            (miss, passes, "compare", 0.25),
            (miss, miss, "verify_misses", 0.25),
            (["unclear", "fail", "pass"], miss, "check_judging", 0.25),
        ]:
            with self.subTest(status=status):
                del self.results[2:]
                self.finish(0, first)
                self.finish(1, second)
                self.assertEqual(self.view()["status"], status)
                self.assertEqual(self.view()["entries"][0]["score"], score)
                self.assertEqual(self.view()["entries"][0]["conclusion"]["total"], 1)
