"""Offline PR5 compile and score checks. The paired job runs the v2-only cases."""
from contextlib import redirect_stdout
from copy import deepcopy
from hashlib import sha256
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from pydantic import ValidationError

from backend import compile_task as compiler
from backend.scoring_policy import channel
from backend.score_task import score_rubric, score_task
from scripts import dev, preview_scoring as demo


def prompts(payload):
    return payload["intake"]["comparison"]["prompts"]


def checks(payload):
    return prompts(payload)[0]["rubrics"][0]["criteria"]


class PrivateBoundary(unittest.TestCase):
    def test_existing_add_adapter_and_original_prompt_stay_closed(self):
        payload = demo.synthetic_payload()
        with self.assertRaisesRegex(ValueError, "scoring"):
            compiler.compile_task(payload)
        with self.assertRaises(ValidationError):
            compiler._Prompt.model_validate(prompts(payload)[0])
        with self.assertRaises(ValueError):
            score_task({"criteria": [dict(id="x", question="P-001", dimension="", importance="High",
                                           verdict="fail", scoring="Deduct")]})
        task = compiler.compile_task(demo.synthetic_payload(all_add=True))
        self.assertTrue(all("scoring" not in c for c in task["criteria"]))

    def test_switch_and_verified_v2_are_both_mandatory(self):
        import trialdesignbench
        flags = ["0", "yes"]
        if trialdesignbench.__version__ == "1.7.3":
            flags.append("1")
        for flag in flags:
            with (
                self.subTest(flag=flag),
                patch.dict(os.environ, STUDIO_SCORING_V2=flag),
                patch.object(compiler, "_build", side_effect=AssertionError),
                self.assertRaises(ValueError),
            ):
                compiler.compile_private(demo.synthetic_payload())

    def test_private_intake_requires_explicit_polarity_and_credit_per_dimension(self):
        payload = demo.synthetic_payload()
        prompt = prompts(payload)[0]
        compiler._PromptV2.model_validate(prompt)
        for field in ("scoring", "criterion_id"):
            invalid = deepcopy(payload)
            row = checks(invalid)[1]
            if field == "scoring":
                row.pop(field)
            else:
                row[field] = "P-001/answer/1"
            with self.assertRaises(ValueError):
                compiler._validate(invalid, model=compiler._IntakeV2)
        rows = checks(payload)
        rows[0]["scoring"] = "Deduct"
        with self.assertRaisesRegex(ValueError, "Add criterion"):
            compiler._validate(payload, model=compiler._IntakeV2)
        rows[0]["scoring"] = "Add"
        prompt["question_type"] = "derivation_required"
        prompt["rubrics"] = [dict(dimension=d, artifact="output.json", criteria=[rows[i % 2]])
                             for i, d in enumerate(compiler.DIMENSIONS)]
        with self.assertRaisesRegex(ValueError, "Add criterion"):
            compiler._validate(payload, model=compiler._IntakeV2)


