"""Only simulated ballots, temporary ZIPs and upstream FakeJudge results."""

from copy import deepcopy
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from backend.judge_calibration.export import archive
from backend.judge_calibration.model import (
    Assignment, Ballot, ballot, bundle, new_round, sign, verify_record, view,
)
from backend.judge_calibration.report import read_report
from backend.scoring_policy import channel


def signed_example(revision="1"):
    source = Path(__file__).parents[1] / "backend/judge_calibration/examples.json"
    item = json.loads(source.read_bytes())[0]
    item["revision"] = revision
    item["variants"][0]["rationale"] = "PRIVATE_SIMULATED_HYPOTHESIS"
    assignment = Assignment(
        author="sim-author", reviewers=["sim-one", "sim-two"], verified=True, item=item,
    )
    record = new_round(assignment)
    answers = assignment.item.answers()
    for slot, panel in enumerate(record["panels"]):
        for case, index in zip(panel["aliases"], panel["order"], strict=True):
            answer = answers[index]
            marks = {
                c.id: {"verdict": "pass", "reason": "Simulated label."}
                for c in assignment.item.criteria
            }
            if "imputed" in answer["inputs_used"]:
                marks["penalty"]["verdict"] = "fail"
            if answer["calculated_value"] == "20.3%":
                marks["value"]["verdict"] = "fail"
            ballot(record, slot, Ballot(case=case, marks=marks), True)
    fingerprint, _ = bundle(record)
    for slot in range(2):
        sign(record, slot, fingerprint)
    return record


