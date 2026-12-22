"""Entirely synthetic, offline authoring cycle. Runs against an installed wheel."""
from __future__ import annotations

from copy import deepcopy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from tdb_assist import chat_completions, compose_input, critic_input, invoke, prepare, validate_result

QUOTE = "The visit occurs on\nday 30."
SEARCH = {"query": "Timing of visit", "evidence": ["Overview", "Timing\n" + QUOTE], "difficulty": "standard"}
SELECTED = {"citations": [{"sourceIndex": 1, "quote": QUOTE}], "missing": ""}
ITEM = {
    "title": "Follow-up", "category": "Other", "rule": "Schedule the visit at day 30.",
    "scope": "Study visits", "exceptions": "", "referenceAnswer": "Schedule on the thirtieth day.",
    "quotes": [{"sourceIndex": 0, "quote": QUOTE}],
    "question": {
        "label": "Visit time", "prompt": "On which day is the study visit?",
        "kind": "extraction_only", "element": "Visit timing", "evidenceIndex": 0,
        "criteria": [{"text": "Specifies day 30.", "importance": "High", "dimension": ""}],
    },
}
DRAFT = {"missing": "", "drafts": [ITEM]}
CRITIQUE = {
    "findings": [{
        "category": "coverage", "severity": "low", "issue": "Equivalent wording.",
        "suggestion": "Explicitly accept ordinal dates too.", "criterionIndex": 0,
        "sourceIndex": 0, "quote": "day 30.",
    }],
    "challenges": [
        {"kind": kind, "expected": expected, "answer": answer, "reason": reason, "criterionIndex": 0}
        for kind, expected, answer, reason in (
            ("correct", "accept", "Day 30.", "Exact day."),
            ("alternative", "accept", "Thirtieth day.", "Equivalent day."),
            ("omission", "reject", "During the study.", "No day."),
            ("mistake", "reject", "Day 3.", "Wrong day."),
        )
    ],
}


class AuthoringTests(unittest.TestCase):
    def test_hard_default_and_private_review_handoff(self):
        search = {k: v for k, v in SEARCH.items() if k != "difficulty"}
        self.assertIn("Hard difficulty", prepare("evidence", search)[0])
        req = compose_input(search, SELECTED, text="Two linked decisions")
        self.assertEqual(req["difficulty"], "hard")
        self.assertIn("linked decisions", prepare("compose", req)[0])
        with self.assertRaisesRegex(ValueError, "separate checks"):
            validate_result("compose", req, DRAFT)
        incomplete = dict(drafts=[], missing="The protocol gives no rule for the second decision.")
        self.assertEqual(validate_result("compose", req, incomplete), incomplete)
        item = deepcopy(DRAFT)
        item["drafts"][0]["question"]["criteria"].append(
            dict(text="Identifies the downstream consequence.", dimension="", importance="Medium")
        )
        review = critic_input(req, item)
        self.assertNotIn("referenceAnswer", review)
        self.assertEqual(review["difficulty"], "hard")
        self.assertIn("hard-coded intermediate", prepare("critic", review)[0])
        self.assertNotIn("Hard difficulty", prepare("critic", dict(review, difficulty="standard"))[0])
        paste = compose_input(search, SELECTED, text="Existing item", mode="paste")
        self.assertEqual(paste["difficulty"], "standard")
        self.assertEqual(validate_result("compose", paste, DRAFT), DRAFT)

    def test_hard_questions_can_skip_but_never_exceed_quota(self):
        request = dict(title="Schedule", rule="Timing rule", exceptions="", scope="Visit", evidence=[QUOTE], count=1)
        self.assertIn("maximum", prepare("questions", request)[0])
        self.assertEqual(validate_result("questions", request, {"questions": []}), {"questions": []})
        with self.assertRaises(ValueError):
            validate_result("questions", dict(request, difficulty="standard"), {"questions": []})
        weak = deepcopy(ITEM["question"])
        weak["criteria"][0]["importance"] = "Low"
        weak["criteria"].append(dict(text="Gives a date.", importance="Medium", dimension=""))
        with self.assertRaisesRegex(ValueError, "High criterion"):
            validate_result("questions", request, {"questions": [weak]})
        weak["criteria"][0]["importance"] = "High"
        with self.assertRaises(ValueError):
            validate_result("questions", request, {"questions": [weak, dict(weak, prompt="Which timing?")]})

    def test_three_separate_human_approved_calls(self):
        approve = Mock(return_value=True)
        complete = Mock(side_effect=[SELECTED, DRAFT, CRITIQUE])

        def step(name, data):
            return invoke(name, data, approve=approve, complete=complete)

        selection = step("evidence", SEARCH)
        compose = compose_input(SEARCH, selection, text="Visit day")
        self.assertEqual(compose["evidence"], [QUOTE])
        draft = step("compose", compose)
        review = critic_input(compose, draft)
        self.assertNotIn("referenceAnswer", review)
        self.assertEqual(review["criteria"][0]["scoring"], "Add")
        self.assertEqual(step("critic", review), CRITIQUE)
        self.assertEqual([call.args[0].operation for call in approve.call_args_list],
                         ["evidence", "compose", "critic"])
        self.assertEqual(approve.call_args_list, complete.call_args_list)
        self.assertNotIn(SEARCH["query"], repr(complete.call_args_list))
        self.assertNotIn(ITEM["referenceAnswer"], complete.call_args.args[0].content)

    def test_reject_changes_to_original_source_or_fabricated_selection(self):
        for citation in ({"sourceIndex": 0, "quote": QUOTE}, {"sourceIndex": 2, "quote": QUOTE},
                         {"sourceIndex": True, "quote": QUOTE}, {"sourceIndex": 1, "quote": "day 31."},
                         {"sourceIndex": 1, "quote": QUOTE.replace("\n", " ")}):
            with self.subTest(citation=citation), self.assertRaises(ValueError):
                compose_input(SEARCH, dict(SELECTED, citations=[citation]), text="Timing")
        with self.assertRaises(ValueError):
            compose_input(SEARCH, dict(SELECTED, citations=SELECTED["citations"] * 2), text="Timing")

    def test_missing_is_a_stop_condition(self):
        gap = {"citations": [], "missing": "Provide the timing section."}
        self.assertEqual(validate_result("evidence", SEARCH, gap), gap)
        for invalid in [dict(gap, missing=" "), dict(SELECTED, missing="Conflicting references.")]:
            with self.assertRaises(ValueError):
                validate_result("evidence", SEARCH, invalid)
        with self.assertRaises(ValueError):
            compose_input(SEARCH, gap, text="Timing")
        with self.assertRaises(ValueError):
            critic_input(compose_input(SEARCH, SELECTED, text="Timing"), {"missing": "Page 2.", "drafts": []})

    def test_approval_must_be_explicit_and_bound_to_sent_json(self):
        complete = Mock(return_value=SELECTED)
        for choice in [None, 1, False, "approve"]:
            with self.assertRaises(PermissionError):
                invoke("evidence", SEARCH, approve=lambda _: choice, complete=complete)
        complete.assert_not_called()
        changed = deepcopy(SEARCH)

        def approve(preview):
            changed["evidence"][1] = "Replaced"
            self.assertEqual(json.loads(preview.content), SEARCH)
            return True

        self.assertEqual(invoke("evidence", changed, approve=approve, complete=complete), SELECTED)
        self.assertEqual(json.loads(complete.call_args.args[0].content), SEARCH)

    def test_reject_private_data_unknown_operations_and_oversized_payloads(self):
        for op, data in [
            ("answer", SEARCH), ("judge", SEARCH), ("evidence", dict(SEARCH, feedback="PRIVATE")),
            ("evidence", dict(SEARCH, evidence=["x"] * 81)), ("evidence", dict(SEARCH, evidence=["x" * 20001] * 2)),
            ("evidence", dict(SEARCH, query=" ")), ("evidence", dict(SEARCH, query="x" * 4001)),
        ]:
            with self.subTest(operation=op), self.assertRaises(ValueError) as caught:
                prepare(op, data)
            self.assertNotIn("PRIVATE", str(caught.exception))

    def test_reference_material_cannot_be_copied_into_public_prompt(self):
        compose = compose_input(SEARCH, SELECTED, text="Timing")
        for private in [ITEM["rule"], ITEM["referenceAnswer"], ITEM["question"]["criteria"][0]["text"]]:
            draft = deepcopy(DRAFT)
            draft["drafts"][0]["question"]["prompt"] += " " + private
            with self.assertRaises(ValueError):
                critic_input(compose, draft)


