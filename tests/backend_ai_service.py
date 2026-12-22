"""Exercise Studio AI endpoints in-process with fake keys and no network access."""

from concurrent.futures import ThreadPoolExecutor
from functools import partial
import json
import os
from pathlib import Path
import tempfile
from threading import Event
import unittest
from unittest.mock import Mock, patch

import httpx
from fastapi.testclient import TestClient

from backend import ai_provider

# backend.app also creates a module-level app when first imported.
with patch.dict(os.environ, {"OPENAI_API_KEY": "", "STUDIO_AI_API_KEY": ""}):
    from backend.app import create_app


ORIGIN = "http://127.0.0.1:8765"
CLIENT = {"x-studio-client": "local"}
SESSION_KEY = "fake-session-credential"
OFFICIAL_KEY = "fake-official-credential"
ALTERNATE_KEY = "fake-dedicated-credential"
ALTERNATE_URL = "http://127.0.0.1:9999/v1"
MODELS = {"author": "author-v1", "answer": "answer-v1", "judge": "judge-v1"}
LIMITS = {"decision": 1024, "questions": 2048, "answer": 3072, "judge": 4096}
SETTINGS = dict(models=MODELS, limits=LIMITS, ceiling=8)
LINE = "Study visits occur on day 30."
DECISION = dict(operation="decision", payload={"passage": "Schedule\n" + LINE})
RULE = dict(title="Timing", rule=LINE, scope="Study visits", exceptions="")
VALUE = dict(RULE, quote=LINE, category="Other")
PRIVATE = "Private workspace text must stay local"


def reply(value):
    return dict(value=value, model="resolved-model", inputTokens=123, outputTokens=45)


class ServiceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        data = self.root / "data"
        data.mkdir()
        seed = dict(projects=[dict(id="p", name="Pilot", description=PRIVATE, trialIds=[])],
                    decisions=[], reviews=[])
        (data / "seed.json").write_text(json.dumps(seed), encoding="utf-8")
        (data / "trials.json").write_text("[]", encoding="utf-8")
        self.start()

    def start(self, **env):
        with patch.dict(os.environ, env, clear=True):
            app = create_app(self.root, self.root / "state")
        self.call = Mock(return_value=reply(VALUE))
        self.service = app.state.ai
        self.service.call = self.call
        self.client = TestClient(app, base_url=ORIGIN)
        self.addCleanup(self.client.close)

    def status(self):
        res = self.client.get("/api/ai/status")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers["cache-control"], "no-store")
        return res.json()

    def post(self, action, body, expected=200):
        res = self.client.post("/api/ai/" + action, json=body, headers=CLIENT)
        self.assertEqual(res.status_code, expected, res.text)
        for token in (SESSION_KEY, OFFICIAL_KEY, ALTERNATE_KEY, PRIVATE):
            self.assertNotIn(token, res.text)
        return res.json()

    def configure(self, **changes):
        return self.post("settings", dict(SETTINGS, key=SESSION_KEY, **changes))

    def preview(self, request=DECISION):
        return self.post("preview", request)

    def execute(self, preview, request=DECISION, expected=200):
        return self.post("run", dict(request, ticket=preview["ticket"], confirm=True), expected)

    def test_preview_without_key_is_local_and_cannot_run(self):
        preview = self.preview()
        self.assertFalse(preview["status"]["ready"])
        self.assertEqual(preview["status"]["keySource"], "none")
        self.assertEqual(json.loads(preview["content"]), DECISION["payload"])
        self.execute(preview, expected=409)
        self.assertEqual(self.status()["count"], 0)
        self.call.assert_not_called()

    def test_session_key_and_material_stay_out_of_state_and_receipts(self):
        before = self.client.get("/api/state")
        self.assertEqual(before.status_code, 200)
        self.assertIn(PRIVATE, before.text)
        configured = self.configure()
        self.assertEqual(configured["keySource"], "session")
        self.assertTrue(configured["ready"])
        preview = self.preview()
        self.call.assert_not_called()
        result = self.execute(preview)
        self.assertEqual(result["value"], VALUE)
        cfg, system, content, schema, limit = self.call.call_args.args
        self.assertEqual((cfg.key, cfg.model, limit), (SESSION_KEY, MODELS["author"], LIMITS["decision"]))
        self.assertEqual((system, content, schema), (preview["system"], preview["content"], preview["schema"]))
        self.assertNotIn(PRIVATE, system + content + json.dumps(schema))
        receipt = result["receipt"]
        for key, expected in dict(requestHash=preview["requestHash"], model="resolved-model",
                                  requestedModel=MODELS["author"], status="completed", operation="decision",
                                  inputTokens=123, outputTokens=45).items():
            self.assertEqual(receipt[key], expected)
        status = self.status()
        self.assertEqual(status["recent"], [receipt])
        for value in (SESSION_KEY, LINE, preview["ticket"], PRIVATE):
            self.assertNotIn(value, json.dumps(status))
        self.assertEqual(self.client.get("/api/state").json(), before.json())
        for path in (self.root / "state").glob("studio.sqlite3*"):
            self.assertNotIn(SESSION_KEY.encode(), path.read_bytes())
        self.start()
        fresh = self.status()
        self.assertEqual((fresh["keySource"], fresh["count"], fresh["recent"]), ("none", 0, []))
        self.assertEqual(self.client.get("/api/state").json(), before.json())

    def test_confirm_must_be_literal_true_and_ticket_is_single_use(self):
        self.configure()
        preview = self.preview()
        request = dict(DECISION, ticket=preview["ticket"])
        self.post("run", request, 422)
        for value in (False, 1, "true", None):
            self.post("run", dict(request, confirm=value), 422)
        self.call.assert_not_called()
        self.execute(preview)
        self.execute(preview, expected=409)
        self.call.assert_called_once()

    def test_invalid_settings_cannot_leak_or_clear_existing_key_or_change_zero_cap(self):
        self.configure(ceiling=0)
        self.post("settings", {"clearKey": 1}, 422)
        self.post("settings", dict(SETTINGS, models=dict(MODELS, judge="model-" + SESSION_KEY)), 422)
        status = self.status()
        self.assertEqual(status["keySource"], "session")
        self.assertEqual(status["models"], MODELS)
        self.assertNotIn(SESSION_KEY, json.dumps(status))
        self.execute(self.preview(), expected=429)
        self.call.assert_not_called()

    def test_changed_expired_and_reconfigured_previews_are_rejected(self):
        self.configure()
        preview = self.preview()
        self.execute(preview, dict(DECISION, payload={"passage": LINE + " Changes."}), 409)
        self.execute(preview, expected=409)
        with patch("backend.ai_service.time") as clock:
            clock.monotonic.return_value = 100
            preview = self.preview()
            clock.monotonic.return_value = 701
            self.execute(preview, expected=409)
        preview = self.preview()
        self.post("settings", dict(SETTINGS, ceiling=3))
        self.execute(preview, expected=409)
        preview = self.preview()
        cleared = self.post("settings", {"clearKey": True})
        self.assertEqual(cleared["keySource"], "none")
        self.execute(preview, expected=409)
        self.assertEqual(self.status()["count"], 0)
        self.call.assert_not_called()

    def test_provider_and_evidence_failures_consume_budget_without_leaking_errors(self):
        self.configure(ceiling=2)
        self.call.side_effect = [RuntimeError(SESSION_KEY + PRIVATE), reply(dict(VALUE, quote=PRIVATE))]
        for _ in range(2):
            preview = self.preview()
            self.execute(preview, expected=502)
            self.execute(preview, expected=409)
        self.post("settings", dict(SETTINGS, ceiling=2))
        self.execute(self.preview(), expected=429)
        status = self.status()
        self.assertFalse(status["busy"])
        self.assertEqual(status["count"], 2)
        self.assertEqual([r["status"] for r in status["recent"]], ["failed", "failed"])
        self.assertNotIn(SESSION_KEY, json.dumps(status))
        self.assertNotIn(PRIVATE, json.dumps(status))
        self.assertEqual(self.call.call_count, 2)

    def test_overlapping_run_and_configuration_are_blocked(self):
        self.configure()
        first, second = self.preview(), self.preview()
        entered, release = Event(), Event()

        def wait_for_release(*args):
            entered.set()
            if not release.wait(10):
                raise TimeoutError
            return reply(VALUE)

        self.call.side_effect = wait_for_release
        with ThreadPoolExecutor(max_workers=1) as pool:
            active = pool.submit(self.execute, first)
            try:
                self.assertTrue(entered.wait(5))
                self.assertTrue(self.status()["busy"])
                self.execute(second, expected=409)
                self.post("settings", {"clearKey": True}, 409)
            finally:
                release.set()
            self.assertEqual(active.result(timeout=5)["value"], VALUE)
        self.assertFalse(self.status()["busy"])
        self.assertEqual(self.status()["count"], 1)
        self.call.assert_called_once()

    def test_settings_and_request_validation(self):
        for changes in (dict(models={}), dict(models=dict(MODELS, judge=None)),
                        dict(models=dict(MODELS, answer="sk-pasted-secret")),
                        dict(limits=dict(LIMITS, decision=True)), dict(limits=dict(LIMITS, judge=32769)),
                        dict(ceiling=False), dict(ceiling=101), dict(ceiling=-1), dict(key="short"),
                        dict(key=SESSION_KEY + "\n"), dict(key=SESSION_KEY, models=dict(MODELS, author=SESSION_KEY)),
                        dict(base_url=ALTERNATE_URL)):
            self.post("settings", dict(SETTINGS, **changes), 422)
        for bad in ([], {}, dict(DECISION, endpoint=ALTERNATE_URL), dict(DECISION, operation=[]),
                    dict(DECISION, operation="unknown"), dict(DECISION, payload={"passage": "  "}),
                    dict(DECISION, payload={"passage": LINE, "notes": PRIVATE})):
            self.post("preview", bad, 422)
        self.post("unexpected", DECISION, 404)
        for raw, media, code in [(b'{"x":NaN}', "application/json", 400),
                                 (b'"\xff"', "application/json", 400), (b"{}", "text/plain", 415),
                                 (b" " * 16385, "application/json", 413)]:
            res = self.client.post("/api/ai/settings", content=raw, headers={**CLIENT, "content-type": media})
            self.assertEqual(res.status_code, code)
            if code == 413:
                self.assertIn("16 KiB", res.text)
        self.assertFalse(self.status()["ready"])
        self.call.assert_not_called()

    def test_local_header_and_same_origin_required_for_writes(self):
        self.configure()
        request = dict(DECISION, ticket=self.preview()["ticket"], confirm=True)
        for headers in ({}, {**CLIENT, "Origin": "https://example.invalid"},
                        {**CLIENT, "Origin": "http://127.0.0.1:7777"},
                        {**CLIENT, "Sec-Fetch-Site": "cross-site"}, {**CLIENT, "Host": "example.invalid"}):
            res = self.client.post("/api/ai/run", json=request, headers=headers)
            self.assertEqual(res.status_code, 403)
        self.call.assert_not_called()
        self.post("run", request)

    def test_official_key_and_session_override(self):
        self.start(OPENAI_API_KEY=OFFICIAL_KEY, STUDIO_AI_API_KEY=ALTERNATE_KEY)
        self.assertEqual(self.status()["keySource"], "environment")
        self.assertNotIn(OFFICIAL_KEY, json.dumps(self.status()))
        self.execute(self.preview())
        self.configure()
        self.execute(self.preview())
        self.post("settings", {"clearKey": True})
        self.execute(self.preview())
        configs = [item.args[0] for item in self.call.call_args_list]
        self.assertTrue(all(cfg.base_url == ai_provider.OPENAI_BASE for cfg in configs))
        self.assertEqual([cfg.key for cfg in configs], [OFFICIAL_KEY, SESSION_KEY, OFFICIAL_KEY])
        self.start(OPENAI_API_KEY=OFFICIAL_KEY, OPENAI_BASE_URL=ALTERNATE_URL)
        self.assertFalse(self.status()["ready"])
        self.execute(self.preview(), expected=409)
        self.call.assert_not_called()

    def test_compatible_endpoint_only_uses_its_own_key_on_the_wire(self):
        for key in ("", ALTERNATE_KEY):
            self.start(OPENAI_API_KEY=OFFICIAL_KEY, STUDIO_AI_BASE_URL=ALTERNATE_URL,
                       STUDIO_AI_API_KEY=key, STUDIO_AI_MODEL="local-model")
            self.assertEqual(self.status()["kind"], "compatible")
            self.post("settings", dict(SETTINGS, key=SESSION_KEY), 422)
            transport = Mock(return_value=httpx.Response(401, text=PRIVATE))
            self.service.call = partial(ai_provider.complete, transport=httpx.MockTransport(transport))
            self.execute(self.preview(), expected=401)
            transport.assert_called_once()
            request = transport.call_args.args[0]
            self.assertEqual(str(request.url), ALTERNATE_URL + "/chat/completions")
            self.assertEqual(request.headers.get("authorization"), "Bearer " + key if key else None)
            self.assertNotIn(OFFICIAL_KEY.encode(), request.content)
            self.assertEqual(self.status()["count"], 1)

    def test_invalid_server_url_disables_execution_and_hides_credentials(self):
        self.start(STUDIO_AI_BASE_URL="https://test:" + ALTERNATE_KEY + "@example.invalid/v1",
                   STUDIO_AI_MODEL="local-model", OPENAI_API_KEY=OFFICIAL_KEY)
        status = self.status()
        self.assertFalse(status["ready"])
        self.assertTrue(status["problem"])
        self.assertFalse(status["host"])
        self.assertNotIn(ALTERNATE_KEY, json.dumps(status))
        self.execute(self.preview(), expected=409)
        self.call.assert_not_called()

    def test_official_responses_api_sends_exact_preview_and_records_usage(self):
        self.start(OPENAI_API_KEY=OFFICIAL_KEY, STUDIO_AI_AUTHOR_MODEL="author-only")
        message = dict(type="message", content=[dict(type="output_text", text=json.dumps(VALUE))])
        output = dict(model="response-model", status="completed", output=[message],
                      usage=dict(input_tokens=202, output_tokens=31))
        transport = Mock(return_value=httpx.Response(200, json=output))
        self.service.call = partial(ai_provider.complete, transport=httpx.MockTransport(transport))
        preview = self.preview()
        result = self.execute(preview)
        transport.assert_called_once()
        request = transport.call_args.args[0]
        self.assertEqual(str(request.url), ai_provider.OPENAI_BASE + "/responses")
        self.assertEqual(request.headers["authorization"], "Bearer " + OFFICIAL_KEY)
        body = json.loads(request.content)
        self.assertFalse(body["store"])
        self.assertEqual(body["model"], "author-only")
        self.assertEqual(body["input"], preview["content"])
        self.assertEqual(body["instructions"], preview["system"])
        self.assertEqual(body["text"]["format"]["schema"], preview["schema"])
        self.assertEqual(body["max_output_tokens"], preview["maxTokens"])
        self.assertEqual(result["value"], VALUE)
        receipt = result["receipt"]
        self.assertEqual((receipt["model"], receipt["inputTokens"], receipt["outputTokens"]),
                         ("response-model", 202, 31))

    def test_match_preview_author_model_and_candidate_binding(self):
        self.assertTrue(self.status()["supportsMatch"])
        self.configure()
        payload = dict(draft=dict(RULE, prompt="How soon is follow-up?", evidence=[LINE]),
                       candidates=[dict(RULE, prompts=["When is the visit?"], evidence=[LINE])])
        request = dict(operation="match", payload=payload)
        value = dict(kind="existing", confidence="strong", indices=[0], reason="Same visits.", duplicates=[])
        self.call.return_value = reply(value)
        preview = self.preview(request)
        self.assertEqual(json.loads(preview["content"]), payload)
        self.assertEqual((preview["model"], preview["maxTokens"]), (MODELS["author"], LIMITS["questions"]))
        changed = dict(payload, candidates=[dict(payload["candidates"][0], prompts=[])])
        self.execute(preview, dict(request, payload=changed), 409)
        self.call.assert_not_called()
        result = self.execute(self.preview(request), request)
        self.assertEqual(result["value"], value)
        self.assertEqual(result["receipt"]["operation"], "match")
        self.assertNotIn(LINE, json.dumps(self.status()))
        self.call.return_value = reply(dict(value, indices=[1]))
        self.execute(self.preview(request), request, 502)

    def test_compose_binds_preview_to_paste_and_evidence_and_uses_author_budget(self):
        self.configure()
        data = dict(mode="paste", text="When is the first study visit?", evidence=["Schedule", LINE])
        request = dict(operation="compose", payload=data)
        prompt = dict(label="Timing", prompt=data["text"], kind="extraction_only",
                      element="Schedule", evidenceIndex=0,
                      criteria=[dict(text="Reports day 30.", importance="High", dimension="")])
        value = dict(missing="", drafts=[dict(RULE, category="Other", question=prompt,
                                               referenceAnswer="The first visit is on day 30.",
                                               quotes=[dict(sourceIndex=1, quote=LINE)])])
        self.call.return_value = reply(value)
        for change in [dict(text="Changed"), dict(evidence=[LINE]), dict(mode="idea")]:
            changed = dict(request, payload=dict(data, **change))
            self.execute(self.preview(request), changed, 409)
        self.call.assert_not_called()
        preview = self.preview(request)
        self.assertEqual(preview["maxTokens"], LIMITS["questions"])
        response = self.execute(preview, request)
        self.assertEqual(response["value"], value)
        self.assertEqual(response["receipt"]["operation"], "compose")
        self.assertEqual(self.call.call_args.args[0].model, MODELS["author"])
        self.assertEqual(json.loads(self.call.call_args.args[2]), data)
        self.execute(preview, request, 409)
        self.call.assert_called_once()
        self.assertNotIn(data["text"], json.dumps(self.status()))
        self.assertNotIn(value["drafts"][0]["referenceAnswer"], json.dumps(self.status()))
        self.call.return_value = reply(dict(missing="Add the missing passage.", drafts=[]))
        self.assertFalse(self.execute(self.preview(request), request)["value"]["drafts"])
        value["drafts"][0]["quotes"][0]["quote"] = data["text"]
        self.call.return_value = reply(value)
        self.execute(self.preview(request), request, 502)
        self.assertEqual(self.status()["count"], 3)

    def test_generation_answer_and_judging_use_separate_inputs_and_limits(self):
        self.configure()
        question = dict(id="P-001", prompt="When are visits scheduled?")
        answer = dict(id="P-001", answer="Day 30.", code="")
        criterion = dict(id="P-001/answer/1", text="Mentions day 30.", dimension="")
        grade = dict(question, **answer, criteria=[criterion])
        verdict = dict(id=criterion["id"], verdict="pass", rationale="The answer specifies day 30.")
        draft = dict(label="Timing", prompt=question["prompt"], kind="extraction_only", element="Schedule",
                     evidenceIndex=0, criteria=[dict(text=criterion["text"], importance="High", dimension="")])
        for op, role, payload, value in [
            ("questions", "author", dict(RULE, evidence=[LINE], count=1, difficulty="standard"), dict(questions=[draft])),
            ("answer", "answer", dict(instruction=LINE, questions=[question]), dict(answers=[answer])),
            ("judge", "judge", dict(questions=[grade]), dict(verdicts=[verdict])),
        ]:
            request = dict(operation=op, payload=payload)
            self.call.return_value = reply(value)
            preview = self.preview(request)
            self.assertEqual(self.execute(preview, request)["value"], value)
            cfg, _, content, _, limit = self.call.call_args.args
            self.assertEqual((cfg.model, limit), (MODELS[role], LIMITS[op]))
            self.assertEqual(json.loads(content), payload)
        self.post("preview", dict(operation="answer", payload=dict(instruction=LINE, questions=[grade])), 422)
        self.call.return_value = reply(dict(verdicts=[dict(verdict, id="P-002/answer/1")]))
        judge = dict(operation="judge", payload=dict(questions=[grade]))
        self.execute(self.preview(judge), judge, 502)
        self.assertEqual(self.status()["recent"][0]["status"], "failed")


if __name__ == "__main__":
    unittest.main()
