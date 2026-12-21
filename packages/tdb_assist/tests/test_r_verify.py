"""Synthetic arithmetic fixtures. The R integrations need Rscript and optional gsDesign."""
from copy import deepcopy
import json
import math
from pathlib import Path
import shutil
from statistics import NormalDist
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tdb_assist.r_verify import validate_report, verify_r


def row(method, expected, tolerance, unit, **inputs):
    return dict(id=f"P-001:{method}", method=method, inputs=inputs, source="Fictional protocol p.12",
                expected=expected, tolerance=tolerance, unit=unit)


DESIGN = dict(alpha=0.025, hr=0.75, margin=1, ratio=1)
EVENTS = row("schoenfeld_events", 508, 0.5, "events", **DESIGN, power=0.9)
CLOCKS = dict(alpha=0.025, timing=[0.5, 1], spending_time=[0.5, 1], spending="hsd", gamma=-4, look=2)
BOUNDARY = row("gs_z", 1.98113, 0.0001, "Z", **CLOCKS)


class VerificationTests(unittest.TestCase):
    @patch("tdb_assist.r_verify.subprocess.run")
    def test_invalid_checks_fail_before_launch(self, run):
        for invalid in (
            [], [EVENTS] * 2, [dict(EVENTS, script="model.R")], [dict(EVENTS, source=" ")],
            [dict(EVENTS, unit="HR")], [dict(EVENTS, expected=float("inf"))],
            [dict(EVENTS, method="source")], [dict(EVENTS, tolerance=-0.01)],
            [dict(EVENTS, method="schoenfeld_events_ceiling", expected=507.8)],
            *([dict(EVENTS, inputs=dict(EVENTS["inputs"], **change))] for change in (
                dict(alpha=False), dict(hr="eval(1)"), dict(margin=0.5), dict(power=90),
                dict(ratio=0), dict(alpha=float("nan")), dict(expression="1+1"))),
            *([dict(BOUNDARY, inputs=dict(CLOCKS, **change))] for change in (
                dict(timing=[1, 0.5]), dict(timing=[0.49, 0.99]), dict(look=3), dict(look=True),
                dict(spending="source"), dict(spending_time=[1]), dict(spending="ldof"))),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                verify_r(invalid)
        run.assert_not_called()

    @patch("tdb_assist.r_verify.shutil.which", return_value="Rscript")
    @patch("tdb_assist.r_verify.subprocess.run")
    def test_calculation_excludes_private_text_targets_and_secrets(self, run, which):
        run.return_value = subprocess.CompletedProcess([], 0, stdout="4.4.1\t-\n507.85\n")
        item = dict(EVENTS, source="private; system('ignore')", id="private id")
        with patch.dict("os.environ", OPENAI_API_KEY="ignored"):
            result = verify_r([item])
        args = run.call_args.kwargs
        self.assertNotIn("OPENAI_API_KEY", args["env"])
        self.assertFalse(args.get("shell"))
        self.assertEqual(run.call_args.args[0][1:], ["--vanilla", "checks.R"])
        self.assertEqual(args["input"],
                         "schoenfeld_events\talpha=0.025\thr=0.75\tmargin=1\tratio=1\tpower=0.9\n")
        self.assertTrue(result["passed"])
        self.assertFalse(Path(args["cwd"]).exists())
        self.assertEqual(validate_report(json.loads(json.dumps(result))), result)
        for field, value in [("expected", 510), ("source", "Other"), ("actual", 508.1),
                             ("difference", 0), ("passed", 1), ("extra", "private")]:
            altered = deepcopy(result)
            altered["checks"][0][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_report(altered)
        for field, value in [("passed", False), ("script_sha256", "a" * 64), ("extra", 1),
                             ("gs_design_version", "3.9.0"), ("r_version", None)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate_report(dict(result, **{field: value}))

    def test_unavailable_or_incomplete_engine_fails_closed(self):
        with patch("tdb_assist.r_verify.shutil.which", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "Rscript"):
                verify_r([EVENTS])
        for code, output in ((42, ""), (1, ""), (0, "4.4.1\t-\n"), (0, "4.4.1\t-\nNaN\n"),
                             (0, "4.4.1\t-\n507.8\n508.0\n")):
            with self.subTest(code=code, output=output), \
                    patch("tdb_assist.r_verify.shutil.which", return_value="Rscript"), \
                    patch("tdb_assist.r_verify.subprocess.run",
                          return_value=subprocess.CompletedProcess([], code, stdout=output)), \
                    self.assertRaises(RuntimeError):
                verify_r([EVENTS])


@unittest.skipUnless(shutil.which("Rscript"), "Install Rscript for numerical integration tests.")
class RealRTests(unittest.TestCase):
    def test_ceiling_is_distinct_from_a_half_event_tolerance(self):
        # Solve for synthetic HRs that place the raw Schoenfeld count on
        # opposite sides of 400, both closer to the lower integer.
        normal = NormalDist()
        z = normal.inv_cdf(1 - DESIGN["alpha"]) + normal.inv_cdf(0.9)
        for raw, target in [(399.4, 400), (400.1, 401)]:
            with self.subTest(raw=raw):
                inputs = dict(EVENTS["inputs"], hr=math.exp(-2 * z / math.sqrt(raw)))
                checks = [
                    row("schoenfeld_events", 400, 0.5, "events", **inputs),
                    row("schoenfeld_events_ceiling", 400, 0, "events", **inputs),
                ]
                unrounded, whole = validate_report(verify_r(checks))["checks"]
                self.assertAlmostEqual(unrounded["actual"], raw, places=8)
                self.assertEqual(whole["actual"], target)
                self.assertEqual(whole["passed"], target == 400)
                self.assertNotEqual(unrounded["passed"], whole["passed"])

    def test_recompute_unrounded_quantities_and_sensitivity(self):
        # Equal exponential hazards and analysis at end of enrollment. Average
        # event probability under uniform enrollment is 1 - 0.5 / log(2).
        expected = 200 * (1 - 0.5 / math.log(2))
        checks = [
            EVENTS,
            row("schoenfeld_power", 0.9, 1e-7, "probability", **DESIGN, events=507.844335),
            row("hr_bound", 1.2 * math.exp(-0.2), 1e-12, "HR", margin=1.2, z=2, events=400, ratio=1),
            row("hsd_alpha", 0.0125, 1e-10, "probability", alpha=0.025, gamma=0, fraction=0.5),
            row("alpha_sum", 0.025, 1e-10, "probability", alphas=[0.01, 0.015]),
            row("nominal_p", 0.025, 1e-8, "probability", z=1.959964),
            row("expected_events", expected, 1e-8, "events", n_per_arm=100, hr=1, prevalence=1,
                median_control_months=12, dropout_per_year=0, accrual_months=12, analysis_months=12),
            dict(EVENTS, id="P-002:changed-input", inputs=dict(EVENTS["inputs"], hr=0.8)),
        ]
        result = validate_report(verify_r(checks))
        self.assertIsNone(result["gs_design_version"])
        self.assertFalse(result["passed"])
        self.assertTrue(all(item["passed"] for item in result["checks"][:-1]))
        self.assertFalse(result["checks"][-1]["passed"])
        self.assertAlmostEqual(result["checks"][0]["difference"], -0.155665, places=5)

    def test_multiple_looks_and_spending_clock(self):
        lf = dict(CLOCKS, power=0.9, ratio=1, hr=0.75, median_control_months=12, dropout_per_year=0.01,
                  n_total=800, accrual_months=24, followup_months=12)
        checks = [
            BOUNDARY, row("gs_p", 0.0237883, 0.00001, "probability", **CLOCKS),
            row("gs_alpha", 0.025, 0.000001, "probability", **CLOCKS),
            row("gs_hr_bound", 0.841887, 0.00001, "HR", **CLOCKS, margin=1, ratio=1, events=530),
            row("gs_power", 0.90944, 0.0001, "probability", **CLOCKS, hr=0.75, margin=1, ratio=1, events=530),
            row("gs_events", 512.27, 0.1, "events", **CLOCKS, hr=0.75, margin=1, ratio=1, power=0.9),
            row("lf_events", 511.44, 0.2, "events", **lf),
            row("lf_subjects", 758.41, 0.3, "subjects", **lf),
            row("lf_months", 36, 0.01, "months", **lf),
            dict(row("gs_alpha", 0.025 * math.expm1(4 * 0.6) / math.expm1(4), 1e-6, "probability",
                     **dict(CLOCKS, look=1, spending_time=[0.6, 1])), id="P-002:calendar-clock"),
        ]
        try:
            report = validate_report(verify_r(checks))
        except RuntimeError as err:
            if "need the R package gsDesign" in str(err):
                self.skipTest(str(err))
            raise
        self.assertTrue(report["gs_design_version"])
        self.assertEqual([x["id"] for x in report["checks"] if not x["passed"]], [])

    def test_cli_failure_is_distinct_from_a_numerical_mismatch(self):
        with TemporaryDirectory() as temp:
            p = Path(temp, "checks.json")
            cmd = [sys.executable, "-B", "-m", "tdb_assist.r_verify", str(p)]
            p.write_text(json.dumps([dict(EVENTS, expected=520)]), encoding="utf-8")
            mismatch = subprocess.run(cmd, capture_output=True, timeout=75)
            self.assertEqual(mismatch.returncode, 1, mismatch.stderr)
            self.assertFalse(validate_report(json.loads(mismatch.stdout))["passed"])
            p.write_text("[]", encoding="utf-8")
            invalid = subprocess.run(cmd, capture_output=True, timeout=20)
            self.assertEqual(invalid.returncode, 2)
            self.assertEqual(invalid.stdout, b"")
