"""No paid calls. Exercise the Studio review handoffs with a fictional protocol."""
import json
import os
from pathlib import Path
import shutil
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

with tempfile.TemporaryDirectory() as storage, patch.dict(os.environ, {"STUDIO_DATA_DIR": storage}, clear=True):
    from backend.app import create_app


FIRST = ["AF", "B", "C", "D", "E"]
AGAIN = ["AF", "BE", "CD"]
PRIVATE = "Personal comment that must stay in the workspace"
QUOTE = "Use 0.010 and 0.015 for the two hypotheses."
CHECK = dict(id="P-003:total", method="alpha_sum", inputs={"alphas": [0.01, 0.015]},
             source="Fictional protocol page 4", unit="probability", expected=0.025, tolerance=0.0001)
ROW = dict(criterion="Reports 0.05.", importance="High", scoring="Add", note=PRIVATE)
ITEM = dict(id="P-003", question="Calculate total alpha.", question_type="derivation_required",
            design_element="Multiplicity control", referenceAnswer=PRIVATE,
            rubrics=[dict(artifact="output.json", dimension="Calculated value", criteria=[ROW])])
BODY = dict(trialId="fictional", prompts=[ITEM], evidence=[QUOTE])
ISSUE = dict(prompt="P-003", where="Calculated value", severity="error", summary="Total is incorrect.",
             before="Reports 0.05.", proposed_fix="Reports 0.025.", sourceIndex=0, quote=QUOTE,
             confidence="high", checkId=None)
REPLY = dict(findings=[ISSUE], gaps=[])
MODEL = dict(value=REPLY, inputTokens=100, outputTokens=50, model="resolved-v1")


class GuidedPanelTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        with patch.dict(os.environ, {"STUDIO_AI_AUTHOR_MODEL": "panel-author"}, clear=True):
            app = create_app(storage=Path(tmp.name))
        self.ai = app.state.ai
        self.ai.call = Mock(return_value=MODEL)
        self.client = TestClient(app, base_url="http://127.0.0.1")
        self.addCleanup(self.client.close)

    def post(self, action, data, expected=200):
        response = self.client.post("/api/ai/" + action, headers={"x-studio-client": "local"}, json=data)
        self.assertEqual(response.status_code, expected, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return response.json()

    def run_body(self, data=BODY):
        req = self.post("panel-preview", data)
        return dict(data, confirm=True, ticket=req["ticket"], approved=[r["role"] for r in req["requests"]])

    def test_local_only_input_validation(self):
        self.assertTrue(self.ai.status()["supportsPanel"])
        for action in ["panel-run", "panel-preview", "panel-import", "panel-decision", "r-verify"]:
            self.assertEqual(self.client.post("/api/ai/" + action, json={}).status_code, 403)
        for changes in [dict(evidence=[]), dict(prompts=[]), dict(prompts=[ITEM, ITEM]),
                        dict(prior=[{"summary": PRIVATE}]), dict(rereview="true"),
                        dict(instructions=PRIVATE), dict(checks=[dict(CHECK, actual=0.025)])]:
            res = self.post("panel-preview", dict(BODY, **changes), 422)
            self.assertNotIn(PRIVATE, json.dumps(res))
        self.ai.call.assert_not_called()

    def test_all_requests_confirmed_and_within_budget_or_none_sent(self):
        self.ai.env_key = "fictional-credential"
        body = self.run_body()
        for changes in [dict(confirm=False), dict(approved=FIRST[:-1]), dict(approved=FIRST[::-1]),
                        dict(offline=True), dict(ticket="")]:
            self.post("panel-run", dict(body, **changes), 422)
        self.post("panel-run", dict(body, trialId="changed"), 409)
        self.post("panel-run", dict(self.run_body(), evidence=["Unrelated."]), 409)
        self.ai.ceiling = 4
        self.post("panel-run", self.run_body(), 429)
        self.assertEqual(self.ai.status()["count"], 0)
        self.assertFalse(self.ai.busy)
        self.ai.call.assert_not_called()

    def test_independent_approved_calls_and_settled_rereview(self):
        self.ai.env_key = "fictional-credential"
        view = self.post("panel-preview", BODY)
        self.assertEqual(view["model"], "panel-author")
        self.assertEqual(view["maxTokens"], self.ai.limits["questions"])
        self.assertEqual([r["role"] for r in view["requests"]], FIRST)
        self.assertEqual(len({r["system"] for r in view["requests"]}), 5)
        self.assertNotIn(PRIVATE, json.dumps(view))
        self.ai.call.assert_not_called()
        body = dict(BODY, confirm=True, ticket=view["ticket"], approved=FIRST)
        result = self.post("panel-run", body)
        self.post("panel-run", body, 409)
        self.assertEqual(self.ai.call.call_count, 5)
        sent = {c.args[1]: c.args[2:4] for c in self.ai.call.call_args_list}
        for request, receipt in zip(view["requests"], result["receipts"], strict=True):
            self.assertEqual(sent[request["system"]], (request["content"], request["schema"]))
            self.assertEqual(receipt["requestHash"], request["requestHash"])
            self.assertEqual(receipt["operation"], "review_" + request["role"])
            self.assertEqual(receipt["status"], "completed")
            self.assertEqual(receipt["model"], "resolved-v1")
        item, = result["value"]["findings"]
        self.assertEqual(item["reviewers"], FIRST)
        self.assertEqual(item["verification"], "pending")
        self.assertEqual(result["value"]["missing_checks"], ["P-003"])
        action = dict(finding=item, verdict="confirmed", decision="declined", level="Highly", reason=PRIVATE)
        self.post("panel-decision", action, 422)
        self.post("panel-decision", dict(action, verdict="unverified", decision="applied"), 422)
        picked = self.post("panel-decision", dict(action, verifiedBy="Protocol p4"))
        self.assertEqual(picked["verification"], "confirmed")
        self.post("panel-preview", dict(BODY, trialId="different", prior=[picked]), 422)
        review = self.run_body(dict(BODY, prior=[picked]))
        self.assertEqual(review["approved"], AGAIN)
        again = self.post("panel-run", review)
        self.assertEqual(again["value"]["findings"], [])
        self.assertEqual(again["value"]["suppressed"][0]["id"], item["id"])
        content = self.ai.call.call_args.args[2]
        self.assertNotIn(PRIVATE, content)
        self.assertEqual(json.loads(content)["settled"][0]["decision"], "declined")
        self.assertEqual(self.ai.status()["count"], 8)
        for text in [PRIVATE, QUOTE, "fictional-credential", view["ticket"], ISSUE["summary"]]:
            self.assertNotIn(text, json.dumps(self.ai.status()))

    def test_plan_session_uses_its_own_transport(self):
        plan = self.ai.plan
        plan.current = {"id": "demo"}
        plan.credentials = dict(access_token="plan-secret", expires_at=time.time() + 600,
                                scopes=["resource.invoke", "chatgpt.tokens.use.direct"])
        plan.models = [dict(slug="plan-reviewer")]
        plan.call = Mock(return_value=MODEL)
        self.ai._select_models()
        body = self.run_body(dict(BODY, rereview=True))
        result = self.post("panel-run", body)
        self.assertEqual(plan.call.call_count, 3)
        self.assertEqual(plan.call.call_args.args[:2], ("plan-secret", "plan-reviewer"))
        self.assertNotIn("plan-secret", json.dumps(result))
        self.assertTrue(all(r["billing"] == "chatgpt" for r in result["receipts"]))
        self.ai.call.assert_not_called()

    def test_provider_or_validation_failure_records_cost_without_applying_results(self):
        self.ai.env_key = "fictional-credential"
        self.ai.call.return_value = dict(MODEL, value=dict(REPLY, findings=[dict(ISSUE, quote=PRIVATE)]))
        first = self.post("panel-run", self.run_body(), 502)
        self.ai.call.side_effect = RuntimeError(PRIVATE)
        second = self.post("panel-run", self.run_body(dict(BODY, rereview=True)), 502)
        status = self.ai.status()
        self.assertEqual(len(status["recent"]), 8)
        self.assertEqual(status["count"], 8)
        self.assertFalse(status["busy"])
        self.assertTrue(all(r["status"] == "failed" for r in status["recent"]))
        self.assertNotIn(PRIVATE, json.dumps([status, first, second]))

    def test_external_no_account_bound_to_snapshot_roles_and_evidence(self):
        data = dict(BODY, offline=True, context=PRIVATE)
        view = self.post("panel-preview", data)
        self.assertNotIn(PRIVATE, json.dumps(view))
        self.post("panel-preview", dict(data, context="x" * 257), 422)
        self.assertFalse(view["status"]["ready"])
        self.assertFalse(view["ticket"])
        self.assertEqual(view["model"], "External reviewers")
        replies = {role: REPLY for role in FIRST}
        entry = dict(data, requestHash=view["requestHash"], replies=replies)
        self.post("panel-import", dict(entry, offline=False), 422)
        self.post("panel-import", dict(entry, replies={"AF": REPLY}), 422)
        self.post("panel-import", dict(entry, trialId="different"), 409)
        self.post("panel-import", dict(entry, context="another revision"), 409)
        self.post("panel-import", dict(entry, prompts=[dict(ITEM, question="Different prompt.")]), 409)
        for change in [dict(quote=PRIVATE), dict(before=PRIVATE), dict(prompt="P-001"),
                       dict(checkId="P-003:unknown"), dict(extra=PRIVATE)]:
            bad = dict(replies, AF=dict(REPLY, findings=[dict(ISSUE, **change)]))
            self.assertNotIn(PRIVATE, json.dumps(self.post("panel-import", dict(entry, replies=bad), 422)))
        result = self.post("panel-import", entry)
        self.assertEqual(result["value"]["findings"][0]["reviewers"], FIRST)
        self.assertTrue(all(r["billing"] == "external" for r in result["receipts"]))
        self.assertEqual(self.ai.status()["count"], 0)
        self.assertFalse(self.ai.pending)
        self.ai.call.assert_not_called()

    def test_r_checks_accept_only_numeric_contract_and_safe_failures(self):
        with patch("packages.tdb_assist.r_verify.subprocess.run") as proc:
            for params in [dict(code=PRIVATE), dict(checks=[dict(CHECK, method=PRIVATE)]),
                           dict(checks=[dict(CHECK, inputs={"alphas": [PRIVATE]})]),
                           dict(checks=[dict(CHECK, passed=True)])]:
                self.assertNotIn(PRIVATE, json.dumps(self.post("r-verify", params, 422)))
            proc.assert_not_called()
        with patch("packages.tdb_assist.r_verify.shutil.which", return_value=None):
            self.assertIn("Rscript", self.post("r-verify", dict(checks=[CHECK]), 503)["detail"])
            self.post("panel-preview", dict(BODY, checks=[CHECK]), 503)
        self.ai.call.assert_not_called()

    @unittest.skipUnless(shutil.which("Rscript"), "Optional R installation")
    def test_r_inputs_are_recomputed_during_external_review(self):
        report = self.post("r-verify", dict(checks=[CHECK]))
        self.assertTrue(report["passed"])
        self.assertAlmostEqual(report["checks"][0]["actual"], 0.025)
        data = dict(BODY, offline=True, rereview=True, checks=[dict(CHECK, expected=0.05)])
        view = self.post("panel-preview", data)
        self.assertFalse(json.loads(view["requests"][0]["content"])["checks"][0]["passed"])
        issue = dict(ISSUE, checkId=CHECK["id"])
        replies = {role: dict(REPLY, findings=[issue]) for role in AGAIN}
        entry = dict(data, requestHash=view["requestHash"], replies=replies)
        self.post("panel-import", dict(entry, checks=[CHECK]), 409)
        result = self.post("panel-import", entry)["value"]
        self.assertEqual(result["reviewers"], AGAIN)
        self.assertEqual(result["failed_checks"], [CHECK["id"]])
        self.assertEqual(result["missing_checks"], [])
        self.assertEqual(result["r_reports"][0]["script_sha256"], report["script_sha256"])
        self.ai.call.assert_not_called()