class AdapterTests(unittest.TestCase):
    def setUp(self):
        self.message = SimpleNamespace(content=json.dumps(SELECTED), role="assistant")
        self.choice = SimpleNamespace(finish_reason="stop", message=self.message)
        self.create = Mock(return_value=SimpleNamespace(choices=[self.choice]))
        self.complete = chat_completions(self.create, model="fake-model", max_tokens=800)

    def run_step(self):
        return invoke("evidence", SEARCH, approve=lambda _: True, complete=self.complete)

    def test_exact_chat_request(self):
        self.assertEqual(self.run_step(), SELECTED)
        self.create.assert_called_once()
        sent = self.create.call_args.kwargs
        system, content, schema = prepare("evidence", SEARCH)
        self.assertEqual(sent["messages"], [
            {"role": "system", "content": system}, {"role": "user", "content": content},
        ])
        self.assertEqual(sent["model"], "fake-model")
        self.assertEqual(sent["max_tokens"], 800)
        self.assertEqual(sent["response_format"]["json_schema"], {
            "name": "evidence", "strict": True, "schema": schema,
        })

    def test_refusal_truncation_duplicate_key_or_provider_error_fails_without_retry(self):
        self.choice.finish_reason = "length"
        with self.assertRaises(RuntimeError):
            self.run_step()
        self.choice.finish_reason = "stop"
        self.message.refusal = "PRIVATE"
        with self.assertRaises(RuntimeError):
            self.run_step()
        self.message.refusal = None
        self.message.content = '{"missing":"PRIVATE",' + json.dumps(SELECTED)[1:]
        with self.assertRaises(RuntimeError):
            self.run_step()
        self.create.side_effect = RuntimeError("PRIVATE")
        with self.assertRaises(RuntimeError) as caught:
            self.run_step()
        self.assertNotIn("PRIVATE", str(caught.exception))
        self.assertEqual(self.create.call_count, 4)


if __name__ == "__main__":
    unittest.main()
