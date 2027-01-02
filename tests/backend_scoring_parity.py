"""Keep the standalone model screen aligned with Studio's upstream scorer."""
from importlib.util import find_spec
from itertools import product
import unittest

from backend import scoring_policy as policy
from backend.score_task import score_task
from packages.tdb_assist.screen import screen_models


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class ScoringParity(unittest.TestCase):
    def test_all_three_weight_verdict_combinations(self):
        models = ["fixture-a", "fixture-b"]
        levels = ["High", "Medium", "Low"]
        version = policy.channel()
        self.assertIn(version, ("1", "2"))
        outcomes = ("pass", "fail", "unclear", "error")
        for votes in product(outcomes, repeat=3):
            with self.subTest(votes=votes):
                rows = [dict(id=level, importance=level, question="P-001", dimension="", verdict=vote)
                        for level, vote in zip(levels, votes, strict=True)]
                native = score_task({"criteria": rows})
                attempts = [dict(model=m, requestedModel=m, criteria=rows) for m in models]
                screen = screen_models(models, attempts, ["High"])
                earned = sum(w for w, v in zip((3, 2, 1), votes, strict=True) if v == "pass")
                self.assertEqual(native["version"], version)
                self.assertEqual(native["mean"], earned / 6)
                self.assertEqual(native["dimensions"], {"extraction": earned / 6})
                question = dict(id="P-001", earned=earned, possible=6, score=earned / 6)
                if version == "2":
                    question.update(penalty=0, counts={v: votes.count(v) for v in outcomes})
                    self.assertEqual(native["rubricPenalty"], 0)
                    self.assertEqual(native["weights"], {"High": 3, "Medium": 2, "Low": 1})
                else:
                    self.assertNotIn("rubricPenalty", native)
                self.assertEqual(native["questions"], [question])
                for model in models:
                    self.assertEqual(screen["models"][model]["score"], native["mean"])
                if "unclear" in votes or "error" in votes:
                    expected = "check_judging"
                elif votes[0] == "fail":
                    expected = "verify_misses"
                else:
                    expected = "revise" if earned == 6 else "check_partial"
                self.assertEqual(screen["status"], expected)
