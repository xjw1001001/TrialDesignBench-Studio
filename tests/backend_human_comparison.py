"""In-memory fixtures for manual and automated reviews of the same attempt."""

from copy import deepcopy
import json
import unittest

from pydantic import ValidationError

from backend.models import Snapshot, Studio

if __package__:
    from .backend_ai_snapshots import sample
else:
    from backend_ai_snapshots import sample


def paired():
    data = sample()
    manual = deepcopy(data["calibrations"][0])
    del manual["gradeId"]
    manual.update(id="human", mode="manual", attemptId="run", reviewer="Human reviewer")
    data["calibrations"].append(manual)
    return data, manual


class HumanComparisonTest(unittest.TestCase):
    def round_trip(self, data):
        snapshot = dict(version=1, data=data)
        self.assertEqual(Snapshot.model_validate_json(json.dumps(snapshot)).model_dump(), snapshot)
        self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def test_independent_manual_review_can_use_a_revised_rubric(self):
        data, card = paired()
        card["rubricHash"] = "f" * 64
        card["links"][0]["criteria"][0]["text"] = "Correct day and units"
        card["verdicts"]["P-001/answer/1"] = "fail"
        card["scores"]["questions"][0].update(earned=0, score=0)
        card["scores"].update(mean=0.5, dimensions={"extraction": 0.5})
        self.round_trip(data)
        del data["aiGrades"], data["calibrations"][0]
        self.round_trip(data)

    def test_context_and_public_inputs_must_match(self):
        for change in [
            dict(projectId="other"), dict(trialId="t2"), dict(instructionHash="7"*64),
            dict(taskId="task2"), dict(attemptId="missing"), dict(attemptId=[]),
            dict(attemptId=None), dict(answers={}),
        ]:
            with self.subTest(change=change):
                data, card = paired()
                data["projects"].append(dict(data["projects"][0], id="other"))
                data["trials"].append(dict(data["trials"][0], id="t2"))
                data["projects"][0]["trialIds"].append("t2")
                card.update(change)
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)

    def test_preserve_exact_whitespace_then_reject_changed_answers(self):
        data, card = paired()
        answer = "  Day 12\n  ± 1 day  "
        data["aiAttempts"][0]["items"][0]["answer"] = answer
        for row in data["calibrations"]:
            row["answers"]["P-001"] = answer
        self.round_trip(data)
        card["answers"]["P-001"] = answer.strip()
        with self.assertRaisesRegex(ValidationError, "original task and answers"):
            Studio.model_validate(data)

    def test_reordered_or_edited_prompts_are_rejected(self):
        data, card = paired()
        card["links"].reverse()
        card["scores"]["questions"].reverse()
        with self.assertRaisesRegex(ValidationError, "question order"):
            Studio.model_validate(data)
        data, card = paired()
        card["links"][0]["prompt"] += " Extra text"
        with self.assertRaisesRegex(ValidationError, "prompts"):
            Studio.model_validate(data)

    def test_reserved_references_and_duplicate_ids(self):
        for index, change in [
            (0, dict(attemptId="run")), (1, dict(gradeId="grade")),
            (1, dict(mode="simulation")), (1, dict(id="card")),
        ]:
            with self.subTest(change=change):
                data, _ = paired()
                data["calibrations"][index].update(change)
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)

    def test_standalone_manual_and_simulated_cards_remain_unchanged(self):
        data, card = paired()
        del data["aiAttempts"], data["aiGrades"], data["calibrations"][0], card["attemptId"]
        card["answers"] = {"P-002": " Reviewer text \n"}
        data["calibrations"].append(dict(card, id="simulation", mode="simulation"))
        self.round_trip(data)
