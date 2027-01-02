"""Exercise comparison tickets and revision boundaries through the local API offline."""
from importlib.util import find_spec
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.paper.store import digest

if __package__:
    from . import serve_paper_fixture as fixture
else:
    import serve_paper_fixture as fixture


ITEM = "L-001"
PLAN = dict(itemId=ITEM, owner="SME", keys=["C001"], models=["strong-a", "strong-b"])
FREEZE = dict(owner="SME", confirm=True)


class PaperComparisonAPI(unittest.TestCase):
    def setUp(self):
        storage = Path(self.enterContext(TemporaryDirectory()))
        with patch.dict(os.environ, {
            "STUDIO_DATA_DIR": str(storage), "STUDIO_PAPERS": "1", "OPENAI_API_KEY": "fictional-key-local-only",
            "STUDIO_AI_ANSWER_MODEL": "regular-solver", "STUDIO_AI_JUDGE_MODEL": "regular-judge",
        }, clear=True):
            from backend.app import create_app
            app = create_app(storage=storage)
        self.calls, self.mismatch = [], False
        self.ai = app.state.ai
        self.ai.call = self.provider
        self.enterContext(patch("backend.app.load_seed", fixture.seed))
        self.client = self.enterContext(TestClient(app, base_url="http://127.0.0.1:8940",
                                                   headers={"x-studio-client": "local"}))
        data = self.client.get("/api/state").json()["data"]
        trial, decision = data["trials"][0], data["decisions"][0]
        self.base = "/api/papers"
        created = self.post("", dict(project=data["projects"][0]["id"], trial=trial["id"],
                                     owner="SME", protocolHash=trial["workflowProtocol"]["hash"],
                                     selected=[[decision["id"], decision["questions"][0]["id"]]]))
        self.base += "/" + created["id"]

    def provider(self, config, system, content, schema, _limit):
        self.calls.append((config.model, system, content, schema))
        q, = json.loads(content)["questions"]
        if "answer" not in q:
            answer = "No, exclude day 30." if config.model.startswith("strong-b") else "Yes, include day 30."
            result = dict(answers=[dict(id=q["id"], answer=answer, code="")])
        else:
            # This fixture's first criterion credits inclusion, but its second contradicts it.
            include = q["answer"].startswith("Yes")
            result = dict(verdicts=[dict(id=c["id"], verdict="pass" if (i == 0) == include else "fail",
                                         rationale="Checked the synthetic boundary.")
                                    for i, c in enumerate(q["criteria"])])
        model = "strong-b-v2" if self.mismatch and config.model == "strong-b" else config.model
        return dict(model=model, inputTokens=15, outputTokens=8, value=result)

    def post(self, suffix, body, expected=200):
        response = self.client.post(self.base + suffix, json=body)
        self.assertEqual(response.status_code, expected, response.text[:400])
        return response.json()

    def view(self):
        response = self.client.get(self.base)
        self.assertEqual(response.status_code, 200, response.text[:400])
        return response.json()

    def lock(self, **changes):
        self.post("/screen", {**PLAN, **changes})
        return self.view()["screens"][ITEM]["id"]

    def run_preview(self, stage, preview=None, expected="completed"):
        preview = preview or self.post("/preview", stage)
        before = len(self.calls)
        run = self.post("/runs", dict(stage, ticket=preview["ticket"], confirm=True))
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            status = self.client.get("/api/paper-runs/" + run["runId"]).json()
            if status["status"] != "running":
                break
            time.sleep(.01)
        self.assertEqual(status["status"], expected, status)
        for actual, shown in zip(self.calls[before:], preview["requests"], strict=True):
            self.assertEqual(actual, (shown["model"], shown["system"], shown["content"], shown["schema"]))
        return status

    @unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TDB scorer")
    def test_blind_batches_grade_independently_and_leave_the_paper_and_freeze_rules_intact(self):
        for stage in ("answer", "judge"):
            self.run_preview(dict(stage=stage, ids=[ITEM]))
        regular = self.view()
        self.assertEqual(regular["score"]["mean"], .75)
        screen_id = self.lock()
        answer = dict(stage="screen_answer", ids=[ITEM], screenId=screen_id)
        grade = dict(answer, stage="screen_judge")
        note = dict(itemId=ITEM, screenId=screen_id, owner="SME", note="Investigate conflicting checks.")
        self.post("/screen/decision", note, 409)
        blind = self.post("/preview", answer)
        first, second = blind["requests"]
        self.assertEqual([first["model"], second["model"]], PLAN["models"])
        self.assertEqual(first["content"], second["content"])
        self.assertEqual(first["content"], self.calls[0][2])
        self.assertNotIn(fixture.WRONG, first["content"])
        self.post("/runs", dict(answer, ticket=blind["ticket"], confirm=False), 422)
        self.assertEqual(len(self.calls), 2)
        self.run_preview(answer, blind)
        self.post("/preview", answer, 409)
        judging = self.post("/preview", grade)
        requests = judging["requests"]
        self.assertEqual([r["model"] for r in requests], ["regular-judge"] * 2)
        a, b = [json.loads(r["content"])["questions"][0] for r in requests]
        self.assertEqual(a["criteria"], b["criteria"])
        self.assertNotEqual(a["answer"], b["answer"])
        for shown, other in zip(requests, (b, a), strict=True):
            packet = json.loads(shown["content"])
            self.assertEqual(set(packet), {"questions"})
            only, = packet["questions"]
            self.assertEqual(set(only), {"id", "prompt", "answer", "code", "criteria"})
            self.assertTrue(all(set(c) == {"id", "text", "dimension"} for c in only["criteria"]))
            self.assertNotIn("strong-", shown["content"])
            self.assertNotIn(other["answer"], shown["content"])
        self.run_preview(grade, judging)
        self.post("/screen/decision", note)
        reviewed = self.view()
        screen = reviewed["screens"][ITEM]
        self.assertEqual(screen["status"], "compare")
        self.assertEqual(screen["decision"]["note"], note["note"])
        self.assertEqual([e["score"] for e in screen["entries"]], [.75, .25])
        self.assertEqual([e["conclusion"]["status"] for e in screen["entries"]], ["pass", "fail"])
        self.assertEqual(regular["reviews"], reviewed["reviews"])
        self.assertEqual(regular["score"], reviewed["score"])
        self.assertEqual(self.ai.models["answer"], "regular-solver")
        self.assertEqual(self.ai.count, 6)
        self.post("/freeze", FREEZE, 422)
        self.post("/decision", dict(itemId=ITEM, owner="SME", note="Accept the baseline for the exercise.",
                                    gradeId=regular["reviews"][ITEM]["grade"]["receipt"]["id"]))
        self.post("/freeze", FREEZE)
        self.post("/screen/decision", note, 409)
        self.post("/screen", dict(PLAN, screenId=screen_id), 409)
        self.post("/preview", answer, 409)
        with patch("backend.paper.screen.screen_models", side_effect=AssertionError):
            self.assertEqual(self.view()["screens"][ITEM], screen)
        items = regular["edition"]["items"]
        items[0]["criteria"][1]["text"] = fixture.FIX
        child = self.post("/revise", dict(items=items, sapIds=[], owner="SME", note="Correct the boundary."))
        self.base = "/api/papers/" + child["id"]
        self.assertEqual(self.view()["screens"], {})
        self.post("/preview", answer, 409)

    @unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TDB scorer")
    def test_legacy_comparison_preserves_answers_judgments_and_note_without_scoring(self):
        for stage in ("answer", "judge"):
            self.run_preview(dict(stage=stage, ids=[ITEM]))
        screen_id = self.lock()
        for stage in ("screen_answer", "screen_judge"):
            self.run_preview(dict(stage=stage, ids=[ITEM], screenId=screen_id))
        self.post("/screen/decision", dict(itemId=ITEM, screenId=screen_id, owner="SME",
                                           note="Check both explanations."))
        before = self.view()
        ordinary = before["reviews"][ITEM]
        self.post("/decision", dict(itemId=ITEM, owner="SME", note="Reviewed baseline.",
                                    gradeId=ordinary["grade"]["receipt"]["id"]))
        edition = before["edition"]
        manifest = [dict(itemId=ITEM, revision=digest(edition["items"][0]),
                         answer=ordinary["answer"]["receipt"]["id"], grade=ordinary["grade"]["receipt"]["id"])]
        db = self.client.app.state.papers.db
        db.record(edition["id"], dict(type="freeze", owner="SME", manifest=manifest))
        original = db.path.read_bytes()
        with (patch("backend.paper.screen.screen_models", side_effect=AssertionError),
              patch("backend.paper.screen.reduced_marks", side_effect=AssertionError),
              patch("backend.paper.api.grade_summary", side_effect=AssertionError)):
            archived = self.view()
        self.assertIsNone(archived["score"])
        expected = before["screens"][ITEM]
        expected["status"] = "legacy"
        for entry in expected["entries"]:
            for field in ("marks", "score", "conclusion"):
                del entry[field]
        self.assertEqual(archived["screens"][ITEM], expected)
        self.assertEqual(db.path.read_bytes(), original)
        self.assertEqual(len(self.calls), 6)

    def test_plan_batch_checks_the_whole_catalog_and_keeps_role_defaults(self):
        ai, plan = self.ai, self.ai.plan
        plan.current = {"id": "synthetic"}
        plan.credentials = dict(scopes=["resource.invoke", "chatgpt.tokens.use.direct"],
                                access_token="mock-only", expires_at=int(time.time()) + 3600)
        plan.models = [dict(slug=m) for m in [*PLAN["models"], "regular-judge"]]
        ai.plan_models.update(answer="regular-judge", judge="regular-judge")
        defaults = ai.plan_models.copy()

        def reply(token, model, system, content, schema):
            self.assertEqual(token, "mock-only")
            return self.provider(SimpleNamespace(model=model), system, content, schema, None)

        plan.call = reply
        ai.call = self.fail
        body = dict(stage="screen_answer", ids=[ITEM], screenId=self.lock())
        preview = self.post("/preview", body)
        hidden = plan.models.pop(1)
        self.post("/runs", dict(body, confirm=True, ticket=preview["ticket"]), 409)
        self.assertEqual(ai.count, 0)
        plan.models.append(hidden)
        self.run_preview(body)
        self.run_preview(dict(body, stage="screen_judge"))
        self.assertEqual([c[0] for c in self.calls], [*PLAN["models"], "regular-judge", "regular-judge"])
        self.assertEqual(ai.plan_models, defaults)
        self.assertNotIn("mock-only", json.dumps(self.view()))

    def test_aliased_reply_preserves_first_answer_and_stale_previews_cannot_authorize_a_retry(self):
        original = self.lock()
        answer = dict(stage="screen_answer", ids=[ITEM], screenId=original)
        stale = self.post("/preview", answer)["ticket"]
        self.mismatch = True
        failed = self.run_preview(answer, expected="failed")
        self.assertEqual(failed["completed"], 1)
        self.assertEqual(failed["items"][1]["receipt"]["model"], "strong-b-v2")
        partial = self.view()["screens"][ITEM]
        first = partial["entries"][0]["answer"]
        self.assertNotIn("answer", partial["entries"][1])
        with patch.object(self.ai, "url", "https://other.invalid/v1"):
            self.post("/preview", answer, 409)
        self.post("/preview", dict(answer, slot=True), 422)
        self.post("/runs", dict(answer, ticket=stale, confirm=True), 409)
        old = self.post("/preview", answer)
        self.assertEqual(old["count"], 1)
        self.post("/screen", dict(PLAN, screenId=original, models=["substitute", "strong-b-v2"]), 409)
        corrected = self.lock(screenId=original, models=["strong-a", "strong-b-v2"])
        self.post("/runs", dict(answer, ticket=old["ticket"], confirm=True), 409)
        answer["screenId"] = corrected
        self.post("/runs", dict(answer, ticket=old["ticket"], confirm=True), 409)
        self.assertEqual(len(self.calls), 2)
        retry = self.post("/preview", answer)
        self.assertEqual([r["model"] for r in retry["requests"]], ["strong-b-v2"])
        self.run_preview(answer, retry)
        self.assertEqual(self.view()["screens"][ITEM]["entries"][0]["answer"], first)
        self.run_preview(dict(answer, stage="screen_judge", slot=0))
        self.ai.models["judge"] = "other-judge"
        self.run_preview(dict(answer, stage="screen_judge"))
        self.assertEqual([r[0] for r in self.calls], ["strong-a", "strong-b", "strong-b-v2",
                                                    "regular-judge", "regular-judge"])
        self.assertEqual(self.view()["screens"][ITEM]["status"], "compare")
        self.assertIsNone(self.view()["score"])