class SignedExportTests(unittest.TestCase):
    def test_prototype_round_can_be_inspected_but_never_released(self):
        record = signed_example()
        del record["releaseFormat"]
        # The prototype copied identical private comments into the rationale.
        fingerprint, rows = bundle(record)
        self.assertEqual(rows[0]["results"]["inputs"]["final"]["reason"], "Simulated label.")
        for panel in record["panels"]:
            panel["signed"]["digest"] = fingerprint
        verify_record(record)
        self.assertTrue(view(record, "owner")["prototype"])
        with self.assertRaisesRegex(ValueError, "prototype"):
            archive(record)

    def test_export_is_deterministic_and_rechecks_the_signed_content(self):
        record = signed_example()
        raw = archive(record)
        self.assertEqual(raw, archive(record))
        with ZipFile(io.BytesIO(raw)) as z:
            self.assertEqual(
                {Path(name).name for name in z.namelist()},
                {"question.json", "labels.json", "output.json", "output.R"},
            )
            handoff = b"".join(z.read(n) for n in z.namelist())
            self.assertNotIn(b"PRIVATE_SIMULATED_HYPOTHESIS", handoff)
            self.assertNotIn(b"Simulated label.", handoff)
            self.assertIn(b"Specified error present.", handoff)
            self.assertIn(b"Specified error absent.", handoff)
        for field in ("source", "prompt", "split", "revision"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                altered = deepcopy(record)
                altered["data"]["item"][field] = "holdout"
                archive(altered)
        for field in ("text", "importance", "scoring"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                altered = deepcopy(record)
                criterion = altered["data"]["item"]["criteria"][0]
                criterion[field] = {"text": "Changed", "importance": "Low", "scoring": "Deduct"}[field]
                archive(altered)
        for signature in (None, {}, {"name": "sim-one", "digest": "0" * 64}):
            with self.subTest(signature=signature), self.assertRaises(ValueError):
                altered = deepcopy(record)
                altered["panels"][0]["signed"] = signature
                archive(altered)


@unittest.skipUnless(channel() == "2", "Requires the pinned TDB 1.8.0 environment")
class CalibrationReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from trialdesignbench.calibration import calibrate_judges
        from trialdesignbench.judge import FakeJudge

        cls.record = signed_example()
        with TemporaryDirectory() as temp, ZipFile(io.BytesIO(archive(cls.record))) as z:
            z.extractall(temp)
            run = calibrate_judges(
                Path(temp),
                [
                    lambda: FakeJudge(default="pass"),
                    lambda: FakeJudge({"inputs": "unclear", "method": "error"}),
                ],
                repeats=2, split="dev", concurrency=1,
            )
            cls.report = json.loads(run.report.model_dump_json())

    def test_native_multi_judge_report_is_read_only(self):
        record, payload = deepcopy(self.record), deepcopy(self.report)
        result = read_report(record, payload)
        first, second = result["judges"]
        self.assertEqual(result["calibration_set"]["reviewed_answers"], 6)
        self.assertEqual(first["overall"]["verdicts"], 48)
        self.assertEqual(first["by_scoring"]["Deduct"]["false_accept"], 2)
        self.assertEqual(second["overall"]["unclear"], 12)
        self.assertEqual(second["overall"]["error"], 12)
        self.assertEqual(record, self.record)
        self.assertEqual(payload, self.report)

    def reject(self, changes):
        for field, value in changes:
            with self.subTest(field=field, value=str(value)[:40]):
                changed = deepcopy(self.report)
                path = field.split(".")
                target = changed
                for part in path[:-1]:
                    target = target[int(part)] if isinstance(target, list) else target[part]
                if value is None:
                    del target[path[-1]]
                else:
                    target[path[-1]] = value
                with self.assertRaises(ValueError):
                    read_report(self.record, changed)

    def test_all_schema_markers_are_explicit_and_current(self):
        sections = (
            "", "calibration_set.", "judges.0.", "judges.0.judge.", "judges.0.overall.",
            "judges.0.by_split.dev.", "judges.0.by_scoring.Add.", "judges.0.judgments.0.",
        )
        self.reject((s + "schema_version", v) for s in sections for v in (None, "1"))
        self.reject([
            ("package_version", "1.7.3"), ("scoring_version", "1"), ("judges", []),
            ("repeats", 0), ("repeats", "2"), ("judges.0.judge.votes", 0),
            ("judges.0.judge.prompt_sha256", "invalid"),
        ])

    def test_edition_split_and_scope(self):
        # Same question, same ballots, independently confirmed in a different round.
        with self.assertRaises(ValueError):
            read_report(signed_example(), self.report)
        with self.assertRaises(ValueError):
            read_report(signed_example("2"), self.report)
        unsigned = deepcopy(self.record)
        unsigned["panels"][1]["signed"] = None
        with self.assertRaises(ValueError):
            read_report(unsigned, self.report)
        self.reject([
            ("calibration_set.digest", "0" * 64), ("split", "holdout"),
            ("calibration_set.questions", True), ("calibration_set.questions", 2),
            ("calibration_set.answers", 5), ("calibration_set.reviewed_answers", 0),
            ("calibration_set.labels", 23),
        ])

    def test_exact_coverage_labels_and_repeats_for_each_judge(self):
        rows = self.report["judges"][1]["judgments"]
        self.reject([
            ("judges.1.judgments", rows[1:]),
            ("judges.1.judgments", [rows[1], *rows[1:]]),
            ("judges.1.judgments", [*rows, rows[0]]),
        ])
        self.reject(("judges.1.judgments.0." + key, value) for key, value in [
            ("answer_id", "other"), ("criterion_id", "other"), ("criterion", "changed"),
            ("scoring", "Deduct"), ("split", "holdout"), ("expected", "fail"),
            ("expected_rationale", "different"), ("verdicts", ["unclear"]),
            ("rationales", ["one"]), ("verdicts", ["pass", "pass"]),
        ])

    def test_recompute_all_metric_groups_from_verdicts(self):
        self.reject([
            ("judges.0.overall.agree", 47),
            ("judges.0.overall.agreement", 1.0),
            ("judges.0.by_scoring.Deduct.false_accept", 0),
            ("judges.0.by_scoring.Add", None),
            ("judges.1.by_split.dev.error", 0),
            ("judges.1.by_split.dev.unstable", 1),
        ])
