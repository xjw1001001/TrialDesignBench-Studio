"""Fictional, offline tests for Studio's blind external pair judgments."""

import json
import unittest
from copy import deepcopy
from importlib.util import find_spec
from unittest.mock import patch

from backend.harbor_scoring import judge_packets, score_pair, validate_answers


def rubric(dimension, *items):
    return {
        "artifact": "output.json",
        "dimension": dimension,
        "criteria": [
            {"criterion": text, "importance": weight, "scoring": "Add"} for text, weight in items
        ],
    }


def fixture():
    prompt = {
        "id": "P-037",
        "question": "Calculate the sum and show how.",
        "design_element": "Others",
        "design_element_other": "Example sum",
        "question_type": "derivation_required",
        "rubrics": [
            rubric("Inputs used", ("Identifies two.", "High"), ("Identifies four.", "Medium")),
            rubric("Calculated value", ("The sum is six.", "High")),
            rubric("Method", ("Adds two inputs.", "Low")),
        ],
    }
    answers = {}
    for key, value in [("control", "5"), ("skill", "6")]:
        entry = {k: prompt[k] for k in ("id", "question", "question_type", "design_element")}
        dimensions = {"inputs_used": "Two and four", "method": "Addition", "calculated_value": value}
        entry["output"] = {"dimensions": dimensions}
        answers[key] = {"output": {"output": [entry]}, "code": "print(2+4)"}
    return prompt, answers


