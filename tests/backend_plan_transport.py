"""ChatGPT plan request/response contract. All traffic is simulated in process."""
import json
from unittest import TestCase
from unittest.mock import patch

import httpx

from backend.ai_provider import ProviderError
from backend.plan_transport import complete, list_models

TOKEN = "synthetic-oauth-token.test"
PROMPT = "Fictional study"
SCHEMA = {"type": "object", "properties": {"title": {"type": "string"}},
          "required": ["title"], "additionalProperties": False}


def stream(*events, step=31):
    data = b": heartbeat\r\n\r\n"
    for obj in events:
        data += (b"event: " + obj["type"].encode() + b"\r\ndata: "
                 + json.dumps(obj, ensure_ascii=False).encode() + b"\r\n\r\n")
    data += b"data: [DONE]\r\n\r\n"
    return httpx.Response(200, headers={"Content-Type": "text/event-stream"},
                          content=iter(data[i:i+step] for i in range(0, len(data), step)))


def done(**kwargs):
    return {"type": "response.completed", "response": {"status": "completed", **kwargs}}


def answer(text='{"title":"测试"}'):
    return done(model="test-002", usage={"input_tokens": 69, "output_tokens": 18}, output=[
        {"type": "reasoning", "summary": []},
        {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}])


def run(handler, token=TOKEN, model="test"):
    return complete(token, model, "Use the study.", PROMPT, SCHEMA, transport=httpx.MockTransport(handler))


