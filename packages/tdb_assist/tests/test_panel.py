"""Synthetic review tests, with no provider traffic or case file writes."""
from copy import deepcopy
import json
import shutil
from threading import Barrier
import unittest
from unittest.mock import Mock, patch

from tdb_assist.panel import FIRST, REVIEW_AGAIN, adjudicate, ranked, remember, review_panel

QUOTE = "Eligible visits end on day 30."
OTHER = "A visit after day 30 is excluded."
PROMPT = {
    "id": "P-001", "design_element": "Others", "design_element_other": "Visit timing",
    "question_type": "extraction_only", "question": "Which day is the last eligible visit?",
    "referenceAnswer": "NEVER SEND",
    "rubrics": [{"artifact": "output.json", "dimension": "", "criteria": [
        {"criterion": "States day 31.", "importance": "High", "scoring": "Add", "note": "NEVER SEND"},
        {"criterion": "States day 30.", "importance": "High", "scoring": "Deduct"},
    ]}],
}
CASE = {
    "username": "NEVER SEND", "trial_id": "test-case",
    "comparison": {"username": "NEVER SEND", "trial_id": "test-case", "prompts": [PROMPT]},
}
ISSUE = dict(prompt="P-001", where="rubric 1", severity="error", summary="Incorrect upper limit.",
             before="States day 31.", proposed_fix="States day 30.", confidence="high",
             sourceIndex=0, quote=QUOTE, checkId=None)
GAP = dict(feature="Application of the upper limit", design_element="Others",
           design_element_other="Visit timing", question_type="extraction_only",
           question="Is a visit on day 31 eligible?", likely_wrong_answer="Yes.",
           rubric=[dict(dimension="", criterion="Excludes day 31.", importance="High", scoring="Add")],
           quote=QUOTE, sourceIndex=0, checkId=None, confidence="medium")
EMPTY = {"findings": [], "gaps": []}


def panel(**kwargs):
    args = dict(approve=lambda _: True, complete=lambda _: dict(findings=[ISSUE], gaps=[]))
    return review_panel(CASE, [QUOTE, OTHER], **{**args, **kwargs})


