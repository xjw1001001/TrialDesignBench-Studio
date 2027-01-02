"""The report command uses a private producer roster and one verified snapshot."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import report_validation as guard
from backend.scoring_policy import channel
from scripts.check_scoring_report import main


class ReportBoundary(unittest.TestCase):
    def test_legacy_process_never_reads_grades_or_issues_receipts(self):
        with (patch.dict(os.environ, STUDIO_SCORING_V2="0"),
              patch.object(guard, "_read", side_effect=AssertionError),
              patch("trialdesignbench.report.build_report", side_effect=AssertionError)):
            with self.assertRaises(guard.ReportRejected):
                guard.checked_report(Path("unused"), Path("unused"), "a" * 64)
            with self.assertRaises(ValueError):
                guard.issue_grade(b"unused", b"unused", self.fail)

    def test_duplicate_json_keys_and_non_finite_numbers(self):
        for raw in (b'{"a":{"x":1,"x":2}}', b'{"x":NaN}', b'{"x":Infinity}', b'{"x":1e999}', b'[]'):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                guard._object(raw)

    def test_job_roster_and_canary(self):
        tasks = ["sample", "network-canary"] * 4
        config = {"n_samples": 2, "agents": [{}, {}]}
        self.assertTrue(guard.valid_trial_counts(config, tasks))
        self.assertFalse(guard.valid_trial_counts(config, tasks[1:]))
        self.assertFalse(guard.valid_trial_counts(dict(config, n_samples=True), tasks[:4]))
        for phase in ({}, {"blocked": {"example": 0}}, {"blocked": {"example": True}},
                      {"blocked": {"example": 6}, "allowed": {"other": 7}}):
            self.assertFalse(guard._canary({"probe": {"setup": phase}, "reasons": []}))

    def test_producer_manifest_is_exclusive(self):
        with TemporaryDirectory() as root:
            path = Path(root) / "private.json"
            roster = [guard.Trial(name="a", task="a")]
            digest = guard.save_manifest(path, "standalone", roster)
            self.assertEqual(sha256(path.read_bytes()).hexdigest(), digest)
            with self.assertRaises(FileExistsError):
                guard.save_manifest(path, "standalone", roster)


@unittest.skipUnless(channel() == "2", "Requires the pinned v2 environment")
class CandidateReports(unittest.TestCase):
    def setUp(self):
        if __package__:
            from .scoring_v2.report_guard import Batch
        else:
            from scoring_v2.report_guard import Batch
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.batch = Batch(self.root, "harbor")

    def test_cli_rejects_the_whole_batch_without_private_content_or_partial_results(self):
        b = self.batch
        args = [str(b.source), "--manifest", str(b.manifest), "--manifest-sha256", b.anchor]
        with redirect_stdout(StringIO()) as out:
            self.assertEqual(main(args), 0)
        self.assertEqual(json.loads(out.getvalue())["agents"][0]["mean"], 2 / 3)
        b.grades[0].write_text('{"scoring_version":"private text"}', encoding="utf-8")
        b.grades[1].unlink()
        with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
            self.assertEqual(main(args), 2)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("private text", err.getvalue())
        issues = json.loads(err.getvalue())
        self.assertEqual(set(issues), {"rejected"})
        self.assertEqual({row["trial"] for row in issues["rejected"]}, {"attempt-0", "attempt-1"})

    def test_missing_or_untrusted_receipts_and_task_changes(self):
        b = self.batch
        trial = b.trials[1]
        for updates, error in ((None, "receipt"), (dict(revision="f" * 40), "receipt.revision"),
                               (dict(rubricHash="d" * 64), "receipt"),
                               (dict(instructionHash="e" * 64), "receipt"),
                               (dict(weights={"High": 3, "Low": 1}), "receipt.weights"),
                               (dict(weights={"High": 3, "Medium": -2, "Low": 1}), "receipt.weights")):
            with self.subTest(updates=updates):
                rec = None if updates is None else trial.receipt.model_copy(update=updates)
                b.trials[1] = trial.model_copy(update={"receipt": rec})
                b.seal()
                b.rejected(error)
        b.manifest.write_bytes(b.manifest.read_bytes() + b" ")
        b.rejected("manifest")

    def test_missing_duplicate_and_extra_attempts_including_canary(self):
        b = self.batch
        b.trials.append(b.trials[0])
        b.seal()
        b.rejected("trials")
        b.trials.pop()
        b.trials.pop()
        b.seal()
        b.rejected("trials")
        (b.source / "probe-2").rename(self.root / "held-out")
        b.rejected("config.json.n_samples")

    def test_native_model_and_all_markers_are_checked_even_on_digest_match(self):
        b = self.batch
        target, trial = b.grades[1], b.trials[1]
        original = target.read_bytes()
        for update, expected in (({"status": "unknown"}, "grade.json"),
                                 ({"network_violations": [{}]}, "network_violations[0].schema_version"),
                                 ({"schema_version": None}, "schema_version")):
            raw = json.dumps({**json.loads(original), **update}).encode()
            target.write_bytes(raw)
            rec = trial.receipt.model_copy(update={"gradeHash": sha256(raw).hexdigest()})
            b.trials[1] = trial.model_copy(update={"receipt": rec})
            b.seal()
            b.rejected(expected)

    def test_producer_verifies_ordered_polarities_and_explicit_schema(self):
        from trialdesignbench.schema import RubricSet, TaskGrade
        if __package__:
            from .scoring_v2.reporting import _question
        else:
            from scoring_v2.reporting import _question
        rubric = RubricSet(task_id="visit", trial_id="fictional", questions=(_question(),))
        private = rubric.model_dump_json().encode()
        grade = TaskGrade.model_validate_json(self.batch.grades[0].read_bytes())
        first = grade.questions[0]
        add, deduct = first.criteria
        for changed in ((deduct, add), (add, deduct.model_copy(update={"scoring": "Add"}))):
            question = first.model_copy(update={"criteria": changed})
            with self.assertRaisesRegex(ValueError, "ordered private rubric"):
                guard.issue_grade(b"Public task visit", private,
                                  lambda *_: grade.model_copy(update={"questions": (question,)}))
        partial = json.loads(private)
        del partial["questions"][0]["rubrics"][0]["criteria"][0]["schema_version"]
        with self.assertRaisesRegex(ValueError, "complete matching"):
            guard.issue_grade(b"Public task visit", json.dumps(partial).encode(), self.fail)

    def test_report_reads_the_captured_bytes_even_after_source_replacement(self):
        from trialdesignbench.report import build_report
        b = self.batch
        original = b.grades[0].read_bytes()

        def replace(sources):
            b.grades[0].write_bytes(b"{}")
            b.probes[0].unlink()
            self.assertNotEqual(sources[0], b.source)
            self.assertEqual((sources[0] / "attempt-0/verifier/grade.json").read_bytes(), original)
            return build_report(sources)

        with patch("trialdesignbench.report.build_report", side_effect=replace):
            self.assertEqual(b.report()["agents"][0]["mean"], 2 / 3)
        b.rejected("grade.json")
