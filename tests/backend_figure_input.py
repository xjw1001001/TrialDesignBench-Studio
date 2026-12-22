"""Offline figure transcription, with a synthetic JPEG and in-process provider transports."""
from base64 import b64decode, b64encode
from functools import partial
import json
import os
from pathlib import Path
import tempfile
import time
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import ai_provider, plan_transport
from backend.ai_prompts import prepare, validate_result

with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {"STUDIO_DATA_DIR": directory}, clear=True):
    from backend.app import create_app


PREFIX = "data:image/jpeg;base64,"
# One synthetic gray pixel. There is no imaging-library dependency in these tests.
IMAGE = PREFIX + (
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwg"
    "JC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAA"
    "AAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z"
)
PAGE = {"page": 7, "image": IMAGE}
BODY = {"operation": "figure", "payload": PAGE}
VALUE = {"transcript": "Fixture A -> B [0.025]", "uncertainties": "none"}


def jpeg(data):
    return PREFIX + b64encode(data).decode("ascii")


class FigureContract(TestCase):
    def test_only_one_physical_page_and_local_jpeg(self):
        for page in (1, 800):
            payload = dict(PAGE, page=page)
            self.assertEqual(prepare("figure", payload)[1], payload)
        original = b64decode(IMAGE[len(PREFIX):])
        invalid = [None, {}, {"page": 7}, {"image": IMAGE}, dict(PAGE, question="extra"),
                   dict(PAGE, rubric=[]), dict(PAGE, answer="extra")]
        invalid.extend(dict(PAGE, page=p) for p in (0, 801, True, 7.0, "7", None))
        invalid.extend(dict(PAGE, image=i) for i in (
            None, [IMAGE], "https://example.invalid/page.jpg", "file:///page.jpg",
            IMAGE.replace("jpeg", "png"), PREFIX + "!!", IMAGE + "\n",
            jpeg(b"\xff\xd8\xff\xff\xd9"), jpeg(original[2:]), jpeg(original[:-2]),
        ))
        for i, payload in enumerate(invalid):
            with self.subTest(case=i), self.assertRaises(ValueError):
                prepare("figure", payload)

    def test_limit_applies_to_decoded_bytes_too(self):
        limit = 2 * 1024**2
        # Both sizes encode to the same number of base64 characters.
        data = b"\xff\xd8\xff" + bytes(limit - 5) + b"\xff\xd9"
        prepare("figure", dict(PAGE, image=jpeg(data)))
        with self.assertRaises(ValueError):
            prepare("figure", dict(PAGE, image=jpeg(data[:3] + b"x" + data[3:])))

    def test_output_requires_both_nonempty_fields_and_counts_utf16_units(self):
        boundary = {"transcript": "\U0001f4ca" * 2400, "uncertainties": "x" * 1600}
        self.assertEqual(validate_result("figure", PAGE, boundary), boundary)
        for value in (None, [], {}, {"transcript": "only"}, dict(VALUE, code="extra"),
                      dict(VALUE, transcript=" \t"), dict(VALUE, uncertainties=None),
                      dict(VALUE, transcript="a\0b"), dict(VALUE, uncertainties="x" * 1601),
                      dict(boundary, transcript=boundary["transcript"] + "x")):
            with self.assertRaises(ValueError):
                validate_result("figure", PAGE, value)


