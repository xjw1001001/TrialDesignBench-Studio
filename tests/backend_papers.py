"""End-to-end paper tests. Every source, model output and credential here is fictional."""

from copy import deepcopy
from functools import partial
from hashlib import sha256
from importlib.util import find_spec
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

from backend import ai_provider
from scripts import dev

KEY = "fictional-paper-server-secret"
AUTHOR = "Fictional author"
REVIEWER = "Fictional peer"
BASELINE = "a" * 64
IDS = ["P-007", "P-008"]
CHOICES = [["window", "q-window"], ["tie", "q-tie"]]
NOTE = "Reviewer-only note about the boundary."
SAP = "Fictional SAP appendix. Visit data may be assessed on the upper boundary."
SEAL = dict(owner=AUTHOR, confirm=True)
NEEDS_TDB = unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TDB scorer")


def seed(root):
    workspace = dev.synthetic_workspace()
    trials = workspace.pop("trials")
    pages = [s["text"] for s in trials[0]["sections"]]
    digest = sha256(json.dumps(pages, separators=(",", ":")).encode()).hexdigest()
    sections = []
    for i, decision in enumerate(workspace["decisions"], 1):
        section_id = f"protocol:{digest}:p{i}"
        sections.append(dict(id=section_id, section=str(i), page=str(i), title="Protocol", text=pages[i - 1]))
        decision["evidence"][0]["sectionId"] = section_id
        decision["intake"] = dict(hash=BASELINE, promptId=IDS[i - 1])
    trials[0]["workflowProtocol"] = dict(name="Protocol", url="", hash=digest, sections=sections)
    (root / "data").mkdir()
    (root / "data" / "seed.json").write_text(json.dumps(workspace), encoding="utf-8")
    (root / "data" / "trials.json").write_text(json.dumps(trials), encoding="utf-8")
    return digest, pages


