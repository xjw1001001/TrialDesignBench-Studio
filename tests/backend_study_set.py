"""Offline whole-study authoring with fictional protocol pages and a mock provider."""
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.ai_prompts import prepare, validate_result
from backend.ai_service import AIService

OP = "study_set"
TOPICS = ["Hypotheses/Endpoints", "Sample size and power"]
QUOTAS = [dict(element=topic, count=1) for topic in TOPICS]
PAGES = ["Example protocol", "The score is measured\nat day 5.", "Group A has two places. Group B has four."]
REQUEST = dict(evidence=PAGES, quotas=QUOTAS, existing=["What is the allocation?"], difficulty="standard")
FIRST = dict(
    title="Assessment", category="Endpoints", rule="Measure the score at day five.",
    scope="Main comparison", exceptions="", referenceAnswer="The assessment is on day five.",
    quotes=[dict(sourceIndex=1, quote=PAGES[1])],
    question=dict(
        label="Timing", kind="extraction_only", element=TOPICS[0], evidenceIndex=1,
        prompt="When is the score measured?",
        criteria=[dict(text="Identifies day five.", importance="High", dimension="")],
    ),
)
SECOND = dict(
    title="Enrollment", category="Sample size", rule="Combine both group sizes.",
    scope="Both groups", exceptions="", referenceAnswer="Six places in total.",
    quotes=[dict(sourceIndex=2, quote=PAGES[2])],
    question=dict(
        label="Total", kind="derivation_required", element=TOPICS[1], evidenceIndex=2,
        prompt="Calculate the total places across groups in R.",
        criteria=[
            dict(text="Uses two and four.", importance="High", dimension="Inputs used"),
            dict(text="Adds both counts.", importance="Medium", dimension="Method"),
            dict(text="Reports exactly six.", importance="High", dimension="Calculated value"),
        ],
    ),
)
RESULT = dict(drafts=[FIRST, SECOND], missing=[])
GAPS = [
    dict(element=TOPICS[0], reason="Provide the assessment schedule."),
    dict(element=TOPICS[1], reason="Provide a separate enrollment rule."),
]