@unittest.skipUnless(channel() == "2", "Requires the pinned v2 environment")
class PrivateBuild(unittest.TestCase):
    def test_order_hashes_and_polarity_are_bound_to_the_private_build(self):
        payload = demo.synthetic_payload()
        original = deepcopy(payload)
        with (
            TemporaryDirectory() as tmp,
            patch("tempfile.tempdir", tmp),
            patch("socket.socket.connect", side_effect=AssertionError),
            patch("subprocess.Popen", side_effect=AssertionError),
        ):
            task, rubric, raw = compiler.compile_private_bytes(payload)
            self.assertEqual(list(Path(tmp).iterdir()), [])
        self.assertEqual(payload, original)
        self.assertEqual(sha256(raw).hexdigest(), task["rubricHash"])
        self.assertEqual(json.loads(raw), rubric.model_dump(mode="json"))
        self.assertEqual(sha256(task["instruction"].encode()).hexdigest(), task["instructionHash"])
        ids = [c["id"] for c in task["criteria"]]
        self.assertEqual(ids, ["P-001/answer/1", "P-001/answer/2", "P-002/answer/1", "P-002/answer/2"])
        self.assertEqual([c["scoring"] for c in task["criteria"]], ["Add", "Deduct", "Add", "Add"])
        for c in task["criteria"]:
            self.assertNotIn(c["text"], task["instruction"])
            self.assertNotIn(c["id"], task["instruction"])
        for d in dev.synthetic_workspace()["decisions"]:
            self.assertNotIn(d["questions"][0]["referenceAnswer"], task["instruction"])
        base, additive = compiler.compile_private(demo.synthetic_payload(all_add=True))
        self.assertEqual(base["instruction"], task["instruction"])
        self.assertEqual([c["id"] for c in base["criteria"]], ids)
        self.assertNotEqual(base["rubricHash"], task["rubricHash"])
        marks = dict.fromkeys(reversed(ids), "pass")
        marks[ids[1]] = "fail"
        self.assertEqual(score_rubric(additive, marks)["questions"][0]["score"], .75)
        card = score_rubric(rubric, marks)
        self.assertEqual(card["questions"][0]["score"], 2 / 3)
        self.assertEqual(card["questions"][0]["penalty"], 1)
        self.assertAlmostEqual(card["rubricPenalty"], 1 / 6)

    def test_first_penalty_and_reordering_preserve_full_rows(self):
        payload = demo.synthetic_payload()
        rows = checks(payload)
        rows.reverse()
        rows[1]["criterion"] = rows[0]["criterion"]
        rows[1]["importance"] = rows[0]["importance"]
        task, rubric = compiler.compile_private(payload)
        self.assertEqual(task["criteria"][0]["scoring"], "Deduct")
        self.assertEqual(task["criteria"][1]["scoring"], "Add")
        ids = [r["id"] for r in task["criteria"]]
        marks = dict.fromkeys(ids, "pass")
        marks[ids[0]] = "fail"
        first = score_rubric(rubric, marks)["questions"][0]
        self.assertEqual((first["earned"], first["possible"], first["penalty"], first["score"]), (1, 1, 1, 0))
        rows.reverse()
        other, _ = compiler.compile_private(payload)
        self.assertEqual(other["instructionHash"], task["instructionHash"])
        self.assertNotEqual(other["rubricHash"], task["rubricHash"])

        prompt = prompts(payload)[0]
        prompt["question_type"] = "derivation_required"
        prompt["rubrics"] = [dict(artifact="output.json", dimension=dim, criteria=deepcopy(rows))
                             for dim in compiler.DIMENSIONS]
        task, _ = compiler.compile_private(payload)
        self.assertEqual([c["id"] for c in task["criteria"] if c["question"] == "P-001"], [
            "P-001/inputs-used/1", "P-001/inputs-used/2", "P-001/method/1", "P-001/method/2",
            "P-001/calculated-value/1", "P-001/calculated-value/2",
        ])

    def test_build_cannot_drop_duplicate_or_relabel_private_rows(self):
        payload = demo.synthetic_payload()
        task, _, raw = compiler.compile_private_bytes(payload)
        for change in ("missing-schema", "wrong-schema", "duplicate-id", "omit", "add", "flip", "reorder"):
            data = json.loads(raw)
            group = data["questions"][0]
            rows = group["rubrics"][0]["criteria"]
            if change == "missing-schema":
                rows[0].pop("schema_version")
            elif change == "wrong-schema":
                group["schema_version"] = "1"
            elif change == "duplicate-id":
                rows[1]["criterion_id"] = rows[0]["criterion_id"]
            elif change == "omit":
                rows.pop()
            elif change == "add":
                rows.append(dict(rows[1], criterion_id="P-001/answer/3"))
            elif change == "flip":
                rows[1]["scoring"] = "Add"
            else:
                rows.reverse()
            result = task["taskId"], task["instruction"].encode(), json.dumps(data).encode()
            with (
                self.subTest(change=change),
                patch.object(compiler, "_build", return_value=result),
                self.assertRaisesRegex(ValueError, "private rubric"),
            ):
                compiler.compile_private(payload)
        duplicate = b'{"schema_version":"1",' + raw[1:]
        with (
            patch.object(compiler, "_build", return_value=(task["taskId"], task["instruction"].encode(), duplicate)),
            self.assertRaisesRegex(ValueError, "Duplicate fields"),
        ):
            compiler.compile_private(payload)

    def test_penalty_leak_in_source_or_prompt_aborts_without_echoing_it(self):
        secret = 'Private penalty "extra visit".'
        for field in ("document", "question"):
            payload = demo.synthetic_payload()
            checks(payload)[1]["criterion"] = secret
            target = payload if field == "document" else prompts(payload)[0]
            target[field] += secret
            with self.assertRaisesRegex(ValueError, "private criterion") as err:
                compiler.compile_private(payload)
            self.assertNotIn(secret, str(err.exception))

    def test_cli_custom_marks_require_all_distinct_ids_and_matching_rubric(self):
        stream = StringIO()
        with redirect_stdout(stream), patch.object(demo, "score_rubric", side_effect=AssertionError):
            demo.main(["--list-ids"])
        binding = json.loads(stream.getvalue())
        self.assertEqual(set(binding), {"synthetic", "taskId", "instructionHash", "rubricHash", "criterionIds"})
        flags = ["--rubric-hash", binding["rubricHash"]]
        ids = binding["criterionIds"]
        marks = [key + "=pass" for key in reversed(ids)]
        stream = StringIO()
        with redirect_stdout(stream):
            demo.main(flags + [arg for mark in marks for arg in ("--verdict", mark)])
        self.assertEqual(json.loads(stream.getvalue())["scores"]["mean"], 1)
        with self.assertRaisesRegex(ValueError, "rubric-hash"):
            demo.preview(all_add=True, verdicts=marks, rubric_hash=binding["rubricHash"])
        for bad in (marks[1:], marks + marks[:1], marks + ["unknown=pass"], ["=no"]):
            with self.assertRaises(ValueError):
                demo.preview(verdicts=bad, rubric_hash=binding["rubricHash"])
