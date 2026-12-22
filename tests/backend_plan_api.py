"""End-to-end loopback API tests. No real accounts, browser, model calls or project data."""
import base64
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

from backend.ai_provider import ProviderError

with patch.dict(os.environ, {"OPENAI_API_KEY": "", "STUDIO_AI_API_KEY": ""}):
    from backend.app import create_app


BASE = "http://127.0.0.1:8765"
CALLBACK = "/auth/callback"
HEADERS = {"x-studio-client": "local", "origin": BASE, "sec-fetch-site": "same-origin"}
API_KEY = "private-standby-api-key"
ACCESS = "private-plan-access"
REFRESH = "private-plan-refresh"
CODE = "private-code-from-browser"
SUB = "private-subject"
EMAIL = "fixture@example.org"
CLIENT = "oaiapp_offline"
SECRET = (API_KEY, ACCESS, REFRESH, CODE, SUB)
SCOPE = ["openid", "profile", "email", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"]
MODELS = [{"slug": "first", "display_name": "First model"}, {"slug": "second", "display_name": "Second model"}]
LINE = "Synthetic follow-up is scheduled on day 28."
PROMPT = dict(operation="decision", payload={"passage": LINE})
VALUE = dict(title="Timing", rule=LINE, scope="Scheduled visits", exceptions="", quote=LINE, category="Other")
SOLVER_QUESTION = {
    "id": "P-005", "question": "When is the fictional follow-up?",
    "design_element": "Others", "question_type": "extraction_only",
    "output": {"extracted_value": None},
}


class PlanAPI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.storage = Path(tmp.name)
        with patch.dict(os.environ, {"OPENAI_API_KEY": API_KEY}, clear=True):
            self.app = create_app(storage=self.storage)
        self.client = TestClient(self.app, base_url=BASE, follow_redirects=False)
        self.addCleanup(self.client.close)
        ai = self.app.state.ai
        self.paid = ai.call = Mock(side_effect=AssertionError("Unexpected API-key request"))
        self.plan = ai.plan
        self.plan.auth = Mock()
        self.plan.auth.exchange.return_value = {
            "email": EMAIL, "sub": SUB, "access_token": ACCESS, "refresh_token": REFRESH,
            "scopes": SCOPE, "expires_at": int(time.time()) + 3600,
        }
        self.plan.auth.revoke.return_value = True
        self.plan.catalog = Mock(return_value=MODELS)
        self.plan.call = Mock(return_value=dict(value=VALUE, model="resolved-model", inputTokens=100,
                                                outputTokens=18))
        self.addCleanup(self.paid.assert_not_called)

    def check_response(self, response, expected=200):
        self.assertEqual(response.status_code, expected)
        self.assertEqual(response.headers.get("cache-control"), "no-store")
        for secret in SECRET:
            self.assertNotIn(secret, response.text)
            self.assertNotIn(secret, str(response.headers))
        return response

    def post(self, path, body, expected=200):
        res = self.client.post("/api/ai/" + path, json=body, headers=HEADERS)
        return self.check_response(res, expected).json()

    def status(self):
        return self.check_response(self.client.get("/api/ai/status")).json()

    def begin(self, profile=""):
        res = self.client.post("/api/ai/plan", json={"action": "begin", "profile": profile}, headers=HEADERS)
        self.check_response(res)
        cookie = res.headers["set-cookie"].lower()
        for flag in ("httponly", "samesite=lax", "path=/auth/callback", "max-age="):
            self.assertIn(flag, cookie)
        self.assertNotIn(self.client.cookies["studio_login"], res.text)
        parsed = urlsplit(res.json()["url"])
        self.assertEqual((parsed.scheme, parsed.netloc, parsed.path),
                         ("https", "auth.openai.com", "/api/accounts/authorize"))
        params = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        self.assertEqual(params["redirect_uri"], BASE + CALLBACK)
        self.assertEqual(params["resource"], "https://api.openai.com/v1")
        self.assertEqual(params["code_challenge_method"], "S256")
        self.assertEqual(set(params["scope"].split()), set(SCOPE))
        self.assertNotIn("code_verifier", params)
        return params

    def finish(self, state, **params):
        res = self.client.get(CALLBACK, params={"state": state, **params},
                              headers={"sec-fetch-site": "cross-site"})
        self.check_response(res, 303)
        self.assertEqual(res.headers["location"], "/#ai")
        self.assertEqual(res.headers["referrer-policy"], "no-referrer")
        self.assertNotIn("studio_login", self.client.cookies)
        return self.status()

    def login(self):
        params = self.begin()
        self.assertEqual(params["client_id"], "dynamic_agent_client")
        self.assertEqual(params["agent_name_hint"], "TrialDesignBench Studio")
        status = self.finish(params["state"], client_id=CLIENT, code=CODE)
        self.plan.auth.exchange.assert_called_once()
        client, code, verifier, uri, nonce = self.plan.auth.exchange.call_args.args
        self.assertEqual((client, code, uri, nonce), (CLIENT, CODE, BASE + CALLBACK, params["nonce"]))
        challenge = base64.urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip("=")
        self.assertEqual(challenge, params["code_challenge"])
        return status

    def run_plan(self, preview, expected=200):
        return self.post("run", dict(PROMPT, confirm=True, ticket=preview["ticket"]), expected)

    def test_solver_uses_plan_answer_model_and_invalidates_tickets_across_connections(self):
        body = {"operation": "solver", "payload": {
            "stage": "plan", "content": json.dumps({"question": SOLVER_QUESTION})
        }}
        direct = self.post("preview", body)
        live = self.login()
        self.post("run", dict(body, confirm=True, ticket=direct["ticket"]), 409)
        old = self.post("preview", body)
        self.post("settings", dict(models=dict(live["models"], answer="second"),
                                   limits=live["limits"], ceiling=8))
        self.post("run", dict(body, confirm=True, ticket=old["ticket"]), 409)
        preview = self.post("preview", body)
        self.assertEqual(preview["model"], "second")
        self.assertIsNone(preview["maxTokens"])
        self.assertEqual(json.loads(preview["content"]), {"question": SOLVER_QUESTION})
        self.assertEqual(preview["schema"]["required"], ["requirements", "search_terms"])
        self.post("run", dict(body, confirm=False, ticket=preview["ticket"]), 422)
        self.plan.call.assert_not_called()
        value = {"requirements": "Identify the visit day.", "search_terms": "follow-up day"}
        self.plan.call.return_value["value"] = value
        confirmed = dict(body, confirm=True, ticket=preview["ticket"])
        result = self.post("run", confirmed)
        self.assertEqual(result["value"], value)
        receipt = result["receipt"]
        self.assertEqual((receipt["operation"], receipt["billing"], receipt["status"]),
                         ("solver", "chatgpt", "completed"))
        self.assertEqual((receipt["requestedModel"], receipt["model"]), ("second", "resolved-model"))
        self.assertEqual(receipt["requestHash"], preview["requestHash"])
        self.post("run", confirmed, 409)
        old = self.post("preview", body)
        self.post("plan", {"action": "logout"})
        self.post("run", dict(body, confirm=True, ticket=old["ticket"]), 409)
        self.plan.call.assert_called_once_with(ACCESS, "second", preview["system"],
                                              preview["content"], preview["schema"], solver=True)
        self.assertEqual(self.status()["count"], 1)

    def test_single_solver_plan_run_uses_harbor_output_heading_and_no_key_fallback(self):
        self.login()
        instruction = (
            "Fictional instructions.\n\n## Evaluation question\n"
            + json.dumps({"prompt": [SOLVER_QUESTION]}, indent=2)
            + "\n\n## Required output files\nProvide the answer and R script."
            + "\n\n## External delivery\nRespond in JSON."
            + "\n\n## Input document\n" + LINE
        )
        packet = {"instruction": instruction, "skillText": "Report the scheduled visit day."}
        body = {"operation": "solver", "payload": {"stage": "single", "content": json.dumps(packet)}}
        preview = self.post("preview", body)
        self.plan.call.assert_not_called()
        self.assertEqual(json.loads(preview["content"]), packet)
        self.assertEqual(preview["schema"]["required"], ["extracted_value", "code"])
        value = {"extracted_value": "Day 28", "code": "print(28)"}
        self.plan.call.return_value["value"] = value
        result = self.post("run", dict(body, confirm=True, ticket=preview["ticket"]))
        self.assertEqual(result["value"], value)
        self.assertEqual(result["receipt"]["billing"], "chatgpt")
        self.plan.call.assert_called_once_with(ACCESS, "first", preview["system"],
                                              preview["content"], preview["schema"], solver=True)

    def test_decision_match_uses_plan_author_model_after_confirmation(self):
        live = self.login()
        self.assertTrue(live["supportsMatch"])
        self.assertTrue(live["supportsHarborReceipts"])
        self.post("settings", dict(models=dict(live["models"], author="second"),
                                    limits=live["limits"], ceiling=8))
        rule = dict(title="Visits", scope="Follow-up", rule=LINE, exceptions="", evidence=[LINE])
        body = dict(operation="match", payload=dict(draft=dict(rule, prompt="When is follow-up?"),
                                                    candidates=[dict(rule, prompts=[])]))
        preview = self.post("preview", body)
        self.assertIsNone(preview["maxTokens"])
        self.plan.call.assert_not_called()
        value = dict(kind="existing", confidence="strong", indices=[0], reason="Same timing.", duplicates=[])
        self.plan.call.return_value["value"] = value
        result = self.post("run", dict(body, confirm=True, ticket=preview["ticket"]))
        self.assertEqual(result["value"], value)
        self.assertEqual(result["receipt"]["billing"], "chatgpt")
        self.plan.call.assert_called_once_with(ACCESS, "second", preview["system"],
                                               preview["content"], preview["schema"])

    def test_login_preview_send_and_signout_isolate_billing_and_keep_secrets_out_of_storage(self):
        before = self.check_response(self.client.get("/api/state")).json()
        initial = self.status()
        self.assertEqual(initial["keySource"], "environment")
        paid_preview = self.post("preview", PROMPT)
        live = self.login()
        self.assertEqual(live["kind"], "chatgpt")
        self.assertEqual(live["keySource"], "none")
        self.assertTrue(live["ready"])
        self.assertEqual(live["plan"]["models"], MODELS)
        self.assertEqual(live["plan"]["email"], EMAIL)
        self.assertTrue(live["plan"]["welcome"])
        self.plan.catalog.assert_called_once_with(ACCESS)
        self.run_plan(paid_preview, 409)
        preview = self.post("preview", PROMPT)
        self.assertIsNone(preview["maxTokens"])
        self.assertEqual(preview["model"], "first")
        self.assertEqual(preview["status"]["count"], 0)
        self.plan.call.assert_not_called()
        result = self.run_plan(preview)
        self.assertEqual(result["receipt"]["billing"], "chatgpt")
        self.assertEqual(result["value"], VALUE)
        self.plan.call.assert_called_once_with(ACCESS, "first", preview["system"],
                                               preview["content"], preview["schema"])
        self.run_plan(preview, 409)
        old = self.post("preview", PROMPT)
        self.post("plan", dict(action="ack"))
        signed_out = self.post("plan", dict(action="logout"))
        self.plan.auth.revoke.assert_called_once_with(CLIENT, REFRESH)
        self.assertEqual(signed_out["kind"], "openai")
        self.assertFalse(signed_out["plan"]["signedIn"])
        self.assertNotIn(EMAIL, str(signed_out))
        self.assertEqual(signed_out["plan"]["models"], [])
        self.assertEqual(signed_out["count"], 1)
        self.run_plan(old, 409)
        self.assertEqual(self.check_response(self.client.get("/api/state")).json(), before)
        for path in self.storage.rglob("*"):
            if path.is_file():
                raw = path.read_bytes()
                for value in (*SECRET, EMAIL, self.plan.auth.exchange.call_args.args[2]):
                    self.assertNotIn(value.encode(), raw)
        resume = self.begin(signed_out["plan"]["profiles"][0]["id"])
        self.assertEqual(resume["client_id"], CLIENT)
        self.assertNotIn("agent_name_hint", resume)
        again = self.finish(resume["state"], code=CODE)
        self.assertFalse(again["plan"]["welcome"])
        self.assertEqual(again["plan"]["active"], live["plan"]["active"])

    def test_origin_header_and_callback_browser_binding(self):
        for headers in ({}, {**HEADERS, "origin": "https://other.example"},
                        {**HEADERS, "sec-fetch-site": "cross-site"},
                        {**HEADERS, "origin": "http://127.0.0.1:8766"}):
            res = self.client.post("/api/ai/plan", headers=headers, json=dict(action="begin", profile=""))
            self.assertEqual(res.status_code, 403)
        self.assertIsNone(self.plan.pending)
        state = self.begin()["state"]
        params = dict(state=state, code=CODE, client_id=CLIENT)
        with TestClient(self.app, base_url=BASE, follow_redirects=False) as other:
            for browser, values in ((other, params), (self.client, dict(params, state="unrelated")),
                                    (self.client, list(params.items()) + [("code", "duplicate")])):
                res = browser.get(CALLBACK, params=values)
                self.check_response(res, 303)
                self.assertEqual(res.headers["location"], "/#ai/sign-in-invalid")
                self.assertNotIn("set-cookie", res.headers)
        self.plan.auth.exchange.assert_not_called()
        self.assertTrue(self.finish(**params)["ready"])
        self.client.get(CALLBACK, params=params)
        self.plan.auth.exchange.assert_called_once()

    def test_denial_and_identity_only_grant_never_call_models(self):
        state = self.begin()["state"]
        declined = self.finish(state, error="access_denied", error_description=ACCESS)
        self.assertFalse(declined["plan"]["signedIn"])
        self.plan.auth.exchange.assert_not_called()
        self.plan.auth.exchange.return_value["scopes"] = ["openid"]
        status = self.finish(self.begin()["state"], code=CODE, client_id=CLIENT,
                             scope="resource.invoke chatgpt.tokens.use.direct")
        self.assertTrue(status["plan"]["signedIn"])
        self.assertFalse(status["plan"]["granted"])
        self.assertFalse(status["ready"])
        self.run_plan(self.post("preview", PROMPT), 409)
        self.plan.call.assert_not_called()
        self.plan.catalog.assert_not_called()

    def test_plan_settings_use_the_current_catalog_and_invalidate_old_tickets(self):
        live = self.login()
        settings = dict(models=live["models"], limits=live["limits"], ceiling=8)
        self.post("settings", dict(settings, key=API_KEY), 409)
        self.post("settings", dict(settings, models=dict(live["models"], judge="private-model")), 422)
        original = self.post("preview", PROMPT)
        self.post("settings", dict(settings, models=dict(live["models"], author="second")))
        self.run_plan(original, 409)
        changed = self.post("preview", PROMPT)
        self.assertEqual(changed["model"], "second")
        self.plan.catalog.return_value = [MODELS[0]]
        refreshed = self.post("plan", dict(action="refresh"))
        self.assertEqual(refreshed["models"]["author"], "first")
        self.run_plan(changed, 409)
        self.plan.call.assert_not_called()

    def test_quota_failure_pauses_future_plan_requests_without_api_fallback(self):
        self.login()
        old = self.post("preview", PROMPT)
        self.plan.call.side_effect = ProviderError("Plan usage limit reached.", 429)
        self.run_plan(self.post("preview", PROMPT), 429)
        paused = self.status()
        self.assertEqual(paused["kind"], "chatgpt")
        self.assertFalse(paused["ready"])
        self.assertTrue(paused["plan"]["paused"])
        self.assertEqual(paused["recent"][0]["billing"], "chatgpt")
        self.assertEqual(paused["recent"][0]["status"], "failed")
        self.run_plan(self.post("preview", PROMPT), 409)
        self.plan.call.assert_called_once()
        self.plan.call.side_effect = None
        self.assertTrue(self.post("plan", dict(action="refresh"))["ready"])
        self.run_plan(old, 409)
        self.assertEqual(self.run_plan(self.post("preview", PROMPT))["receipt"]["billing"], "chatgpt")

    def test_invalidated_plan_stays_selected_until_explicit_signout(self):
        self.login()
        self.plan.call.side_effect = ProviderError("Authorization expired.", 401)
        self.run_plan(self.post("preview", PROMPT), 401)
        expired = self.status()
        self.assertEqual(expired["kind"], "chatgpt")
        self.assertFalse(expired["ready"])
        self.assertFalse(expired["plan"]["signedIn"])
        self.run_plan(self.post("preview", PROMPT), 409)
        self.plan.call.assert_called_once()
