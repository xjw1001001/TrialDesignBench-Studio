"""Offline acceptance tests for selecting just the work invalidated by a revision."""

from copy import deepcopy
import unittest

if __package__:
    from . import backend_papers as fixture
else:
    import backend_papers as fixture


def tie_question(template, number):
    item = deepcopy(template)
    item["id"] = f"P-{number:03d}"
    item["prompt"] = f"Case {number}. {template['prompt']}"
    return item


@fixture.NEEDS_TDB
class PaperRetest(unittest.TestCase):
    def setUp(self):
        self.api = fixture.PaperAPI()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()
        self.api.client.app.state.ai.ceiling = 100

    def graded(self, count):
        initial = self.api.create()
        window, tie = self.api.view(initial)["edition"]["items"]
        window["criteria"].extend([
            dict(window["criteria"][0], id="C003", text="Identifies the observation as day 30."),
            dict(window["criteria"][0], id="C004", text="Gives an explicit eligibility decision."),
        ])
        for criterion in window["criteria"]:
            criterion["importance"] = "Medium"
        items = [window if n == 7 else tie_question(tie, n) for n in range(1, count + 1)]
        version = self.api.revise(initial, items)
        ids = [q["id"] for q in items]
        self.api.trial(version, "answer", ids, count)
        state = self.api.trial(version, "judge", ids, count)
        self.api.sent.clear()
        return version, state, ids

    def test_eight_questions_only_regrade_seventh(self):
        version, before, ids = self.graded(8)
        original = before["reviews"]["P-007"]
        self.assertEqual(original["marks"]["C002"]["verdict"], "fail")
        self.assertEqual(original["score"], .75)
        self.assertEqual(before["score"]["mean"], .96875)

        items = deepcopy(before["edition"]["items"])
        items[6]["criteria"][1]["text"] = "Specifies day 30 as eligible."
        revised = self.api.revise(version, items)
        self.api.post(f"/{revised}/preview", dict(stage="answer", ids=ids), 409)
        after = self.api.trial(revised, "judge", ids, 1)
        self.assertEqual([r["model"] for r in self.api.sent], ["fixture-judge"])
        self.assertEqual(after["score"]["mean"], 1)
        current = after["reviews"]["P-007"]
        self.assertEqual(current["score"], 1)
        self.assertEqual(current["answer"], original["answer"])
        self.assertNotEqual(current["grade"]["receipt"]["id"], original["grade"]["receipt"]["id"])
        for key in set(ids) - {"P-007"}:
            self.assertEqual(after["reviews"][key], before["reviews"][key])
        self.assertEqual(self.api.view(version), before)

    def test_three_check_edits_plus_three_additions(self):
        version, before, ids = self.graded(10)
        items = deepcopy(before["edition"]["items"])
        changed = set(ids[:3])
        for item in items[:3]:
            item["criteria"][1]["checks"] = [
                "Reports equal distances from day 28.", "Chooses the later day to break the tie."
            ]
        items.extend(tie_question(items[7], n) for n in range(11, 14))
        revised = self.api.revise(version, items)
        all_ids = [q["id"] for q in items]
        self.api.trial(revised, "answer", all_ids, 3)
        after = self.api.trial(revised, "judge", all_ids, 6)
        self.assertEqual([r["model"] for r in self.api.sent],
                         ["fixture-solver"] * 3 + ["fixture-judge"] * 6)
        for key in ids:
            old, new = before["reviews"][key], after["reviews"][key]
            self.assertEqual(new["answer"], old["answer"])
            if key in changed:
                self.assertNotEqual(new["grade"]["receipt"]["id"], old["grade"]["receipt"]["id"])
            else:
                self.assertEqual(new["grade"], old["grade"])
        for stage in ("answer", "grade"):
            receipts = {after["reviews"][k][stage]["receipt"]["id"] for k in all_ids}
            self.assertEqual(len(receipts), 13)
        self.assertEqual(self.api.view(version), before)


if __name__ == "__main__":
    unittest.main()
