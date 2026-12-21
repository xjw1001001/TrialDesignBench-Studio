"""Host-side Harbor handoff tests. No Docker service, model, R or secrets needed."""

import json
import tempfile
import tomllib
import unittest
from pathlib import Path

from scripts.harbor_pair.__main__ import collect, prepare
from scripts.harbor_pair.contract import atomic_file, digest, parse, read_json, validate

QUESTION = "Estimate the fictional protocol's sample size."
REPLY = {
    "output": {
        "output": [
            {
                "id": "P-009",
                "design_element": "Sample size and power",
                "question": QUESTION,
                "question_type": "derivation_required",
                "output": {
                    "dimensions": {
                        "inputs_used": "Synthetic parameters",
                        "method": "Synthetic approximation",
                        "calculated_value": "20",
                    }
                },
            }
        ]
    },
    "code": "print(20)",
}
PUBLIC = {"instruction": QUESTION, "promptId": "P-009", "skillText": "# Synthetic solver guide"}
PAIR = dict(PUBLIC, control=REPLY, skill=REPLY)


class RunnerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.exchange = self.root / "drop"
        self.exchange.mkdir()

    def test_live_exchange_rejects_answers_or_stale_packets(self):
        validate(PUBLIC, self.exchange)
        with self.assertRaises(ValueError):
            validate(PAIR, self.exchange)
        atomic_file(self.exchange / "control-answer.json", REPLY)
        with self.assertRaises(ValueError):
            validate(PUBLIC, self.exchange)
        with self.assertRaises(FileExistsError):
            atomic_file(self.exchange / "control-answer.json", {})
        self.assertEqual(read_json(self.exchange / "control-answer.json", 4096), REPLY)

    def test_only_one_matching_prompt_and_no_grade_in_packet(self):
        validate(PAIR, None)
        bad = [
            PUBLIC,
            dict(PAIR, rubrics=[]),
            dict(PAIR, control=dict(REPLY, prior=[])),
            dict(PAIR, control=dict(REPLY, output={"output": [{"id": "P-005"}]})),
            dict(PAIR, control=dict(REPLY, output={"output": []})),
            dict(PAIR, control=dict(REPLY, code="")),
        ]
        for data in bad:
            with self.assertRaises(ValueError):
                validate(data, None)
        for payload in [b'{"a":1,"a":2}', b'{"n":Infinity}', b'{"n":NaN}', b"{}" * 50]:
            with self.assertRaises(ValueError):
                parse(payload, 40)

    def test_same_public_task_with_only_treatment_skill(self):
        cfg = prepare(self.root, PAIR, "fixture:test", None)
        self.assertEqual(cfg["n_concurrent_trials"], 2)
        self.assertEqual(cfg["n_attempts"], 1)
        self.assertEqual(cfg["retry"]["max_retries"], 0)
        self.assertEqual(len(cfg["tasks"]), 1)
        folder = cfg["tasks"][0]["path"]
        self.assertEqual((folder / "instruction.md").read_text(), QUESTION)
        self.assertTrue(cfg["environment"]["delete"])
        task = tomllib.loads((folder / "task.toml").read_text())
        self.assertEqual(task["environment"]["docker_image"], "fixture:test")
        compose = (folder / "environment/docker-compose.yaml").read_text()
        self.assertIn("network_mode: none", compose)
        self.assertIn("pull_policy: never", compose)
        self.assertNotIn("volumes:", compose)
        control, skill = cfg["agents"]
        self.assertEqual(control["import_path"], skill["import_path"])
        self.assertFalse(control["skills"])
        self.assertIsNone(control["kwargs"]["skill_hash"])
        self.assertEqual(skill["kwargs"]["skill_hash"], digest(PUBLIC["skillText"]))
        actual = Path(skill["skills"][0]) / "SKILL.md"
        self.assertEqual(actual.read_text(), PUBLIC["skillText"])
        for agent in cfg["agents"]:
            self.assertNotIn("print(20)", json.dumps(agent))
            answer = Path(agent["kwargs"]["submission_dir"]) / "answer.json"
            self.assertEqual(read_json(answer, 4096), REPLY)
        self.assertNotIn("print(20)", (folder / "tests/test.sh").read_text())
        self.assertNotIn("print(20)", (folder / "tests/check.py").read_text())

    def test_reward_is_accepted_only_for_complete_matching_pair(self):
        for arm in ("control", "skill"):
            folder = self.root / arm
            (folder / "agent").mkdir(parents=True)
            (folder / "verifier").mkdir()
            passed = arm == "control"
            atomic_file(
                folder / "result.json",
                {
                    "config": {"agent": {"kwargs": {"arm": arm}}},
                    "id": f"trial-{arm}",
                    "verifier_result": {"rewards": {"reward": int(passed)}},
                },
            )
            atomic_file(
                folder / "agent/delivery.json",
                {
                    "arm": arm,
                    "taskHash": "task",
                    "skillHash": None if passed else "guide",
                    "answerHash": "one",
                    "codeHash": "two",
                },
            )
            atomic_file(
                folder / "verifier/replay.json",
                {
                    "stdout": "20" if passed else "",
                    "reason": "" if passed else "R failed.",
                    "answerHash": "one",
                    "codeHash": "two",
                },
            )
        result = collect(self.root, "task", "guide")
        self.assertEqual(result["control"]["reward"], 1)
        self.assertEqual(result["skill"]["status"], "failed")
        with self.assertRaises(ValueError):
            collect(self.root, "task", "wrong-guide")
        with self.assertRaises(ValueError):
            collect(self.root, "wrong-task", "guide")
        record = self.root / "skill/verifier/replay.json"
        record.write_text(record.read_text().replace("one", "altered"))
        with self.assertRaises(ValueError):
            collect(self.root, "task", "guide")

    def test_verifier_exception_is_not_counted_as_measured_failure(self):
        for arm in ("control", "skill"):
            folder = self.root / arm
            folder.mkdir()
            atomic_file(
                folder / "result.json",
                {
                    "config": {"agent": {"kwargs": {"arm": arm}}},
                    "id": arm,
                    "exception_info": {
                        "exception_type": "SolverError",
                        "exception_message": "not for logs",
                    },
                },
            )
        result = collect(self.root, "task", "guide")
        self.assertEqual(result["skill"]["status"], "error")
        self.assertIsNone(result["skill"]["reward"])
        self.assertNotIn("not for logs", json.dumps(result))