class FigureAPI(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        env = {"OPENAI_API_KEY": "synthetic-test-only", "STUDIO_AI_AUTHOR_MODEL": "test-author"}
        with patch.dict(os.environ, env, clear=True):
            app = create_app(storage=Path(tmp.name))
        self.client = TestClient(app, base_url="http://127.0.0.1:8765", headers={"x-studio-client": "local"})
        self.addCleanup(self.client.close)
        self.service = app.state.ai
        self.requests = []
        self.value = VALUE
        transport = httpx.MockTransport(self.respond)
        self.service.call = partial(ai_provider.complete, transport=transport)
        self.service.plan.call = partial(plan_transport.complete, transport=transport)

    def respond(self, req):
        self.requests.append((req.url.path, json.loads(req.content)))
        text = json.dumps(self.value)
        if req.url.path.endswith("/chat/completions"):
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": text}}]})
        result = {"model": "test-author", "status": "completed", "output": [
            {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}]}
        if self.requests[-1][1].get("stream"):
            event = json.dumps({"type": "response.completed", "response": result})
            return httpx.Response(200, headers={"content-type": "text/event-stream"},
                                  content=f"data: {event}\n\ndata: [DONE]\n\n".encode())
        return httpx.Response(200, json=result)

    def post(self, action, body, status=200):
        response = self.client.post("/api/ai/" + action, json=body)
        self.assertEqual(response.status_code, status, response.text[:300])
        return response.json()

    def test_preview_is_bound_to_page_and_jpeg_and_requires_confirmation(self):
        error = self.post("preview", dict(BODY, payload=dict(PAGE, question="extra")), 422)
        self.assertNotIn(IMAGE, json.dumps(error))
        alternate = jpeg(b64decode(IMAGE[len(PREFIX):]).replace(b"JFIF", b"TEST"))
        for change in ({"page": 8}, {"image": alternate}):
            preview = self.post("preview", BODY)
            run = dict(BODY, ticket=preview["ticket"], confirm=True)
            self.post("run", dict(run, confirm=False), 422)
            self.post("run", dict(run, payload={**PAGE, **change}), 409)
        self.assertNotIn(IMAGE, str(self.service.pending))
        self.assertEqual(self.requests, [])
        self.assertEqual(self.service.count, 0)

    def test_invalid_transcription_rejected_without_echo_or_retry(self):
        self.value = dict(VALUE, unexpected="rejected")
        run = dict(BODY, ticket=self.post("preview", BODY)["ticket"], confirm=True)
        error = self.post("run", run, 502)
        self.assertEqual(len(self.requests), 1)
        status = self.client.get("/api/ai/status").json()
        self.assertEqual(status["recent"][0]["status"], "failed")
        for private in (IMAGE, VALUE["transcript"]):
            self.assertNotIn(private, json.dumps([error, status]))

    def check_round_trip(self, kind):
        preview = self.post("preview", BODY)
        self.assertTrue(preview["status"]["supportsFigure"])
        self.assertEqual(preview["content"], PAGE)
        self.assertEqual(preview["model"], "test-author")
        self.assertGreaterEqual(preview["characters"], len(IMAGE))
        self.assertEqual(set(preview["schema"]["required"]), set(VALUE))
        self.assertFalse(preview["schema"]["additionalProperties"])
        self.assertEqual(self.requests, [])
        run = dict(BODY, ticket=preview["ticket"], confirm=True)
        result = self.post("run", run)
        self.post("run", run, 409)
        self.assertEqual(result["value"], VALUE)
        receipt = result["receipt"]
        self.assertEqual(receipt["requestHash"], preview["requestHash"])
        self.assertEqual((receipt["operation"], receipt["billing"], receipt["status"]),
                         ("figure", kind, "completed"))
        status = self.client.get("/api/ai/status").json()
        self.assertEqual(status["recent"], [receipt])
        for private in (IMAGE, VALUE["transcript"]):
            self.assertNotIn(private, json.dumps(status))
        [(path, sent)] = self.requests
        self.assertEqual(sent["model"], preview["model"])
        label = "Physical PDF page 7"
        if kind == "compatible":
            self.assertEqual(path, "/v1/chat/completions")
            self.assertEqual(sent["messages"], [
                {"role": "system", "content": preview["system"]},
                {"role": "user", "content": [{"type": "text", "text": label},
                    {"type": "image_url", "image_url": {"url": IMAGE, "detail": "high"}}]}])
            fmt = sent["response_format"]["json_schema"]
        else:
            self.assertEqual(path, "/v1/responses")
            self.assertFalse(sent["store"])
            self.assertEqual(sent.get("stream", False), kind == "chatgpt")
            self.assertEqual(sent["instructions"], preview["system"])
            self.assertEqual(sent["input"], [{"role": "user", "content": [
                {"type": "input_text", "text": label},
                {"type": "input_image", "image_url": IMAGE, "detail": "high"}]}])
            fmt = sent["text"]["format"]
        self.assertTrue(fmt["strict"])
        self.assertEqual(fmt["schema"], preview["schema"])

    def test_openai_responses(self):
        self.check_round_trip("openai")

    def test_chatgpt_plan_stream(self):
        plan = self.service.plan
        plan.current = {"id": "test"}
        plan.credentials = {"access_token": "synthetic-test-plan", "expires_at": time.time() + 3600,
                            "scopes": ["resource.invoke", "chatgpt.tokens.use.direct"]}
        plan.models = [{"slug": "test-author", "display_name": "Fixture"}]
        self.service._select_models()
        self.check_round_trip("chatgpt")

    def test_compatible_chat(self):
        self.service.kind = "compatible"
        self.service.url = "https://example.invalid/v1"
        self.service.env_key = ""
        self.check_round_trip("compatible")
