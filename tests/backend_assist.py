"""The packaged author operations share Studio's preview, consent, budget and role checks."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.ai_prompts import prepare
from backend.ai_service import AIService, ROLE_FOR
from packages import tdb_assist

QUOTE = "Week 3 counts."
PAYLOAD = {"query": "Which weeks count?", "evidence": ["Visits", "Visit window\n" + QUOTE]}
REQUEST = {"operation": "evidence", "payload": PAYLOAD}
RESULT = {"citations": [{"sourceIndex": 1, "quote": QUOTE}], "missing": ""}


class AssistantTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.call = Mock(return_value=dict(value=deepcopy(RESULT), model="fixture", inputTokens=8, outputTokens=4))
        self.service = AIService(Path(tmp.name), env={
            "STUDIO_AI_BASE_URL": "http://127.0.0.1:9999/v1",
            "STUDIO_AI_MODEL": "fixture",
            "STUDIO_AI_AUTHOR_MODEL": "author-fixture",
        }, provider_call=self.call)

    def test_evidence_is_an_author_call_with_a_matching_preview(self):
        self.assertTrue(self.service.status()["supportsEvidence"])
        # Studio adds image transcription and paper workflows to the portable text package.
        self.assertEqual(set(tdb_assist.OPERATIONS) | {"figure", "study_map", "plan_revision", "evidence_review"},
                         {op for op in ROLE_FOR if ROLE_FOR[op] == "author"})
        preview = self.service.preview(REQUEST)
        self.assertEqual((preview["system"], preview["content"], preview["schema"]),
                         tdb_assist.prepare("evidence", PAYLOAD))
        self.assertEqual(preview["model"], "author-fixture")
        self.assertEqual(preview["maxTokens"], self.service.limits["questions"])
        self.call.assert_not_called()
        body = dict(REQUEST, confirm=True, ticket=preview["ticket"])
        result = self.service.execute(body)
        self.assertEqual(result["value"], RESULT)
        self.assertEqual(result["receipt"]["requestHash"], preview["requestHash"])
        self.assertNotIn(QUOTE, json.dumps(self.service.status()))
        with self.assertRaises(HTTPException) as caught:
            self.service.execute(body)
        self.assertEqual(caught.exception.status_code, 409)
        self.call.assert_called_once()
        config, *raw = self.call.call_args.args
        self.assertEqual(config.model, "author-fixture")
        self.assertEqual(raw, [preview[k] for k in ("system", "content", "schema", "maxTokens")])

    def test_no_approval_or_changed_evidence_never_calls_provider(self):
        ticket = self.service.preview(REQUEST)["ticket"]
        with self.assertRaises(HTTPException):
            self.service.execute(dict(REQUEST, confirm=False, ticket=ticket))
        modified = dict(PAYLOAD, evidence=[QUOTE])
        with self.assertRaises(HTTPException) as caught:
            self.service.execute(dict(REQUEST, payload=modified, confirm=True, ticket=ticket))
        self.assertEqual(caught.exception.status_code, 409)
        self.call.assert_not_called()

    def test_invented_quote_fails_without_echoing_model_text(self):
        self.call.return_value["value"]["citations"][0]["quote"] = "PRIVATE"
        ticket = self.service.preview(REQUEST)["ticket"]
        with self.assertRaises(HTTPException) as caught:
            self.service.execute(dict(REQUEST, confirm=True, ticket=ticket))
        self.assertEqual(caught.exception.status_code, 502)
        self.assertNotIn("PRIVATE", caught.exception.detail)
        status = self.service.status()
        self.assertEqual(status["recent"][0]["status"], "failed")
        self.assertNotIn("PRIVATE", json.dumps(status))

    def test_answering_stays_separate_from_review_and_drafting(self):
        question = {"id": "P-001", "prompt": PAYLOAD["query"]}
        answer = {"questions": [question], "instruction": QUOTE}
        system, content, _ = prepare("answer", answer)
        self.assertNotIn("feedback loop", system)
        self.assertEqual(json.loads(content), answer)
        for key in ("referenceAnswer", "criteria", "feedback", "findings", "challenges"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                prepare("answer", dict(answer, questions=[{**question, key: "PRIVATE"}]))
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.service.preview(dict(REQUEST, payload={**PAYLOAD, key: "PRIVATE"}))
        self.call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
