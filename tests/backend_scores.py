"""Isolated manual calibration tests. Make TDB's src importable for native checks."""
from copy import deepcopy
from importlib.util import find_spec
import sys
import unittest
from unittest.mock import patch

from backend.score_task import score_task

HAVE_TDB = find_spec("trialdesignbench") is not None


def mark(key="c1", qid="P-001", importance="High", verdict="pass", dimension=""):
    return {"id": key, "question": qid, "importance": importance,
            "verdict": verdict, "dimension": dimension}


class CalibrationInput(unittest.TestCase):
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


@unittest.skipUnless(HAVE_TDB, "Install TDB 1.7.2 or add its src to PYTHONPATH")
class NativeCalibration(unittest.TestCase):
    def test_real_native_scoring_and_pooled_dimensions(self):
        from trialdesignbench import scoring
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
        self.assertEqual(native.call_count, 3)
        self.assertEqual(original, payload)
        self.assertEqual(result, {
            "version": "1", "mean": (0.75 + 0 + 1) / 3,
            "questions": [
                {"id": "P-001", "score": .75, "earned": 3, "possible": 4},
                {"id": "P-002", "score": 0, "earned": 0, "possible": 2},
                {"id": "P-003", "score": 1, "earned": 4, "possible": 4},
            ],
            "dimensions": {"extraction": .75, "Method": .6, "Calculated value": 1},
        })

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