class PanelTests(unittest.TestCase):
    def test_concurrent_distinct_roles_merge_without_exposing_other_calls(self):
        original = deepcopy(CASE)
        barrier = Barrier(5, timeout=5)
        consented = []

        def approve(preview):
            consented.append(preview)
            return True

        def model(role):
            def respond(preview):
                barrier.wait()
                self.assertEqual(preview.operation, "review_" + role)
                self.assertEqual(len(consented), 5)
                self.assertIn(preview, consented)
                self.assertNotIn("NEVER SEND", preview.content)
                self.assertNotIn(ISSUE["summary"], preview.content)
                self.assertIn("Deduct", preview.content)
                schema = json.loads(preview.schema_json)
                self.assertFalse(schema["additionalProperties"])
                self.assertEqual(set(schema["required"]), {"findings", "gaps"})
                return dict(findings=[dict(ISSUE, proposed_fix=role + " fix")], gaps=[GAP] if role == "AF" else [])
            return respond

        report = panel(approve=approve, complete={role: model(role) for role in FIRST})
        self.assertEqual(len({p.system for p in consented}), 5)
        self.assertEqual(report["reviewers"], list(FIRST))
        issue, gap = report["findings"]
        self.assertEqual(issue["reviewers"], list(FIRST))
        self.assertEqual(len(issue["reports"]), 5)
        self.assertEqual(len({r["proposed_fix"] for r in issue["reports"]}), 5)
        self.assertEqual(gap["reports"][0]["rubric"], GAP["rubric"])
        self.assertEqual(gap["prompt"], "NEW")
        self.assertEqual(issue["verification"], "pending")
        self.assertEqual(CASE, original)

    def test_preview_refusal_blocks_entire_batch_and_errors_are_private(self):
        provider = Mock()
        with self.assertRaises(PermissionError):
            panel(approve=Mock(side_effect=[True] * 4 + [1]), complete=provider)
        provider.assert_not_called()
        with self.assertRaisesRegex(RuntimeError, "Reviewer") as error:
            panel(complete=Mock(side_effect=RuntimeError("PRIVATE")))
        self.assertNotIn("PRIVATE", str(error.exception))

    def test_rejects_unknown_references_unanchored_changes_and_invalid_proposals(self):
        invalid = [
            dict(ISSUE, sourceIndex=2), dict(ISSUE, quote="day 31"), dict(ISSUE, checkId="invented"),
            dict(ISSUE, sourceIndex=None, quote=""), dict(ISSUE, prompt="P-999"),
            dict(ISSUE, before="Invented wording"), dict(ISSUE, level="Highly"),
        ]
        for issue in invalid:
            with self.subTest(issue=issue), self.assertRaises(ValueError):
                panel(complete=lambda _: dict(findings=[issue], gaps=[]))
        for gap in (dict(GAP, sourceIndex=None, quote=""), dict(GAP, question=PROMPT["question"]),
                    dict(GAP, question_type="derivation_required")):
            with self.subTest(gap=gap), self.assertRaises(ValueError):
                panel(complete=lambda _: dict(findings=[], gaps=[gap]))

    def test_rereview_keeps_decisions_private_and_caps_reopened_item(self):
        item = panel()["findings"][0]
        judged = adjudicate(item, verdict="confirmed", level="Highly",
                            verified_by="Protocol p. 2", reason="Grades the boundary incorrectly")
        prior = [remember(judged, decision="declined", reason="NEVER SEND")]
        consent = Mock(return_value=True)
        result = panel(prior=prior, approve=consent)
        self.assertEqual(result["reviewers"], list(REVIEW_AGAIN))
        self.assertEqual(consent.call_count, 3)
        self.assertNotIn("NEVER SEND", consent.call_args.args[0].content)
        self.assertEqual(result["findings"], [])
        self.assertEqual(result["suppressed"][0]["id"], item["id"])
        again = panel(prior=prior, complete=lambda _: dict(
            findings=[dict(ISSUE, sourceIndex=1, quote=OTHER)], gaps=[]))["findings"][0]
        self.assertTrue(again["reopened"])
        checked = adjudicate(again, verdict="confirmed", level="Highly",
                             verified_by="Protocol p. 3", reason="New exclusion rule")
        self.assertEqual(checked["level"], "Moderate")
        with self.assertRaises(ValueError):
            panel(prior=[dict(prior[0], trial="other-trial")])

    def test_no_automatic_decisions_or_high_priority_without_verification(self):
        item, gap = panel(complete=lambda _: dict(findings=[ISSUE], gaps=[GAP]))["findings"]
        low = adjudicate(item, verdict="unverified", level="Highly", reason="More evidence needed")
        high = adjudicate(gap, verdict="confirmed", level="Highly", reason="New application",
                          verified_by="Protocol p. 2")
        rejected = adjudicate(item, verdict="not confirmed", reason="Proposed fix unsupported")
        self.assertEqual(low["level"], "Low")
        self.assertEqual(ranked([low, rejected, high]), [high, low])
        for row in (low, rejected, item):
            with self.assertRaises(ValueError):
                remember(row, decision="applied", reason="Approved")
        with self.assertRaises(ValueError):
            adjudicate(item, verdict="confirmed", reason="Vote of five")

    def test_prior_decision_does_not_hide_other_issues_or_new_questions_about_same_feature(self):
        first = panel(complete=lambda _: dict(findings=[ISSUE], gaps=[GAP]))["findings"]
        history = [remember(adjudicate(item, verdict="unverified", reason="More work needed"),
                            decision="skipped", reason="Skip these two") for item in first]
        issue = dict(ISSUE, summary="A second issue in the same span.")
        gap = dict(GAP, question="Which of days 30 and 31 is eligible?")
        result = panel(prior=history, complete=lambda _: dict(
            findings=[dict(ISSUE, summary="  INCORRECT   upper LIMIT. "), issue], gaps=[GAP, gap]))
        self.assertEqual({r["id"] for r in result["suppressed"]}, {r["id"] for r in first})
        self.assertEqual(len(result["findings"]), 2)
        self.assertTrue(all(not r["reopened"] for r in result["findings"]))

    def test_missing_reproduction_is_visible_even_with_empty_model_findings(self):
        case = deepcopy(CASE)
        case["comparison"]["prompts"][0]["question_type"] = "derivation_required"
        report = review_panel(case, [QUOTE], approve=lambda _: True,
                              complete=lambda _: EMPTY, rereview=True)
        self.assertEqual(report["missing_checks"], ["P-001"])
        self.assertEqual(report["reviewers"], list(REVIEW_AGAIN))

    def test_numerical_proposal_needs_a_matching_r_check(self):
        gap = dict(GAP, question_type="derivation_required", rubric=[
            dict(GAP["rubric"][0], dimension=d, criterion="Tests " + d)
            for d in ("Inputs used", "Calculated value", "Method")])
        item = panel(complete=lambda _: dict(findings=[], gaps=[gap]))["findings"][0]
        self.assertTrue(item["needs_r"])
        with self.assertRaisesRegex(ValueError, "R check"):
            adjudicate(item, verdict="confirmed", verified_by="p. 2", reason="Checked")

    @unittest.skipUnless(shutil.which("Rscript"), "Rscript is optional for text reviews")
    def test_failed_r_check_and_tampering_are_visible(self):
        case = deepcopy(CASE)
        q = case["comparison"]["prompts"][0]
        q.update(question_type="derivation_required", question="Calculate total alpha.")
        q["rubrics"][0]["criteria"] = [
            dict(criterion="Total alpha = 0.05.", importance="High", scoring="Add")
        ]
        source = "Allocate 0.010 and 0.015 to the two tests."
        check = dict(id="P-001:alpha", method="alpha_sum", inputs={"alphas": [0.01, 0.015]},
                     unit="probability", expected=0.05, tolerance=0.0001, source="Protocol p. 1")
        issue = dict(ISSUE, checkId=check["id"], before="Total alpha = 0.05.", quote=source,
                     summary="Total exceeds sum.", proposed_fix="Total alpha = 0.025.")
        approve = Mock(return_value=True)
        from tdb_assist.r_verify import verify_r
        with patch("tdb_assist.r_verify.verify_r", wraps=verify_r) as run:
            result = review_panel(case, [source], approve=approve, complete=lambda _: dict(
                findings=[issue], gaps=[]), r_checks=[check], rereview=True, reviewers=4)
            self.assertEqual(run.call_count, 1)
        self.assertEqual(result["reviewers"], ["AF", "BE", "C", "D"])
        self.assertEqual(result["missing_checks"], [])
        self.assertEqual(result["failed_checks"], [check["id"]])
        sent = json.loads(approve.call_args.args[0].content)
        self.assertAlmostEqual(sent["checks"][0]["actual"], 0.025)
        reports = result["r_reports"]
        with patch("tdb_assist.r_verify.verify_r", wraps=verify_r) as rerun:
            repeated = review_panel(case, [source], approve=approve, complete=lambda _: EMPTY, r_reports=reports)
            self.assertEqual(rerun.call_count, 1)
            self.assertEqual(repeated["failed_checks"], [check["id"]])
        reports[0]["checks"][0]["actual"] = 0.05
        consent = Mock(return_value=True)
        with self.assertRaises(ValueError):
            review_panel(case, [source], approve=consent, complete=lambda _: EMPTY, r_reports=reports)
        reports[0]["checks"][0].update(difference=0.0, passed=True)
        reports[0]["passed"] = True
        with self.assertRaisesRegex(ValueError, "fresh run"):
            review_panel(case, [source], approve=consent, complete=lambda _: EMPTY, r_reports=reports)
        consent.assert_not_called()
