"""Provider wire contract. Every HTTP request is intercepted in process."""
import json
from dataclasses import replace
from unittest import TestCase
from unittest.mock import patch

import httpx

from backend.ai_provider import OPENAI_BASE, Provider, ProviderError, complete, validate_provider


KEY = "dummy-no-network-secret-123"
OPENAI = Provider("openai", OPENAI_BASE, KEY, "example-mini")
LOCAL = Provider("compatible", "http://127.0.0.1:11434/v1/", "", "family/model:7b")
SCHEMA = {
    "type": "object", "properties": {"note": {"type": "string"}},
    "required": ["note"], "additionalProperties": False,
}
PROMPT = "Synthetic schedule, day 24."


def response(text='{"note":"评估"}'):
    return {
        "status": "completed", "model": "example-mini-2031-03-10",
        "usage": {"input_tokens": 61, "output_tokens": 14, "total_tokens": 75},
        "output": [
            {"type": "reasoning", "summary": []},
            {"type": "message", "role": "assistant", "status": "completed",
             "content": [{"type": "output_text", "text": text}]},
        ],
    }


def chat(text='{"note":"ready"}'):
    return {
        "model": "family/model:7b",
        "usage": {"prompt_tokens": 48, "completion_tokens": 11},
        "choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
    }


def run(config, callback, limit=1024):
    return complete(config, "Read the schedule.", PROMPT, SCHEMA, limit, transport=httpx.MockTransport(callback))


def send(data):
    return lambda req: httpx.Response(200, json=data)


