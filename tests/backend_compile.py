"""Offline compile checks. Native checks run when trialdesignbench is on PYTHONPATH."""

from copy import deepcopy
from hashlib import sha256
from importlib.util import find_spec
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend.compile_task import compile_task


def example():
    prompt = {
        "id": "P-001", "design_element": "Others", "design_element_other": "Visit timing",
        "question_type": "extraction_only", "question": "When is the first study visit?",
        "rubrics": [{"artifact": "output.json", "dimension": "", "criteria": [
            {"criterion": "Explains the first visit is on Day 12.", "importance": "High", "scoring": "Add"},
        ]}],
    }
    identity = {"trial_id": "10.1234_demo", "username": "Reviewer"}
    return {
        "document": "Study visit schedule. Day 12, Day 24.",
        "intake": {
            **identity, "version": "2026-12-17T14-51-25-393Z", "submittedAt": "2026-12-17T14:51:25.393Z",
            "submissionId": "submissions/10_1234_demo__Reviewer/2026-12-17T14-51-25-393Z.json",
            "comparison": {**identity, "prompts": [prompt]},
        },
    }


class CompileInput(unittest.TestCase):
    def test_rejects_bad_request_before_loading_tdb(self):
        payload = example()
        for invalid in [None, {}, {"intake": 42}, dict(payload, code="bad"), dict(payload, intake=[]),
                        *(dict(payload, document=v) for v in [" ", 12, "x\0", "\ud800", "x"*4_100_001])]:
            with self.assertRaises(ValueError):
                compile_task(invalid)

    def test_safe_paths_and_matching_identifiers(self):
        for unsafe in ["../abc", r"..\abc", "C:trial", "/trial", "a/../b", r"\\host\share", "COM1",
                       "Lpt2.x", "nul", "con.", "test.", "test..name", ".", "a" * 97, "a\nb"]:
            data = example()
            data["intake"]["trial_id"] = data["intake"]["comparison"]["trial_id"] = unsafe
            with self.subTest(unsafe=unsafe), self.assertRaises(ValueError):
                compile_task(data)
        for key in ["trial_id", "username"]:
            data = example()
            data["intake"]["comparison"][key] = "different"
            with self.assertRaises(ValueError):
                compile_task(data)
        data = example()
        data["intake"]["submissionId"] = "submissions/../../escape.json"
        with self.assertRaises(ValueError):
            compile_task(data)

    def test_questions_must_have_distinct_text_and_sequential_ids(self):
        for qid, text in [("P-001", "Different?"), ("P-002", " When is the FIRST study visit? "),
                          ("P-005", "Different?"), ("../bad", "Different?")]:
            data = example()
            prompts = data["intake"]["comparison"]["prompts"]
            prompts.append(dict(prompts[0], id=qid, question=text))
            with self.subTest(qid=qid), self.assertRaises(ValueError):
                compile_task(data)

    def test_rubric_constraints(self):
        for key, value in [("scoring", "Deduct"), ("importance", "Extreme"),
                           ("criterion", " "), ("criterion_id", "P-001/answer/1")]:
            data = example()
            data["intake"]["comparison"]["prompts"][0]["rubrics"][0]["criteria"][0][key] = value
            with self.assertRaises(ValueError):
                compile_task(data)
        for key, value in [("dimension", "Method"), ("artifact", "../output.json"), ("criteria", [])]:
            data = example()
            data["intake"]["comparison"]["prompts"][0]["rubrics"][0][key] = value
            with self.assertRaises(ValueError):
                compile_task(data)

    def test_aggregate_limit_and_no_document_in_error(self):
        data = example()
        prompts = data["intake"]["comparison"]["prompts"]
        prompts[0]["rubrics"][0]["criteria"] *= 251
        prompts.append(dict(prompts[0], id="P-002", question="What is the next study visit?"))
        with self.assertRaisesRegex(ValueError, "500") as exc:
            compile_task(data)
        self.assertNotIn(data["document"], str(exc.exception))

    def test_missing_dependency(self):
        with patch.dict(sys.modules, {"trialdesignbench": None}), self.assertRaisesRegex(RuntimeError, "PYTHONPATH"):
            compile_task(example())


@unittest.skipUnless(find_spec("trialdesignbench") is not None, "Install the pinned TrialDesignBench package")
class NativeCompile(unittest.TestCase):
    def test_real_offline_build_and_cleanup(self):
        data = example()
        original = deepcopy(data)
        with (
            TemporaryDirectory() as tmp,
            patch("tempfile.tempdir", tmp),
            patch("socket.socket.connect", side_effect=AssertionError),
            patch("subprocess.Popen", side_effect=AssertionError),
        ):
            result = compile_task(data)
            self.assertEqual(list(Path(tmp).iterdir()), [])
        self.assertEqual(data, original)
        self.assertEqual(result["taskId"], "10-1234-demo")
        self.assertEqual(result["instructionHash"], sha256(result["instruction"].encode()).hexdigest())
        self.assertIn(data["document"], result["instruction"])
        self.assertIn("When is the first study visit?", result["instruction"])
        self.assertNotIn("Explains the first visit", result["instruction"])
        self.assertEqual(result["criteria"], [{
            "id": "P-001/answer/1", "question": "P-001", "dimension": "",
            "text": "Explains the first visit is on Day 12.", "importance": "High",
        }])
        data["intake"]["comparison"]["prompts"][0]["rubrics"][0]["criteria"][0]["importance"] = "Medium"
        revised = compile_task(data)
        self.assertEqual(result["instructionHash"], revised["instructionHash"])
        self.assertNotEqual(result["rubricHash"], revised["rubricHash"])

    def test_unsafe_generated_task_id(self):
        with patch("trialdesignbench.dataset.task_id_from_trial_id", return_value="../escape"):
            with self.assertRaisesRegex(ValueError, "unsafe"):
                compile_task(example())

    def test_duplicate_generated_criterion_id(self):
        from trialdesignbench import build
        native = build.build_tasks

        def duplicate_criterion(data, tasks, **kwargs):
            native(data, tasks, **kwargs)
            file = tasks / "10-1234-demo" / "tests" / "rubrics.json"
            private = json.loads(file.read_bytes())
            private["questions"][0]["rubrics"][0]["criteria"] *= 2
            file.write_text(json.dumps(private), encoding="utf-8")

        with patch.object(build, "build_tasks", side_effect=duplicate_criterion):
            with self.assertRaisesRegex(ValueError, "duplicate IDs"):
                compile_task(example())

    def test_literal_leakage_in_source_and_escaped_question(self):
        for where in ["question", "source"]:
            data = example()
            prompt = data["intake"]["comparison"]["prompts"][0]
            private = 'The answer is "12".'
            prompt["rubrics"][0]["criteria"][0]["criterion"] = private
            if where == "question":
                prompt["question"] += private
            else:
                data["document"] += private
            with self.subTest(where=where), self.assertRaisesRegex(ValueError, "private criterion") as exc:
                compile_task(data)
            self.assertNotIn(private, str(exc.exception))