def responses(packets):
    replies = {}
    for key, packet in packets.items():
        ids = packet["schema"]["$defs"]["_Row"]["properties"]["criterion_id"]["enum"]
        results = [
            {
                "criterion_id": cid,
                "verdict": ("unclear" if i == 1 else "fail" if i == 2 else "pass")
                if key == "control"
                else "pass",
                "rationale": "Based on the supplied answer.",
                "evidence": "2+4" if i == 3 else "Two and four" if i == 0 else "",
            }
            for i, cid in enumerate(ids)
        ]
        replies[key] = {"requestHash": packet["requestHash"], "results": results}
    return replies


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class PairScoring(unittest.TestCase):
    def test_blind_packets_keep_question_ids_without_arm_or_context(self):
        from trialdesignbench.judge import JUDGE_SYSTEM_PROMPT

        prompt, answers = fixture()
        answers["control"]["code"] = "cat('private-to-one-judge')"
        packets = judge_packets(prompt, answers, context="private-run-marker")
        self.assertIn("private-to-one-judge", packets["control"]["content"])
        self.assertNotIn("private-to-one-judge", json.dumps(packets["skill"]))
        for packet in packets.values():
            self.assertIn(JUDGE_SYSTEM_PROMPT, packet["system"])
            self.assertIn("P-037/inputs-used/2", packet["content"])
            self.assertNotIn("private-run-marker", json.dumps(packet))
            self.assertNotIn('"skill"', json.dumps(packet))
            self.assertNotIn('"control"', json.dumps(packet))

    def test_native_weighted_score_and_stable_positions_without_code_execution(self):
        from trialdesignbench import scoring

        prompt, answers = fixture()
        original = deepcopy(answers)
        validate_answers(prompt, answers)
        packets = judge_packets(prompt, answers)
        replies = responses(packets)
        # Project saves can reorder object keys.
        loaded = json.loads(json.dumps(answers, sort_keys=True))
        with (
            patch("subprocess.run", side_effect=AssertionError("Do not run generated R")),
            patch.object(scoring, "score_question", wraps=scoring.score_question) as scorer,
        ):
            results = score_pair(prompt, loaded, replies)
        self.assertEqual(scorer.call_count, 8 if scoring.SCORING_VERSION == "2" else 2)
        self.assertEqual(answers, original)
        first = results["control"]
        self.assertEqual(
            (first["version"], first["mean"], first["earned"], first["possible"]),
            (scoring.SCORING_VERSION, 4 / 9, 4, 9),
        )
        self.assertEqual(first["dimensions"], {"Inputs used": 3 / 5, "Calculated value": 0, "Method": 1})
        self.assertEqual(results["skill"]["mean"], 1)
        self.assertNotIn("reward", first)
        self.assertEqual(
            [(c["rubricIndex"], c["criterionIndex"]) for c in first["criteria"]],
            [(0, 0), (0, 1), (1, 0), (2, 0)],
        )
        self.assertEqual(first["criteria"][3]["evidence"], "2+4")
        self.assertEqual(first["criteria"][2]["id"], "P-037/calculated-value/1")

    def test_rejects_reuse_across_arm_run_answers_or_rubric(self):
        prompt, answers = fixture()
        answers["control"] = deepcopy(answers["skill"])
        packets = judge_packets(prompt, answers, context="v1")
        replies = responses(packets)
        swaps = {"control": replies["skill"], "skill": replies["control"]}
        with self.assertRaises(ValueError):
            score_pair(prompt, answers, swaps, context="v1")
        with self.assertRaises(ValueError):
            score_pair(prompt, answers, replies, context="v2")
        other = deepcopy(prompt)
        other["rubrics"][1]["criteria"][0]["importance"] = "Medium"
        with self.assertRaises(ValueError):
            score_pair(other, answers, replies, context="v1")
        changed = deepcopy(answers)
        changed["skill"]["code"] = "print(6)"
        with self.assertRaises(ValueError):
            score_pair(prompt, changed, replies, context="v1")

    def test_polarity_changes_invalidate_requests_and_unclear_does_not_deduct(self):
        from trialdesignbench.scoring import SCORING_VERSION

        prompt, answers = fixture()
        original = judge_packets(prompt, answers)
        prompt["rubrics"][0]["criteria"][1]["scoring"] = "Deduct"
        if SCORING_VERSION == "1":
            with self.assertRaises(ValueError):
                judge_packets(prompt, answers)
            return
        mixed = judge_packets(prompt, answers)
        self.assertNotEqual(mixed["control"]["requestHash"], original["control"]["requestHash"])
        with self.assertRaises(ValueError):
            score_pair(prompt, answers, responses(original))
        replies = responses(mixed)
        result = score_pair(prompt, answers, replies)["control"]
        self.assertEqual((result["penalty"], result["possible"], result["mean"]), (0, 7, 4 / 7))
        replies["control"]["results"][1].update(verdict="fail", evidence="four")
        result = score_pair(prompt, answers, replies)["control"]
        self.assertEqual((result["penalty"], result["mean"]), (2, 2 / 7))
        self.assertEqual(result["dimensions"]["Inputs used"], 1 / 3)

    def test_requires_complete_ordered_verdicts_from_original_artifacts(self):
        prompt, answers = fixture()
        replies = responses(judge_packets(prompt, answers))
        one = replies["control"]
        rows = one["results"]
        edits = [
            dict(rows[0], verdict="error"),
            dict(rows[0], evidence="Invented excerpt"),
            dict(rows[0], evidence="   "),
            dict(rows[0], rationale="  "),
            dict(rows[0], evidence=prompt["question"]),
            dict(rows[0], points=500),
            dict(rows[0], criterion_id=rows[1]["criterion_id"]),
        ]
        for marks in [rows[:-1], rows[::-1], *[[e, *rows[1:]] for e in edits]]:
            with self.assertRaises(ValueError):
                score_pair(prompt, answers, dict(replies, control=dict(one, results=marks)))
        for bad in [{}, dict(replies, extra={}), {"control": one}]:
            with self.assertRaises(ValueError):
                score_pair(prompt, answers, bad)

    def test_checks_filled_skeleton_and_current_add_scoring(self):
        prompt, answers = fixture()
        good = answers["control"]
        entry = good["output"]["output"][0]
        for corrupt in [
            dict(entry, id="P-001"),
            dict(entry, question="Other?"),
            dict(entry, output={"dimensions": {}}),
            dict(entry, code="unexpected"),
            dict(entry, output={"dimensions": dict(entry["output"]["dimensions"], method=None)}),
        ]:
            with self.assertRaises(ValueError):
                validate_answers(prompt, dict(answers, control=dict(good, output={"output": [corrupt]})))
        for corrupt in [
            dict(good, code=" "),
            dict(good, note="private"),
            {},
            dict(good, output={"output": [entry, entry]}),
        ]:
            with self.assertRaises(ValueError):
                judge_packets(prompt, dict(answers, skill=corrupt))
        for corrupt in [
            dict(prompt, rubrics=prompt["rubrics"][:1]),
            dict(prompt, referenceAnswer="unwanted key"),
        ]:
            with self.assertRaises(ValueError):
                judge_packets(corrupt, answers)
        prompt["rubrics"][2]["criteria"][0]["scoring"] = "Deduct"
        with self.assertRaises(ValueError):
            judge_packets(prompt, answers)

    def test_extraction_omits_code_and_rejects_its_use_as_evidence(self):
        prompt, answers = fixture()
        prompt.update(question_type="extraction_only", rubrics=[rubric("", ("Identifies two.", "Low"))])
        for answer in answers.values():
            answer["output"]["output"][0].update(
                question_type="extraction_only", output={"extracted_value": "Two and four"}
            )
        packets = judge_packets(prompt, answers)
        self.assertNotIn("print(2+4)", packets["skill"]["content"])
        replies = responses(packets)
        self.assertEqual(score_pair(prompt, answers, replies)["skill"]["dimensions"], {"extraction": 1})
        replies["skill"]["results"][0]["evidence"] = "print(2+4)"
        with self.assertRaises(ValueError):
            score_pair(prompt, answers, replies)