class ProviderTransport(TestCase):
    def assert_rejected(self, config, callback, status=502, text=None):
        requests = []

        def handler(request):
            requests.append(request)
            return callback(request)

        with self.assertRaises(ProviderError) as err:
            run(config, handler)
        self.assertEqual(len(requests), 1)
        self.assertEqual(err.exception.status, status)
        self.assertNotIn(KEY, str(err.exception))
        self.assertNotIn(PROMPT, str(err.exception))
        if text:
            self.assertIn(text, str(err.exception))

    def test_responses_contract(self):
        requests = []

        def handler(req):
            requests.append(req)
            return httpx.Response(200, json=response())

        self.assertNotIn(KEY, repr(OPENAI))
        value = run(OPENAI, handler)
        self.assertEqual(value, {"value": {"note": "评估"}, "inputTokens": 61, "outputTokens": 14,
                                 "model": "example-mini-2031-03-10"})
        self.assertEqual(len(requests), 1)
        req = requests[0]
        self.assertEqual(req.method, "POST")
        self.assertEqual(str(req.url), OPENAI_BASE + "/responses")
        self.assertEqual(req.headers["Authorization"], "Bearer " + KEY)
        self.assertEqual(req.headers["accept-encoding"], "identity")
        self.assertNotIn(KEY.encode(), req.content)
        body = json.loads(req.content)
        self.assertIs(body["store"], False)
        self.assertEqual(body["instructions"], "Read the schedule.")
        self.assertEqual(body["input"], PROMPT)
        self.assertEqual(body["model"], OPENAI.model)
        self.assertEqual(body["max_output_tokens"], 1024)
        self.assertNotIn("tools", body)
        self.assertEqual(body["text"]["format"], {
            "name": "studio_result", "strict": True, "type": "json_schema", "schema": SCHEMA,
        })
        self.assertTrue(all(0 < n <= 120 for n in req.extensions["timeout"].values()))

    def test_compatible_contract_with_and_without_its_own_key(self):
        for key in ("", "separate-placeholder-secret"):
            with self.subTest(auth=bool(key)):
                def handler(req):
                    self.assertEqual(str(req.url), "http://127.0.0.1:11434/v1/chat/completions")
                    self.assertEqual(req.headers.get("authorization"), "Bearer " + key if key else None)
                    body = json.loads(req.content)
                    self.assertEqual(body["messages"], [
                        {"role": "system", "content": "Read the schedule."},
                        {"role": "user", "content": PROMPT},
                    ])
                    self.assertEqual(body["max_tokens"], 1024)
                    self.assertEqual(body["response_format"], {
                        "type": "json_schema",
                        "json_schema": {"name": "studio_result", "strict": True, "schema": SCHEMA},
                    })
                    return httpx.Response(200, json=chat())
                value = run(replace(LOCAL, key=key), handler)
                self.assertEqual(value, {"value": {"note": "ready"}, "inputTokens": 48,
                                         "outputTokens": 11, "model": LOCAL.model})

    def test_rejects_bad_configuration_before_request(self):
        configs = [
            replace(OPENAI, kind="other"), replace(OPENAI, base_url="https://different.example/v1"),
            replace(OPENAI, base_url=OPENAI_BASE + "/x"), replace(OPENAI, key=""),
            replace(OPENAI, model="bad\nname"), replace(OPENAI, key=KEY + "\r\nextra: x"),
            *(replace(LOCAL, base_url=url) for url in (
                "file:///home", "http://ordinary.example/v1", "http://localhost.fake.example/v1",
                "https://name:password@api.example", "https://a.test/v1?p=x",
                "https://a.test/v1#secret", "https://a.test/../x", "https://a.test:65536",
                "http://[::1", "http://[::1]other", "http://127.0.0.1\\evil", "https://a.test/%2e%2e",
            )),
        ]
        for i, config in enumerate(configs):
            with self.subTest(i=i), self.assertRaises(ProviderError):
                run(config, lambda req: self.fail("Unexpected request"))
        for limit in (False, 0, 32769, 1.2):
            with self.subTest(limit=limit), self.assertRaises(ProviderError):
                run(OPENAI, lambda req: self.fail("Unexpected request"), limit)
        validate_provider(replace(OPENAI, key=""), require_key=False)
        for url in ("http://localhost:8080/v1", "http://[::1]:9080", "https://api.example/llm/v1/"):
            validate_provider(replace(LOCAL, base_url=url))

    def test_no_retry_redirect_or_remote_message(self):
        for code, safe in [(302, 502), (307, 502), (400, 422), (401, 401), (403, 403),
                           (404, 422), (429, 429), (500, 502), (503, 502), (504, 504)]:
            with self.subTest(code=code):
                def handler(req):
                    return httpx.Response(code, headers={"location": "https://other.example"},
                                          json={"error": {"message": KEY + PROMPT}})
                self.assert_rejected(OPENAI, handler, safe)

    def test_network_and_timeout_diagnostics(self):
        for error, code in [(httpx.ReadTimeout, 504), (httpx.ConnectTimeout, 504),
                            (httpx.ConnectError, 502), (httpx.RemoteProtocolError, 502)]:
            with self.subTest(error=error):
                def handler(req):
                    raise error(KEY + PROMPT, request=req)
                self.assert_rejected(OPENAI, handler, code)
        with patch("backend.ai_provider.monotonic", side_effect=[1.0, 130.0]):
            self.assert_rejected(OPENAI, send(response()), 504)

    def test_rejects_refusals_and_unfinished_outputs(self):
        refused = response()
        refused["output"][-1]["content"] = [{"type": "refusal", "refusal": KEY + PROMPT}]
        self.assert_rejected(OPENAI, send(refused), 422, "declined")
        interrupted = dict(response(), status="incomplete", incomplete_details={"reason": "max_output_tokens"})
        self.assert_rejected(OPENAI, send(interrupted), 422, "output limit")
        refused_chat = chat()
        refused_chat["choices"][0]["message"].update(refusal=KEY + PROMPT)
        self.assert_rejected(LOCAL, send(refused_chat), 422, "declined")
        for reason in ("length", "content_filter", "tool_calls"):
            data = chat()
            data["choices"][0]["finish_reason"] = reason
            self.assert_rejected(LOCAL, send(data), 502 if reason == "tool_calls" else 422)

    def test_rejects_invalid_or_ambiguous_output(self):
        for raw in ["[]", "null", "x", '{"note": "a", "note": "b"}',
                    '{"note": 1e1000}', '{"note": NaN}', '{"note":"\\ud800"}']:
            self.assert_rejected(OPENAI, send(response(raw)))
        for data in ([], {"error": KEY}, {"status": "completed", "output": []}, {"usage": "x"}):
            self.assert_rejected(OPENAI, send(data))
        self.assert_rejected(OPENAI, lambda req: httpx.Response(200, content=b"\xff"))
        self.assert_rejected(LOCAL, send({"choices": []}))
        self.assert_rejected(LOCAL, send({"choices": chat()["choices"] * 2}))

    def test_never_returns_key_echoes_or_unsafe_model_metadata(self):
        for data in (
            response(json.dumps({"note": "embedded " + KEY})),
            response(json.dumps({KEY: "field name"})),
            dict(response(), model=KEY), dict(response(), model="<markup>"),
            dict(response(), model="model\nname"), dict(response(), model={}),
        ):
            self.assert_rejected(OPENAI, send(data))

    def test_usage_is_optional_and_never_invented(self):
        value = run(LOCAL, send({"choices": chat()["choices"]}))
        self.assertEqual(value, {"value": {"note": "ready"}, "inputTokens": None,
                                 "outputTokens": None, "model": LOCAL.model})
        value = run(OPENAI, send(dict(response(), usage={"input_tokens": -5, "output_tokens": True})))
        self.assertIsNone(value["inputTokens"])
        self.assertIsNone(value["outputTokens"])

    def test_size_bound_applies_without_content_length(self):
        def handler(req):
            return httpx.Response(200, content=iter([b"x" * 400, b"x" * 201]))
        with patch("backend.ai_provider.MAX_RESPONSE_BYTES", 600):
            self.assert_rejected(OPENAI, handler, 502, "MiB")
