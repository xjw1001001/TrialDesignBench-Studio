"""Isolated manual calibration tests. Make TDB's src importable for native checks."""
from copy import deepcopy
from importlib.util import find_spec
import sys
import unittest
from unittest.mock import patch

from backend import scoring_policy as policy
from backend.score_task import score_task
from packages.tdb_assist.screen import screen_models

HAVE_TDB = find_spec("trialdesignbench") is not None


def mark(key="c1", qid="P-001", importance="High", verdict="pass", dimension=""):
    return {"id": key, "question": qid, "importance": importance,
            "verdict": verdict, "dimension": dimension}


class CalibrationInput(unittest.TestCase):
    def test_strong_screen_rejects_missing_provenance_and_cross_rubric_grades(self):
        models = ["fixture-a", "fixture-b"]
        rows = [mark("decision"), mark("secondary", importance="Low")]
        a, b = [dict(model=m, requestedModel=m, criteria=rows) for m in models]

        def screen(attempts):
            return screen_models(models, attempts, ["decision"])

        self.assertEqual(screen([a])["status"], "pending")
        self.assertEqual(screen([a, b])["status"], "revise")
        for invalid in [
            dict(model=models[1], criteria=rows), dict(b, requestedModel="other"),
            a, {}, None, dict(b, criteria=[rows[0], mark("different")]),
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                screen([a, invalid])
        with self.assertRaises(ValueError):
            screen_models(models, [], [])

    @unittest.skipUnless(HAVE_TDB, "Install TDB for native scoring")
    def test_key_outcome_distinct_from_native_score(self):
        rows = [mark("decision", verdict="fail")] + [mark(f"c{i}") for i in range(10)]
        plain = score_task({"criteria": rows})
        checked = score_task({"criteria": rows, "keyIds": ["decision", "c1"]})
        self.assertEqual(checked["conclusion"], dict(status="fail", passed=1, total=2,
                                                      failed=["decision"], unclear=[]))
        self.assertGreater(checked["mean"], .9)
        self.assertEqual(plain, {k: v for k, v in checked.items() if k != "conclusion"})
        rows[0]["verdict"] = "unclear"
        self.assertEqual(score_task({"criteria": rows, "keyIds": ["decision"]})["conclusion"]["status"], "unclear")

    def test_key_outcome_rejects_stale_or_invalid_rows(self):
        rows = [mark(), mark("c2", importance="Medium"), mark("c3")]
        for keys in ([], ["c1", "c1"], ["c2"], ["c4"], ["c1", "c2", "c3"], None, "c1"):
            with self.subTest(keys=keys), self.assertRaises(ValueError):
                score_task({"criteria": rows, "keyIds": keys})
        with self.assertRaises(ValueError):
            score_task({"criteria": [mark(), mark("c2", qid="P-002")], "keyIds": ["c1"]})

    def test_shape_count_and_identifiers(self):
        invalid = [
            None, [], {}, {"unrelated": []}, {"criteria": []}, {"criteria": "bad"},
            {"criteria": [mark(), mark()]}, {"criteria": [None]}, {"criteria": [mark()] * 501},
            {"criteria": [dict(mark(), scoring="Deduct")]}, {"criteria": [dict(mark(), verdict=None)]},
            {"criteria": [mark(), mark("c2", dimension="Method")]},
        ]
        for field in mark():
            row = mark()
            del row[field]
            invalid.append({"criteria": [row]})
        for payload in invalid:
            with self.subTest(field=repr(payload)[:75]), self.assertRaises(ValueError):
                score_task(payload)

    def test_unrecognized_values(self):
        for row in [mark(" "), mark("a/b/../../"), mark("q" * 257), mark(qid="P-000"),
                    mark(qid="Q-1"), mark(qid=""), mark(importance="Highest"),
                    mark(verdict="pending"), mark(dimension="incorrect")]:
            with self.subTest(mark=row), self.assertRaises(ValueError):
                score_task({"criteria": [row]})

    def test_unavailable_package(self):
        with patch.dict(sys.modules, {"trialdesignbench.scoring": None}):
            with self.assertRaisesRegex(RuntimeError, "PYTHONPATH"):
                score_task({"criteria": [mark()]})


@unittest.skipUnless(HAVE_TDB, "Install the pinned TrialDesignBench package")
class NativeCalibration(unittest.TestCase):
    def test_real_native_scoring_and_pooled_dimensions(self):
        from trialdesignbench import scoring
        version = policy.channel()
        self.assertIn(version, ("1", "2"))
        payload = {"criteria": [
            mark("P-001/answer/1"),
            mark("P-001/answer/2", importance="Low", verdict="fail", dimension="extraction"),
            mark("c3", "P-002", "Medium", "fail", "Method"),
            mark("c4", "P-003", "High", "pass", "Method"),
            mark("c5", "P-003", "Low", "pass", "Calculated value"),
        ]}
        original = deepcopy(payload)
        with patch.object(scoring, "score_question", wraps=scoring.score_question) as native:
            result = score_task(payload)
        question_groups = [["P-001/answer/1", "P-001/answer/2"], ["c3"], ["c4", "c5"]]
        # v2 scores each question's dimensions separately to apply a local zero floor.
        dimension_groups = [question_groups[0], ["c3"], ["c4"], ["c5"]] if version == "2" else []
        self.assertEqual([[c.criterion_id for c in call.args[0]] for call in native.call_args_list],
                         question_groups + dimension_groups)
        self.assertEqual(original, payload)
        expected = {
            "version": version, "mean": (0.75 + 0 + 1) / 3,
            "questions": [
                {"id": "P-001", "score": .75, "earned": 3, "possible": 4},
                {"id": "P-002", "score": 0, "earned": 0, "possible": 2},
                {"id": "P-003", "score": 1, "earned": 4, "possible": 4},
            ],
            "dimensions": {"extraction": .75, "Method": .6, "Calculated value": 1},
        }
        if version == "2":
            expected.update(schemaVersion="2", packageVersion="1.8.0",
                            revision="1e44f0a024c29d842b143dec7ae5442df983d52f",
                            weights={"High": 3, "Medium": 2, "Low": 1}, rubricPenalty=0)
            for row, (passed, failed) in zip(expected["questions"], [(1, 1), (0, 1), (2, 0)], strict=True):
                row.update(penalty=0, counts={"pass": passed, "fail": failed, "unclear": 0, "error": 0})
        self.assertEqual(result, expected)

    def test_unclear_and_error_count_in_denominator_without_reward_gates(self):
        result = score_task({"criteria": [
            mark("c1", verdict="unclear"), mark("c2", verdict="error"),
            mark("c3", importance="Medium"),
        ]})
        self.assertEqual(result["mean"], .25)
        self.assertEqual(result["questions"][0]["possible"], 8)
        self.assertEqual(result["dimensions"], {"extraction": .25})

    def test_five_hundred_items(self):
        result = score_task({"criteria": [mark(str(i)) for i in range(500)]})
        self.assertEqual(result["mean"], 1)
        self.assertEqual(result["questions"][0]["possible"], 1500)


if __name__ == "__main__":
    unittest.main()