class PlanTransport(TestCase):
    def reject(self, handler, status=502):
        seen = []

        def once(req):
            seen.append(req)
            return handler(req)

        with self.assertRaises(ProviderError) as err:
            run(once)
        self.assertEqual(len(seen), 1)
        self.assertNotIn(TOKEN, str(err.exception))
        self.assertNotIn(PROMPT, str(err.exception))
        self.assertEqual(err.exception.status, status)
        return err.exception

    def test_models_only_listed_ordered_unique_safe_fields(self):
        def catalog(req):
            self.assertEqual(str(req.url), "https://api.openai.com/v1/models")
            self.assertEqual(req.headers["Authorization"], "Bearer " + TOKEN)
            self.assertEqual(req.method, "GET")
            self.assertEqual(req.content, b"")
            return httpx.Response(200, json={"models": [
                {"slug": "test-2", "visibility": "list", "display_name": "Test B", "internal": TOKEN},
                {"slug": "test-2", "visibility": "list", "display_name": "Alias"},
                {"slug": "test-3", "visibility": "hide", "display_name": "Invisible"},
                {"slug": "test-4"},
                {"slug": TOKEN, "visibility": "list"},
                {"slug": "bad name", "visibility": "list"},
                {"slug": "test-5", "visibility": "list", "display_name": TOKEN},
                {"slug": "test-6", "visibility": "list", "display_name": "bad\nname"},
                {"slug": "test-1", "visibility": "list", "display_name": "Test A"},
            ]})
        self.assertEqual(list_models(TOKEN, transport=httpx.MockTransport(catalog)),
                         [{"slug": "test-2", "display_name": "Test B"},
                          {"slug": "test-1", "display_name": "Test A"}])

    def test_catalog_empty_and_wrong_format(self):
        def catalog(data):
            return list_models(TOKEN, transport=httpx.MockTransport(lambda req: httpx.Response(200, json=data)))
        self.assertEqual(catalog({"models": []}), [])
        for value in ({"data": []}, {"models": 1}, []):
            with self.assertRaises(ProviderError):
                catalog(value)

    def test_structured_responses_wire_and_unicode_chunk_boundaries(self):
        def handler(req):
            self.assertEqual(req.method, "POST")
            self.assertEqual(str(req.url), "https://api.openai.com/v1/responses")
            self.assertEqual(req.headers["Authorization"], "Bearer " + TOKEN)
            self.assertEqual(req.headers["Accept"], "text/event-stream")
            self.assertEqual(req.headers["Accept-Encoding"], "identity")
            self.assertTrue(all(0 < n <= 120 for n in req.extensions["timeout"].values()))
            self.assertEqual(json.loads(req.content), {
                "model": "test", "instructions": "Use the study.",
                "input": [{"role": "user", "content": PROMPT}], "store": False, "stream": True,
                "text": {"format": {"type": "json_schema", "name": "studio_result",
                                    "schema": SCHEMA, "strict": True}},
            })
            return stream({"type": "response.created"}, answer(), step=1)
        self.assertEqual(run(handler), {"model": "test-002", "inputTokens": 69,
                                        "outputTokens": 18, "value": {"title": "测试"}})

    def test_completed_deltas_and_unknown_usage(self):
        events = [{"type": "response.output_text.delta", "delta": s} for s in ('{"title":', '"abc"}')]
        created = {"type": "response.created", "response": {"model": "test-resolved"}}
        self.assertEqual(run(lambda req: stream(created, *events, done())),
                         {"model": "test-resolved", "value": {"title": "abc"}, "inputTokens": None,
                          "outputTokens": None})
        self.reject(lambda req: stream(*events, done()))
        self.reject(lambda req: stream(*events))
        self.reject(lambda req: stream(*events, {"type": "response.incomplete"}), 422)
        self.reject(lambda req: stream(*events, done(status="failed")))

    def test_failed_stream_after_valid_json_preserves_usage_code(self):
        first = {"type": "response.output_text.delta", "delta": '{"title":"abc"}'}
        for status, suffix in [(429, "limit_exceeded"), (503, "unavailable")]:
            code = "subscription_sharing_usage_" + suffix
            failed = {"type": "response.failed", "response": {"error": {"code": code, "message": TOKEN}}}
            error = self.reject(lambda req: stream(first, failed, answer()), status)
            self.assertEqual(error.code, code)
            self.assertEqual(error.http_status, 200)
            self.assertEqual(error.shape, "error")
        self.reject(lambda req: stream(first, {"type": "error", "code": "subscription_sharing_invalid_user"}), 401)

    def test_admission_errors_are_sanitized_and_no_redirects(self):
        for code in (401, 403, 429, 503, 307):
            msg = self.reject(lambda req: httpx.Response(
                code, headers={"location": "https://elsewhere.invalid", "x-request-id": "req_abc"},
                json={"detail": TOKEN + PROMPT}), 502 if code == 307 else code)
            self.assertEqual(msg.http_status, code)
            self.assertEqual(msg.request_id, "req_abc")
            self.assertEqual(msg.shape, "detail")
        code = "subscription_sharing_unsupported_capability"
        msg = self.reject(lambda req: httpx.Response(400, json={"error": {
            "code": code, "param": "text.format", "message": TOKEN}}), 400)
        self.assertEqual(msg.param, "text.format")
        self.assertEqual(msg.code, code)
        self.reject(lambda req: httpx.Response(403, content=b"not-json"), 403)

    def test_bad_credentials_and_models_cannot_send(self):
        for token, model in (("sk-fake-not-a-plan-token", "test"), ("bad\r\nheader", "test"),
                             (TOKEN, "bad model"), (TOKEN, TOKEN), ("", "test")):
            with self.assertRaises(ProviderError):
                run(lambda req: self.fail("Unexpected request"), token, model)

    def test_bad_payloads_and_secret_echoes_never_return(self):
        for raw in ("[]", "null", "x", '{"title":1,"title":2}', '{"title":NaN}',
                    '{"title":"\\ud800"}', json.dumps({"title": TOKEN})):
            self.reject(lambda req: stream(answer(raw)))
        self.reject(lambda req: stream(done(model=TOKEN)))
        self.reject(lambda req: stream(done(output=[{"type": "function_call"}])))
        self.reject(lambda req: stream({"type": "response.refusal.delta", "delta": TOKEN}), 422)
        self.reject(lambda req: httpx.Response(200, json=answer()))
        self.reject(lambda req: httpx.Response(200, content=b"data: \xff\n\n"))

    def test_stream_and_catalog_size_and_deadline(self):
        with patch("backend.plan_transport.MAX_STREAM_BYTES", 40):
            self.reject(lambda req: stream(answer()))
        with patch("backend.plan_transport.MAX_RESPONSE_BYTES", 8):
            with self.assertRaises(ProviderError):
                list_models(TOKEN, transport=httpx.MockTransport(
                    lambda req: httpx.Response(200, json={"models": []})))
        with patch("backend.plan_transport.monotonic", side_effect=[0.0, 200.0]):
            self.reject(lambda req: stream(answer()), 504)

    def test_active_solver_stream_can_exceed_two_minutes_but_never_retries(self):
        seen = []

        def handle(req):
            seen.append(req)
            self.assertEqual(req.extensions["timeout"]["read"], 90)
            return stream(answer(), step=100000)

        def solve():
            return complete(TOKEN, "test", "Use only the protocol.", PROMPT, SCHEMA,
                            transport=httpx.MockTransport(handle), solver=True)

        with patch("backend.plan_transport.monotonic", side_effect=[0.0, 122.0]):
            self.assertEqual(solve()["value"], {"title": "测试"})
        self.assertEqual(len(seen), 1)
        with patch("backend.plan_transport.monotonic", side_effect=[0.0, 301.0]):
            with self.assertRaises(ProviderError) as err:
                solve()
        self.assertEqual(err.exception.status, 504)
        self.assertEqual(len(seen), 2)

    def test_network_errors_do_not_trigger_a_retry(self):
        for exc, status in ((httpx.ReadTimeout, 504), (httpx.ConnectError, 502)):
            def failed(req):
                raise exc(TOKEN, request=req)
            self.reject(failed, status)
