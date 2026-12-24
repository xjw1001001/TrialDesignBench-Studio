"""Offline author proposals on a fictional pair of study documents."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from fastapi import HTTPException

from backend.ai_prompts import prepare, validate_result
from backend.ai_service import AIService
from backend.paper.author import OPERATIONS, validate_items

PAGES = [
    dict(doc="Protocol", page=1, text="Review before day six.\nEach of two groups has eight participants."),
    dict(doc="SAP", page=1, text="Review on or before day six."),
]
REF = dict(doc="Protocol", page=1, quote="Review before day six.")
SAP = dict(doc="SAP", page=1, quote=PAGES[1]["text"])
ITEM = dict(
    id="P-001", label="Timing", element="Interim analyses", kind="extraction_only",
    prompt="What is the last permitted day for review?", referenceAnswer="Day five, per protocol.",
    rule="Complete review within the first five days.", evidence=[REF],
    criteria=[dict(id="C-1", dimension="", text="Identifies day five per protocol.", importance="High", checks=[])],
)
BASE = dict(pages=PAGES, items=[ITEM], feedback="Add a derivation and separate the requirements.")
TOPIC = dict(id="T1", element=ITEM["element"], title="Deadline", rule=ITEM["rule"], depends=[], evidence=[REF])
MAP = dict(topics=[TOPIC, dict(TOPIC, id="T2", title="Boundary", depends=["T1"], evidence=[SAP],
                               rule="End of day six under SAP.")])
REVIEW = dict(BASE, feedback="", review="The answer uses day six, which failed criterion C-1.")
FINDING = dict(finding="Conflicting timing rules.", recommendation="Specify the document.", evidence=[REF, SAP])
DERIVATION = dict(
    id="", label="Total", element="Sample size and power", kind="derivation_required",
    prompt="Calculate total enrollment across both groups using R.",
    referenceAnswer="Sixteen participants in total.", rule="Multiply the group size by the number of groups.",
    evidence=[dict(REF, quote="Each of two groups has eight participants.")],
    criteria=[dict(id=f"c{i}", text=t, importance="High", dimension=d, checks=[])
              for i, (t, d) in enumerate([("Uses two groups with eight each.", "Inputs used"),
                                          ("Multiplies the two counts.", "Method"),
                                          ("Reports sixteen people.", "Calculated value")])],
)
SPLIT = dict(ITEM, criteria=[dict(ITEM["criteria"][0], checks=["States day five.", "Cites the protocol."])])


def plan(*changes):
    return {"changes": [dict(op=op, reason="Review the boundary.", item=q) for op, q in changes]}


class AuthorTests(unittest.TestCase):
    def test_author_role_budget_consent_and_untrusted_data(self):
        call = Mock()
        with TemporaryDirectory() as tmp:
            service = AIService(Path(tmp), env={
                "STUDIO_AI_BASE_URL": "http://127.0.0.1:9999/v1",
                "STUDIO_AI_MODEL": "solver", "STUDIO_AI_AUTHOR_MODEL": "author",
            }, provider_call=call)
            fixtures = {
                "study_map": (dict(BASE, items=[]), MAP),
                "plan_revision": (BASE, plan(("split_check", SPLIT))),
                "evidence_review": (REVIEW, FINDING),
            }
            self.assertEqual(OPERATIONS, set(fixtures))
            for op, (payload, expected) in fixtures.items():
                body = dict(operation=op, payload=payload)
                call.return_value = dict(value=expected, model="author", inputTokens=22, outputTokens=12)
                preview = service.preview(body)
                self.assertEqual(preview["model"], "author")
                self.assertEqual(json.loads(preview["content"]), payload)
                self.assertNotIn(REF["quote"], preview["system"])
                self.assertNotIn(BASE["feedback"], preview["system"])
                self.assertFalse(preview["schema"]["additionalProperties"])
                self.assertEqual(preview["schema"]["required"], list(expected))
                if op != "evidence_review":
                    self.assertEqual(preview["maxTokens"], service.limits["answer"])
                with self.assertRaises(HTTPException):
                    service.execute(dict(body, ticket=preview["ticket"], confirm=False))
                result = service.execute(dict(body, ticket=preview["ticket"], confirm=True))
                self.assertEqual(result["value"], expected)
            self.assertEqual(call.call_count, 3)
            self.assertNotIn(REF["quote"], json.dumps(service.status()))

    def test_input_scope_and_error_redaction(self):
        for op, payload in [
            ("study_map", BASE),
            ("study_map", dict(BASE, pages=[], items=[])),
            ("plan_revision", dict(BASE, feedback="  ")),
            ("plan_revision", dict(BASE, items=[dict(ITEM, unexpected="PRIVATE")])),
            ("plan_revision", dict(BASE, pages=[PAGES[0], PAGES[0]])),
            ("plan_revision", dict(BASE, pages=[dict(PAGES[0], text="x" * 600_001)])),
            ("evidence_review", dict(REVIEW, items=[])),
            ("evidence_review", dict(REVIEW, review="")),
        ]:
            with self.subTest(op=op), self.assertRaises(ValueError) as err:
                prepare(op, payload)
            self.assertNotIn("PRIVATE", str(err.exception))

    def test_exact_document_page_and_quote_even_when_pages_share_numbers(self):
        for bad in [dict(REF, doc="SAP"), dict(REF, page=2), dict(REF, quote="Review  before day six."),
                    dict(REF, quote="PRIVATE")]:
            with self.assertRaises(ValueError) as err:
                validate_result("evidence_review", REVIEW, dict(FINDING, evidence=[bad]))
            self.assertNotIn("PRIVATE", str(err.exception))
        missing = dict(finding="Insufficient details.", recommendation="Request a calendar.", evidence=[])
        self.assertEqual(validate_result("evidence_review", REVIEW, missing), missing)

    def test_dag_and_citations(self):
        request = dict(BASE, items=[])
        self.assertEqual(validate_result("study_map", request, MAP), MAP)
        for modified in [dict(TOPIC, depends=["T2"]), dict(TOPIC, depends=["absent"]),
                         dict(TOPIC, id="T2"), dict(TOPIC, title="Boundary"),
                         dict(TOPIC, evidence=[]), dict(TOPIC, evidence=[SAP, SAP])]:
            with self.assertRaises(ValueError):
                validate_result("study_map", request, dict(topics=[modified, MAP["topics"][1]]))

    def test_import_and_whole_paper_integrity(self):
        validate_items([], [])
        validate_items([dict(ITEM, referenceAnswer="", rule="", evidence=[])], [])
        added = dict(DERIVATION, id="N-01")
        validate_items([ITEM, added], PAGES)
        for bad in [
            dict(added, id=ITEM["id"]), dict(added, prompt="\n" + ITEM["prompt"].upper()),
            dict(added, criteria=added["criteria"][:-1]), dict(added, kind="extraction_only"),
            dict(added, criteria=added["criteria"] * 2),
            dict(added, prompt="Question? " + ITEM["criteria"][0]["text"].lower()),
            dict(added, prompt="Example " + ITEM["referenceAnswer"]), dict(added, prompt=ITEM["rule"]),
            dict(added, evidence=[dict(REF, page=2)]),
        ]:
            with self.assertRaises(ValueError):
                validate_items([ITEM, bad], PAGES)

    def test_multiple_selectable_changes_and_server_assigned_id(self):
        data = plan(("add_item", DERIVATION), ("split_check", SPLIT))
        saved = validate_result("plan_revision", BASE, data)
        self.assertEqual(saved["changes"][0]["item"]["id"], "N-01")
        self.assertEqual(data["changes"][0]["item"]["id"], "")
        self.assertEqual(validate_result("plan_revision", BASE, saved), saved)
        old = dict(ITEM, id="N-01")
        both = plan(("set_aside", old), ("add_item", DERIVATION))
        after = validate_result("plan_revision", dict(BASE, items=[old]), both)
        self.assertEqual(after["changes"][1]["item"]["id"], "N-02")
        after = validate_result("plan_revision", dict(BASE, retired=["N-01", "N-02"]), data)
        self.assertEqual(after["changes"][0]["item"]["id"], "N-03")

    def test_imported_incomplete_derivation_can_be_repaired_without_losing_dimensions(self):
        legacy = dict(DERIVATION, id="P-003", criteria=DERIVATION["criteria"][:1])
        validate_items([legacy], PAGES, prior=[legacy])
        expanded = dict(legacy, criteria=DERIVATION["criteria"][:2])
        validate_items([expanded], PAGES, prior=[legacy])
        validate_items([dict(DERIVATION, id=legacy["id"])], PAGES, prior=[expanded])
        prepare("evidence_review", dict(REVIEW, items=[legacy]))
        with self.assertRaisesRegex(ValueError, "dimensions"):
            validate_items([legacy], PAGES, prior=[expanded])
        with self.assertRaisesRegex(ValueError, "dimensions"):
            validate_items([dict(legacy, id="N-01")], PAGES, prior=[legacy])

    def test_public_task_and_private_edits_are_distinct(self):
        rewritten = dict(ITEM, prompt="Give the latest review day under the protocol.")
        new = dict(ITEM["criteria"][0], text="Accept either day when correctly attributed.")
        edited = dict(ITEM, criteria=[new], evidence=[REF, SAP])
        for op, item in [("edit_criteria", edited), ("rewrite", rewritten), ("set_aside", ITEM)]:
            result = plan((op, item))
            self.assertEqual(validate_result("plan_revision", BASE, result), result)
        for op, item in [
            ("edit_criteria", dict(edited, prompt=rewritten["prompt"])),
            ("rewrite", ITEM), ("set_aside", rewritten), ("set_aside", dict(ITEM, id="unknown")),
            ("rewrite", dict(rewritten, evidence=[])),
            ("add_item", dict(DERIVATION, prompt=ITEM["prompt"])),
            ("add_item", dict(DERIVATION, rule="")),
            ("add_item", dict(DERIVATION, id=ITEM["id"])),
            ("split_check", dict(SPLIT, prompt=rewritten["prompt"])),
            ("split_check", dict(SPLIT, criteria=[dict(SPLIT["criteria"][0], importance="Medium")])),
            ("split_check", dict(SPLIT, criteria=[dict(SPLIT["criteria"][0], checks=["A", "a"])])),
            ("split_check", ITEM),
        ]:
            with self.subTest(op=op), self.assertRaises(ValueError):
                validate_result("plan_revision", BASE, plan((op, item)))
        with self.assertRaises(ValueError):
            validate_result("plan_revision", BASE, plan(("set_aside", ITEM), ("rewrite", rewritten)))

    def test_private_text_from_replaced_or_removed_item_stays_private(self):
        for source in [ITEM["referenceAnswer"], ITEM["criteria"][0]["text"], ITEM["rule"]]:
            leaking = dict(DERIVATION, prompt="What is the result? " + source)
            with self.assertRaisesRegex(ValueError, "private"):
                validate_result("plan_revision", BASE, plan(("set_aside", ITEM), ("add_item", leaking)))
            with self.assertRaisesRegex(ValueError, "private"):
                validate_items([dict(leaking, id="N-03")], PAGES, prior=[ITEM])


if __name__ == "__main__":
    unittest.main()