class PaperAPI(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.digest, self.pages = seed(self.root)
        self.sent = []
        self.author_reply = None
        self.client = self.open_client()
        self.initial = self.get("/api/state")

    def open_client(self):
        storage = self.root / "state"
        with patch.dict(os.environ, {
            "STUDIO_DATA_DIR": str(storage), "OPENAI_API_KEY": KEY,
            "STUDIO_AI_ANSWER_MODEL": "fixture-solver", "STUDIO_AI_JUDGE_MODEL": "fixture-judge",
            "STUDIO_AI_AUTHOR_MODEL": "fixture-author",
        }, clear=True):
            from backend.app import create_app
            app = create_app(self.root, storage)
        app.state.ai.call = partial(ai_provider.complete, transport=httpx.MockTransport(self.provider))
        return self.enterContext(TestClient(app, base_url="http://127.0.0.1:8765",
                                            headers={"x-studio-client": "local"}))

    def provider(self, request):
        body = json.loads(request.content)
        self.sent.append(body)
        value = self.author_reply
        if body["model"] == "fixture-solver":
            item = json.loads(body["input"])["questions"][0]
            text = "Yes, day 30 is eligible." if "day 30" in item["prompt"] else "Choose day 29 in the tie."
            value = dict(answers=[dict(id=item["id"], answer=text, code="")])
        elif body["model"] == "fixture-judge":
            row = json.loads(body["input"])["questions"][0]
            value = dict(verdicts=[
                dict(id=c["id"], verdict="fail" if "upper bound is inclusive" in c["text"] else "pass",
                     rationale="Fictional statement checked against this criterion.")
                for c in row["criteria"]
            ])
        message = dict(type="message", content=[dict(type="output_text", text=json.dumps(value))])
        return httpx.Response(200, json=dict(model=body["model"], status="completed", output=[message]))

    def get(self, path):
        res = self.client.get(path)
        self.assertEqual(res.status_code, 200, res.text[:500])
        self.assertNotIn(KEY, res.text)
        return res.json()

    def post(self, path, payload, status=200):
        res = self.client.post("/api/papers" + path, json=payload)
        self.assertEqual(res.status_code, status, res.text[:500])
        self.assertNotIn(KEY, res.text)
        return res.json()

    def create(self, **changes):
        body = dict(project=dev.PROJECT, trial=dev.TRIAL, owner=AUTHOR, protocolHash=self.digest,
                    selected=CHOICES, baseline=BASELINE)
        return self.post("", {**body, **changes})["id"]

    def view(self, version):
        return self.get("/api/papers/" + version)

    def revise(self, version, items, status=200, **changes):
        request = dict(items=items, note=NOTE, owner=AUTHOR, sapIds=[])
        reply = self.post(f"/{version}/revise", {**request, **changes}, status)
        return reply.get("id")

    def trial(self, version, stage, ids=None, count=1, **options):
        request = dict(stage=stage, ids=ids or [], **options)
        preview = self.post(f"/{version}/preview", request)
        self.assertEqual(preview["count"], count)
        start = self.post(f"/{version}/runs", dict(request, ticket=preview["ticket"], confirm=True))
        end = time.monotonic() + 6
        while time.monotonic() < end:
            status = self.get("/api/paper-runs/" + start["runId"])
            if status["status"] != "running":
                break
            time.sleep(.01)
        self.assertEqual(status["status"], "completed", status)
        self.assertEqual(status["completed"], count)
        for actual, shown in zip(self.sent[-count:], preview["requests"], strict=True):
            self.assertEqual(actual["input"], shown["content"])
            self.assertEqual(actual["instructions"], shown["system"])
            self.assertEqual(actual["model"], shown["model"])
            self.assertEqual(actual["text"]["format"]["schema"], shown["schema"])
            self.assertFalse(actual["store"])
            self.assertFalse(set(actual) & {"tools", "conversation", "previous_response_id"})
        return self.view(version)

    def test_only_authorized_fields_reach_each_role(self):
        v = self.create()
        items = self.view(v)["edition"]["items"]
        request = dict(stage="answer", ids=IDS)
        for extraneous in ("instruction", "rubric", "payload", "model"):
            self.post(f"/{v}/preview", {**request, extraneous: NOTE}, 422)
        self.post(f"/{v}/preview", dict(stage="judge", ids=IDS), 422)
        preview = self.post(f"/{v}/preview", request)
        start = dict(request, ticket=preview["ticket"], confirm=True)
        self.post(f"/{v}/runs", dict(start, instruction=NOTE), 422)
        self.post(f"/{v}/runs", dict(start, confirm=False), 422)
        self.post(f"/{v}/runs", dict(start, ids=IDS[:1]), 409)
        self.assertFalse(self.sent)
        state = self.trial(v, "answer", IDS, 2, feedback=NOTE)
        for item, body in zip(items, self.sent, strict=True):
            self.assertEqual(body["model"], "fixture-solver")
            content = json.loads(body["input"])
            self.assertEqual(set(content), {"questions", "instruction"})
            self.assertEqual(content["questions"], [dict(id="P-001", prompt=item["prompt"])])
            for page in self.pages:
                self.assertIn(page, content["instruction"])
            for hidden in (item["rule"], item["referenceAnswer"], item["label"], NOTE,
                           *[c["text"] for row in items for c in row["criteria"]]):
                self.assertNotIn(hidden, json.dumps(body))
        self.trial(v, "judge", IDS, 2)
        for item, body in zip(items, self.sent[-2:], strict=True):
            self.assertEqual(body["model"], "fixture-judge")
            content = json.loads(body["input"])
            self.assertEqual(set(content), {"questions"})
            self.assertEqual(len(content["questions"]), 1)
            row = content["questions"][0]
            self.assertEqual(set(row), {"id", "prompt", "answer", "code", "criteria"})
            self.assertEqual(row["answer"], state["reviews"][item["id"]]["answer"]["value"]["answers"][0]["answer"])
            self.assertTrue(all(set(c) == {"id", "text", "dimension"} for c in row["criteria"]))
            for hidden in (item["referenceAnswer"], item["rule"], NOTE, "fixture-solver"):
                self.assertNotIn(hidden, json.dumps(body))
        changed = deepcopy(items)
        changed[1]["prompt"] += " " + items[0]["referenceAnswer"]
        self.revise(v, changed, 422)
        # Removing the source of the private text in the same edit must not bypass the guard.
        self.revise(v, changed[1:], 422)
        fabricated = deepcopy(items)
        fabricated[1]["evidence"][0]["quote"] = "The study never says this."
        self.revise(v, fabricated, 422)
        self.assertEqual(len(self.sent), 4)

    @NEEDS_TDB
    def test_failed_grade_review_freeze_regrade_reanswer_and_restart(self):
        v1 = self.create()
        self.post(f"/{v1}/freeze", SEAL, 422)
        self.trial(v1, "answer", IDS, 2)
        state = self.trial(v1, "judge", IDS, 2)
        self.assertEqual(state["score"]["mean"], .875)
        disputed, control = (state["reviews"][k] for k in IDS)
        self.assertEqual(disputed["score"], .75)
        self.assertEqual(disputed["marks"]["C002"]["verdict"], "fail")
        self.post(f"/{v1}/freeze", SEAL, 422)
        choice = dict(itemId=IDS[0], owner=REVIEWER, gradeId=disputed["grade"]["receipt"]["id"],
                      criterion="C002", note=NOTE)
        self.post(f"/{v1}/decision", dict(choice, gradeId="other"), 409)
        self.post(f"/{v1}/decision", choice)
        self.post(f"/{v1}/freeze", SEAL)
        sealed = self.view(v1)
        self.assertTrue(sealed["frozen"])
        self.assertEqual([e["type"] for e in sealed["events"]], ["request", "request", "decision", "freeze"])
        self.assertEqual(sealed["events"][-1]["manifest"][0]["grade"], choice["gradeId"])
        self.post(f"/{v1}/preview", dict(stage="answer", ids=IDS, fresh=True), 409)
        self.post(f"/{v1}/decision", choice, 409)
        self.post(f"/{v1}/freeze", SEAL, 409)

        items = state["edition"]["items"]
        items[0]["criteria"][1]["text"] = "Specifies day 30 as eligible."
        v2 = self.revise(v1, items)
        self.revise(v1, items, 409)
        old = self.view(v2)
        self.assertEqual(old["reviews"][IDS[0]], {"answer": disputed["answer"]})
        self.assertEqual(old["reviews"][IDS[1]], control)
        self.assertIsNone(old["score"]["mean"])
        self.post(f"/{v2}/preview", dict(stage="answer", ids=IDS), 409)
        updated = self.trial(v2, "judge", IDS)
        self.assertEqual(len(self.sent), 5)
        self.assertEqual(updated["score"]["mean"], 1)
        self.assertNotEqual(updated["reviews"][IDS[0]]["grade"]["receipt"]["id"], choice["gradeId"])
        self.assertNotIn("decision", updated["reviews"][IDS[0]])

        items[1]["prompt"] += " Explain the tie rule."
        v3 = self.revise(v2, items)
        current = self.view(v3)
        self.assertEqual(current["reviews"][IDS[0]], updated["reviews"][IDS[0]])
        self.assertEqual(current["reviews"][IDS[1]], {})
        answered = self.trial(v3, "answer", IDS)
        self.assertNotEqual(answered["reviews"][IDS[1]]["answer"], control["answer"])
        self.trial(v3, "judge", IDS)
        self.post(f"/{v3}/freeze", SEAL)
        self.assertEqual(len(self.sent), 7)
        self.client = self.open_client()
        listing = self.get(f"/api/papers?project={dev.PROJECT}&trial={dev.TRIAL}")
        self.assertEqual([r["id"] for r in listing], [v3, v2, v1])
        self.assertEqual([r["parent"] for r in listing], [v2, v1, None])
        self.assertEqual(self.view(v1), sealed)
        self.assertTrue(self.view(v3)["frozen"])
        self.assertEqual(self.get("/api/state"), self.initial)

    @NEEDS_TDB
    def test_review_is_bound_to_the_exact_finding_and_survives_unrelated_revisions(self):
        v1 = self.create()
        self.trial(v1, "answer", IDS, 2)
        state = self.trial(v1, "judge", IDS, 2)
        q = IDS[1]  # All passing marks, but a review finding still blocks freeze.
        choice = dict(owner=REVIEWER, itemId=q, gradeId=state["reviews"][q]["grade"]["receipt"]["id"], note=NOTE)
        self.author_reply = dict(finding="Check the tie.", recommendation="Confirm the later visit.",
                                 evidence=[dict(doc="Protocol", page=2, quote=self.pages[1])])
        found = self.trial(v1, "evidence_review", [q])["reviews"][q]
        self.post(f"/{v1}/decision", choice, 409)
        self.post(f"/{v1}/decision", dict(choice, findingId=found["findingId"]))
        newer = self.trial(v1, "evidence_review", [q], fresh=True)["reviews"][q]
        self.assertNotIn("decision", newer)
        self.post(f"/{v1}/decision", dict(choice, findingId=found["findingId"]), 409)

        items = state["edition"]["items"]
        items[0]["criteria"][1]["text"] = "Specifies day 30 as eligible."
        v2 = self.revise(v1, items)
        revised = self.trial(v2, "judge", IDS)
        self.assertEqual(revised["score"]["mean"], 1)
        self.assertEqual(revised["reviews"][q], newer)
        self.post(f"/{v2}/freeze", SEAL, 422)
        self.post(f"/{v2}/decision", dict(choice, findingId=newer["findingId"]))
        items[0]["label"] = "Unrelated change"
        v3 = self.revise(v2, items)
        self.client = self.open_client()
        kept = self.view(v3)["reviews"][q]
        self.assertEqual(kept["decision"]["sourceVersion"], v2)
        self.assertEqual(kept["decision"]["findingId"], newer["findingId"])
        self.post(f"/{v3}/freeze", SEAL)

        items[1]["referenceAnswer"] = "The later visit is day 29."
        v4 = self.revise(v3, items)
        changed = self.view(v4)["reviews"][q]
        self.assertEqual(changed["grade"], kept["grade"])
        self.assertNotIn("decision", changed)
        self.assertNotIn("finding", changed)
        self.trial(v4, "evidence_review", [q])
        regraded = self.trial(v4, "judge", [q], fresh=True)["reviews"][q]
        self.assertNotIn("findingId", regraded)
        self.assertNotIn("finding", regraded)
        self.post(f"/{v4}/decision", dict(choice, gradeId=regraded["grade"]["receipt"]["id"]))

    @NEEDS_TDB
    def test_reweighting_reuses_verdict_but_diagnostic_split_rejudges(self):
        v1 = self.create()
        self.trial(v1, "answer", IDS[:1])
        state = self.trial(v1, "judge", IDS[:1])
        items = state["edition"]["items"]
        items[0]["criteria"][1]["importance"] = "High"
        v2 = self.revise(v1, items)
        current = self.view(v2)["reviews"][IDS[0]]
        self.assertEqual(current["score"], .5)
        self.assertEqual(current["grade"], state["reviews"][IDS[0]]["grade"])
        items[0]["criteria"][1]["checks"] = ["Names day 30.", "Explains that the upper bound is inclusive."]
        v3 = self.revise(v2, items)
        self.assertNotIn("grade", self.view(v3)["reviews"][IDS[0]])
        current = self.trial(v3, "judge", IDS[:1])["reviews"][IDS[0]]
        self.assertEqual([m["verdict"] for m in current["marks"]["C002"]["checks"]], ["pass", "fail"])
        self.assertEqual(current["score"], .5)
        self.assertEqual(len(self.sent), 3)

    def test_authoring_targets_split_into_separately_approved_batches(self):
        from backend.paper.packets import ELEMENTS
        v = self.create(selected=[], baseline="")
        quotas = [3, 1, 1, 3, 2]
        self.author_reply = dict(drafts=[], missing=[
            dict(element=element, reason="No supported rule for this fictional element.") for element in ELEMENTS[:4]
        ])
        first = self.trial(v, "study_set", counts=quotas)
        self.assertEqual([q["count"] for q in json.loads(self.sent[-1]["input"])["quotas"]], [3, 1, 1, 1])
        self.assertEqual(first["proposals"][0]["remaining"], [0, 0, 0, 2, 2])
        self.assertEqual(len(first["proposals"][0]["missing"]), 4)
        self.assertEqual(len(self.sent), 1)

    def test_from_zero_map_draft_feedback_and_review_are_separate_steps(self):
        v1 = self.create(selected=[], baseline="")
        quote = dict(doc="Protocol", page=2, quote=self.pages[1])
        topic = dict(id="D01", title="Tied visits", element="Visit timing", depends=[],
                     rule="Choose the later of two equidistant days.", evidence=[quote])
        self.author_reply = dict(topics=[topic])
        mapped = self.trial(v1, "study_map")
        self.assertEqual(mapped["topics"], [topic])
        self.assertFalse(mapped["edition"]["items"])
        draft = dict(
            title=topic["title"], rule=topic["rule"], scope="Visit timing", category="Other", exceptions="",
            referenceAnswer="Choose day 29, the later of two equally distant days.",
            quotes=[dict(sourceIndex=0, quote=self.pages[1])],
            question=dict(
                label="Choose a visit", kind="extraction_only", element="Visit timing", evidenceIndex=0,
                prompt="Visits fall on days 27 and 29. Which applies and why?",
                criteria=[
                    dict(text="Selects the correct visit.", importance="High", dimension=""),
                    dict(text="Identifies the tie rule.", importance="Low", dimension=""),
                ],
            ),
        )
        self.author_reply = dict(drafts=[draft], missing=[])
        generated = self.trial(v1, "study_set", counts=[0, 0, 0, 0, 1])
        self.assertEqual(json.loads(self.sent[-1]["input"])["focus"],
                         [dict(title=topic["title"], element=topic["element"], sourceIndices=[0])])
        # A map prioritizes the second source page. The saved citation retains its original page.
        self.assertEqual(json.loads(self.sent[-1]["input"])["evidence"][0], self.pages[1])
        self.assertFalse(generated["edition"]["items"])
        proposal = generated["proposals"][0]
        first = proposal["changes"][0]["item"]
        self.assertEqual(first["evidence"], [quote])
        self.revise(v1, [first], 422, proposal="missing")
        v2 = self.revise(v1, [first], proposal=proposal["id"])
        revised = deepcopy(first)
        revised["criteria"][0]["checks"] = ["Compares both visit days.", "Names day 29."]
        patch_item = dict(item=revised, op="split_check", reason="Separate the two checks.")
        self.author_reply = dict(changes=[patch_item])
        feedback = "Make the scoring checks more specific."
        pending = self.trial(v2, "plan_revision", feedback=feedback)
        self.assertEqual(pending["edition"]["items"], [first])
        self.assertEqual(pending["proposals"][0]["feedback"], feedback)
        self.assertEqual(pending["proposals"][0]["changes"], [patch_item])
        v3 = self.revise(v2, [revised], proposal=pending["proposals"][0]["id"])
        self.trial(v3, "answer", [first["id"]])
        self.assertNotIn(feedback, self.sent[-1]["input"])
        graded = self.trial(v3, "judge", [first["id"]])
        finding = dict(finding="Review the wording.", recommendation="Clarify the tie rule.", evidence=[quote])
        self.author_reply = finding
        reviewed = self.trial(v3, "evidence_review", [first["id"]])
        row = reviewed["reviews"][first["id"]]
        self.assertEqual(row["finding"], finding)
        self.assertEqual(row["grade"], graded["reviews"][first["id"]]["grade"])
        self.post(f"/{v3}/freeze", SEAL, 422)
        self.assertEqual(self.get("/api/state"), self.initial)

    def test_fresh_attempt_is_independent_but_can_be_carried(self):
        version = self.create()
        first = self.trial(version, "answer", IDS[:1])["reviews"][IDS[0]]["answer"]
        self.trial(version, "judge", IDS[:1])
        fresh = self.trial(version, "answer", IDS[:1], fresh=True)
        current = fresh["reviews"][IDS[0]]
        self.assertNotEqual(first["receipt"]["id"], current["answer"]["receipt"]["id"])
        self.assertNotIn("grade", current)
        self.post(f"/{version}/preview", dict(stage="answer", ids=IDS[:1]), 409)
        items = fresh["edition"]["items"]
        items[0]["referenceAnswer"] = "This participant qualifies at day 30."
        v2 = self.revise(version, items)
        self.assertEqual(self.view(v2)["reviews"][IDS[0]]["answer"], current["answer"])

    def test_source_authorization_changes_invalidate_only_the_affected_answer(self):
        with patch("backend.paper.api.extract_document", return_value={"pages": [SAP]}):
            response = self.client.post(f"/api/papers/sap?project={dev.PROJECT}&trial={dev.TRIAL}",
                                        headers={"Content-Type": "application/pdf"}, content=b"fictional-pdf")
        self.assertEqual(response.status_code, 200, response.text)
        v1 = self.create(sap=response.json()["id"])
        state = self.trial(v1, "answer", IDS, 2)
        self.assertNotIn(SAP, json.dumps(self.sent))
        items = state["edition"]["items"]
        items[0]["evidence"].append(dict(doc="SAP", page=1, quote=SAP))
        hidden = self.revise(v1, items)
        self.assertEqual(self.view(hidden)["reviews"][IDS[0]], {})
        self.post(f"/{hidden}/preview", dict(stage="judge", ids=IDS[:1]), 422)
        self.post(f"/{hidden}/freeze", SEAL, 422)
        self.post(f"/{hidden}/preview", dict(stage="answer", ids=IDS[:1], fresh=True), 422)
        v2 = self.revise(hidden, items, sapIds=IDS[:1])
        changed = self.view(v2)["reviews"]
        self.assertNotIn("answer", changed[IDS[0]])
        self.assertEqual(changed[IDS[1]]["answer"], state["reviews"][IDS[1]]["answer"])
        self.trial(v2, "answer", IDS)
        self.assertIn(SAP, self.sent[-1]["input"])
        self.assertEqual(len(self.sent), 3)

    def test_restricting_sap_revokes_default_and_new_prompts_require_evidence(self):
        with patch("backend.paper.api.extract_document", return_value={"pages": [SAP, " ", ""]}):
            response = self.client.post(f"/api/papers/sap?project={dev.PROJECT}&trial={dev.TRIAL}",
                                        headers={"Content-Type": "application/pdf"}, content=b"fictional-pdf")
        sap = response.json()["id"]
        original = self.create(sap=sap, shareSap=True)
        original_view = self.view(original)
        summary = next(s for s in original_view["sourceInfo"] if s["doc"] == "SAP")
        self.assertEqual(summary["omitted"], [2, 3])
        self.assertEqual(summary["pages"], 3)
        items = original_view["edition"]["items"]
        private = self.revise(original, items, sap=sap)
        self.assertFalse(self.view(private)["edition"]["defaultSap"])
        items[0].update(prompt="Which day could be selected for this visit?", evidence=[])
        edition = self.revise(private, items)
        self.post(f"/{edition}/preview", dict(stage="answer", ids=IDS[:1]), 422)
        self.assertFalse(self.sent)

    @NEEDS_TDB
    def test_diagnostic_checks_keep_one_weighted_parent(self):
        v = self.create()
        item = self.view(v)["edition"]["items"][0]
        # Omit a required limit. One High fails and ten other points pass.
        item["criteria"][0]["importance"] = "High"
        item["criteria"][1]["importance"] = "High"
        for i, weight in enumerate(["High", "High", "Low"], 3):
            item["criteria"].append(dict(item["criteria"][0], id=f"C00{i}", importance=weight,
                                         text=f"Fictional supporting check number {i}."))
        v2 = self.revise(v, [item])
        self.trial(v2, "answer", IDS[:1])
        initial = self.trial(v2, "judge", IDS[:1])["reviews"][IDS[0]]
        self.assertAlmostEqual(initial["score"], 10/13, places=5)
        item["criteria"][1]["checks"] = [
            "Names the visit.", "Identifies the scheduled day.", "Specifies the lower bound.",
            "Explains that the upper bound is inclusive."]
        v3 = self.revise(v2, [item])
        revised = self.trial(v3, "judge", IDS[:1])["reviews"][IDS[0]]
        self.assertEqual(revised["answer"], initial["answer"])
        self.assertEqual(revised["score"], initial["score"])
        self.assertEqual([c["verdict"] for c in revised["marks"]["C002"]["checks"]],
                         ["pass", "pass", "pass", "fail"])

    def test_template_change_invalidates_only_its_role(self):
        from backend.ai_service import prepare
        v1 = self.create()
        self.trial(v1, "answer", IDS[:1])
        initial = self.trial(v1, "judge", IDS[:1])
        items = initial["edition"]["items"]
        items[0]["label"] = "Updated private author label"

        def changed_template(op, payload):
            system, content, schema = prepare(op, payload)
            return (system + " Give a short rationale." if op == "judge" else system), content, schema

        with patch("backend.ai_service.prepare", changed_template):
            v2 = self.revise(v1, items)
            self.assertEqual(self.view(v2)["reviews"][IDS[0]], {"answer": initial["reviews"][IDS[0]]["answer"]})
            self.trial(v2, "judge", IDS[:1])
        self.assertEqual(len(self.sent), 3)

    def test_incomplete_imported_derivation_can_be_repaired_but_not_copied_or_degraded(self):
        from backend.paper.author import validate_items
        legacy = self.view(self.create())["edition"]["items"][0]
        legacy.update(kind="derivation_required", evidence=[])
        legacy["criteria"] = legacy["criteria"][:2]
        for c, dimension in zip(legacy["criteria"], ["Method", "Calculated value"], strict=True):
            c["dimension"] = dimension
        validate_items([legacy], [], prior=[legacy])
        with self.assertRaisesRegex(ValueError, "dimensions"):
            validate_items([legacy], [])
        with self.assertRaisesRegex(ValueError, "dimensions"):
            validate_items([dict(legacy, criteria=legacy["criteria"][:1])], [], prior=[legacy])
        complete = dict(legacy, criteria=legacy["criteria"] + [
            dict(id="C003", text="Uses the scheduled visit day.", dimension="Inputs used",
                 importance="Medium", checks=[])])
        validate_items([complete], [], prior=[legacy])


if __name__ == "__main__":
    unittest.main()