class StudySetTests(unittest.TestCase):
    def test_hard_default_checks_every_draft_and_preserves_gaps(self):
        hard = {k: v for k, v in REQUEST.items() if k != "difficulty"}
        self.assertIn("Hard difficulty", prepare(OP, hard)[0])
        self.assertNotIn("Hard difficulty", prepare(OP, REQUEST)[0])
        with self.assertRaisesRegex(ValueError, "separate checks"):
            validate_result(OP, hard, RESULT)
        for approved, gaps in [([SECOND], [GAPS[0]]), ([], GAPS)]:
            response = dict(drafts=approved, missing=gaps)
            self.assertEqual(validate_result(OP, hard, response), response)
            with self.assertRaises(ValueError):
                validate_result(OP, hard, dict(response, missing=[]))
        with self.assertRaises(ValueError):
            prepare(OP, dict(hard, difficulty="expert"))

    def test_preview_one_author_call_and_matching_ticket(self):
        with TemporaryDirectory() as tmp:
            call = Mock(return_value=dict(value=RESULT, model="author", inputTokens=42, outputTokens=12))
            service = AIService(Path(tmp), env={
                "STUDIO_AI_BASE_URL": "http://127.0.0.1:9999/v1",
                "STUDIO_AI_MODEL": "solver", "STUDIO_AI_AUTHOR_MODEL": "author",
            }, provider_call=call)
            body = dict(operation=OP, payload=REQUEST)
            preview = service.preview(body)
            self.assertTrue(preview["status"]["supportsStudySet"])
            self.assertEqual(preview["model"], "author")
            self.assertEqual(preview["maxTokens"], service.limits["answer"])
            self.assertEqual(json.loads(preview["content"]), REQUEST)
            self.assertNotIn(PAGES[1], preview["system"])
            schema = preview["schema"]["properties"]["drafts"]["items"]["properties"]
            self.assertEqual(schema["question"]["properties"]["element"]["enum"], TOPICS)
            run = dict(body, confirm=True, ticket=preview["ticket"])
            with self.assertRaises(HTTPException):
                service.execute(dict(run, confirm=False))
            with self.assertRaises(HTTPException):
                service.execute(dict(run, payload=dict(REQUEST, quotas=[QUOTAS[0]])))
            call.assert_not_called()
            run["ticket"] = service.preview(body)["ticket"]
            reply = service.execute(run)
            self.assertEqual(reply["value"], RESULT)
            self.assertEqual(reply["receipt"]["requestHash"], preview["requestHash"])
            self.assertNotIn(FIRST["referenceAnswer"], json.dumps(service.status()))
            with self.assertRaises(HTTPException):
                service.execute(run)
            call.assert_called_once()

    def test_payload_is_limited_to_protocol_pages_quotas_and_public_prompts(self):
        for change in [
            dict(evidence=[]), dict(evidence=[" "]), dict(evidence=["a"] * 801),
            dict(evidence=["x" * 40_001]), dict(evidence=["x" * 40_000] * 15 + ["x"]),
            dict(quotas=[]), dict(quotas=[dict(element="Other", count=1)]),
            dict(quotas=[QUOTAS[1]] * 2), dict(quotas=[dict(QUOTAS[0], count=6), QUOTAS[1]]),
            *(dict(quotas=[dict(QUOTAS[0], count=n)]) for n in (0, -1, 7, True, "1", 1.5)),
            dict(existing=["x"] * 101), dict(existing=["x" * 1_201]), dict(existing=[" "]),
            dict(existing=[{"prompt": "Public", "referenceAnswer": "PRIVATE"}]),
            dict(rubrics=["PRIVATE"]), dict(count=2, topics=TOPICS),
        ]:
            with self.subTest(fields=list(change)), self.assertRaises(ValueError) as caught:
                prepare(OP, dict(REQUEST, **change))
            self.assertNotIn("PRIVATE", str(caught.exception))
        prepare(OP, dict(REQUEST, evidence=["x" * 40_000] * 15, existing=[],
                         quotas=[dict(QUOTAS[0], count=6)]))

    def test_gaps_allow_fewer_complete_questions_including_none(self):
        for drafts, gaps in [([], GAPS), ([FIRST], [GAPS[1]]), ([SECOND], [GAPS[0]])]:
            result = dict(drafts=drafts, missing=gaps)
            self.assertEqual(validate_result(OP, REQUEST, result), result)
            for invalid in [[], gaps * 2, [dict(gaps[0], reason="  "), *gaps[1:]],
                            [*gaps, dict(element="Others", reason="Extra")]]:
                with self.assertRaises(ValueError):
                    validate_result(OP, REQUEST, dict(result, missing=invalid))
        for invalid in [dict(RESULT, missing=GAPS), dict(RESULT, missing=""),
                        dict(RESULT, drafts=[FIRST, SECOND, FIRST]), dict(RESULT, approved=True),
                        dict(drafts=[FIRST], missing=[GAPS[0]])]:
            with self.assertRaises(ValueError):
                validate_result(OP, REQUEST, invalid)

    def test_single_request_and_per_element_limits(self):
        one = dict(REQUEST, quotas=[QUOTAS[0]])
        single = dict(drafts=[FIRST], missing=[])
        self.assertEqual(validate_result(OP, one, single), single)
        with self.assertRaises(ValueError):
            validate_result(OP, one, dict(drafts=[SECOND], missing=[]))
        # The other topic still needs a question. Filling the total does not satisfy its quota.
        extra = dict(SECOND, question=dict(SECOND["question"], element=TOPICS[0]))
        with self.assertRaisesRegex(ValueError, "quota"):
            validate_result(OP, REQUEST, dict(drafts=[FIRST, extra], missing=[GAPS[1]]))
        two = dict(one, quotas=[dict(QUOTAS[0], count=2)])
        partial = dict(single, missing=[GAPS[0]])
        self.assertEqual(validate_result(OP, two, partial), partial)
        with self.assertRaises(ValueError):
            validate_result(OP, two, single)

    def test_others_uses_a_specific_design_element_but_reports_gaps_as_others(self):
        other = dict(element="Others", count=1)
        request = dict(REQUEST, quotas=[QUOTAS[1], other])
        item = dict(FIRST, question=dict(FIRST["question"], element="Assessment schedule"))
        result = dict(drafts=[SECOND, item], missing=[])
        self.assertEqual(validate_result(OP, request, result), result)
        gap = dict(element="Others", reason="No supported nonstandard design rule remains.")
        partial = dict(drafts=[SECOND], missing=[gap])
        self.assertEqual(validate_result(OP, request, partial), partial)
        props = prepare(OP, request)[2]["properties"]
        self.assertNotIn("enum", props["drafts"]["items"]["properties"]["question"]["properties"]["element"])
        self.assertEqual(props["missing"]["items"]["properties"]["element"]["enum"], [TOPICS[1], "Others"])
        for label in ("Others", " otherS ", "Other", TOPICS[0], TOPICS[1], TOPICS[0].lower()):
            candidate = dict(FIRST, question=dict(FIRST["question"], element=label))
            with self.subTest(element=label), self.assertRaises(ValueError):
                validate_result(OP, request, dict(result, drafts=[SECOND, candidate]))
        with self.assertRaises(ValueError):
            validate_result(OP, request, dict(partial, missing=[dict(gap, element="Assessment schedule")]))

    def test_primary_page_must_have_an_exact_quote_from_that_page(self):
        # The primary index is a position in the input, not an offset into the item's own quotes.
        self.assertEqual(validate_result(OP, REQUEST, RESULT), RESULT)
        for change in [
            dict(question=dict(FIRST["question"], evidenceIndex=0)),
            dict(quotes=[dict(sourceIndex=0, quote=PAGES[1])]),
            dict(quotes=[dict(sourceIndex=1, quote=PAGES[1].replace("\n", " "))]),
            dict(quotes=FIRST["quotes"] * 2), dict(quotes=[]),
            dict(question=dict(FIRST["question"], element="Interim analyses")),
        ]:
            with self.subTest(fields=list(change)), self.assertRaises(ValueError):
                validate_result(OP, REQUEST, dict(RESULT, drafts=[dict(FIRST, **change), SECOND]))

    def test_duplicate_prompts_cross_item_leaks_and_invalid_rubrics(self):
        other = FIRST["question"]
        original = SECOND["question"]
        for change in [
            dict(prompt=" ＷHEN  is the SCORE measured? "),
            dict(prompt="What is the\n ALLOCATION? "),
            *(dict(prompt=original["prompt"] + " " + value) for value in (
                FIRST["rule"], FIRST["referenceAnswer"], other["criteria"][0]["text"],
            )),
            dict(criteria=original["criteria"][:-1]),
            dict(criteria=original["criteria"] * 2),
            dict(kind="extraction_only"),
        ]:
            result = deepcopy(RESULT)
            result["drafts"][1]["question"].update(change)
            with self.subTest(fields=list(change)), self.assertRaises(ValueError):
                validate_result(OP, REQUEST, result)
