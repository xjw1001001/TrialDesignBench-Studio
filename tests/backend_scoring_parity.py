"""Keep the standalone model screen aligned with Studio's upstream scorer."""
from importlib.util import find_spec
from itertools import product
import unittest

from backend.score_task import score_task
from packages.tdb_assist.screen import screen_models


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class ScoringParity(unittest.TestCase):
    def test_all_three_weight_verdict_combinations(self):
        models = ["fixture-a", "fixture-b"]
        levels = ["High", "Medium", "Low"]
        for votes in product(("pass", "fail", "unclear", "error"), repeat=3):
            with self.subTest(votes=votes):
                rows = [dict(id=level, importance=level, question="P-001", dimension="", verdict=vote)
                        for level, vote in zip(levels, votes, strict=True)]
                native = score_task({"criteria": rows})
                attempts = [dict(model=m, requestedModel=m, criteria=rows) for m in models]
                screen = screen_models(models, attempts, ["High"])
                earned = sum(w for w, v in zip((3, 2, 1), votes, strict=True) if v == "pass")
                self.assertEqual(native["version"], "1")
                self.assertEqual(native["mean"], earned / 6)
                self.assertEqual(native["questions"][0]["possible"], 6)
                for model in models:
                    self.assertEqual(screen["models"][model]["score"], native["mean"])
                if "unclear" in votes or "error" in votes:
                    self.assertEqual(screen["status"], "check_judging")
