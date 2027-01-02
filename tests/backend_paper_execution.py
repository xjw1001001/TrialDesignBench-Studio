"""Offline paper replay tests with a synthetic public task and a fake Harbor process."""

import json
import os
import time
import unittest
from copy import deepcopy
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from backend.ai_service import single_response_hash
from backend.harbor_service import VERSION, digest, read, write
from backend.paper.execution import PaperExecution, solver_payload
from scripts.harbor_pair.contract import validate

if __package__:
    from .backend_harbor_service import TEXT, judge_reply, workspace
else:
    from backend_harbor_service import TEXT, judge_reply, workspace


@unittest.skipUnless(find_spec("trialdesignbench"), "Install the pinned TrialDesignBench package")
class PaperReplay(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        self.launch = Mock()
        self.launch.return_value.poll.return_value = None
        self.runner = PaperExecution(self.folder, self.launch)
        self.item = workspace()["decisions"][0]["questions"][0]
        self.item["rule"] = "PRIVATE prespecified rule"
        self.item["criteria"][0]["checks"] = ["PRIVATE diagnostic"]
        self.value = {
            "inputs_used": "Two and four", "method": "Addition",
            "calculated_value": "6", "code": "print(6)",
        }

    def result(self):
        return {
            "runId": "solver-run",
            "receipt": {
                "operation": "solver", "status": "completed",
                "payloadHash": digest(solver_payload(self.item, TEXT)),
                "responseHash": single_response_hash(self.value),
            },
            "value": self.value,
        }

    def start(self, result=None, *, confirm=True):
        return self.runner.start("version", self.item, TEXT, "P-001", result or self.result(), confirm=confirm)

    def launch_once(self):
        row = self.start()
        self.assertEqual(row["status"], "running")
        self.key = row["id"]
        self.path = self.launch.call_args.args[0]
        self.assertEqual(self.path.parent.name, "harbor-single")
        task = read(self.path / "task.json")
        validate(task, None, single=True)
        self.assertEqual(task["promptId"], "P-001")
        self.assertEqual(task["runId"], self.key)
        self.assertEqual(task["instruction"].count(TEXT), 1)
        self.assertEqual(task["instruction"], json.loads(solver_payload(self.item, TEXT)["content"])["instruction"])
        self.assertEqual([f.name for f in self.path.iterdir()], ["task.json"])
        self.assertNotIn("PRIVATE", json.dumps(task))
        self.assertNotIn("The expected sum is six.", json.dumps(task))
        answer = task["workflow"]
        self.assertEqual(answer["code"], self.value["code"])
        self.report = {
            "runId": self.key, "taskHash": row["taskHash"], "skillHash": None, "harborVersion": VERSION,
            "image": "tdb-studio-r:2", "imageId": "sha256:" + "a" * 64,
            "workflow": {
                "trialId": "fictional", "skillHash": None, "status": "passed", "reward": 1, "reason": "",
                "stdout": "6", "answerHash": digest(answer["output"]), "codeHash": digest(answer["code"]),
            },
        }
        return answer["output"]["output"][0]["output"]

    def status(self):
        return self.runner.status("version", self.key)

    def test_approved_input_only(self):
        payload = solver_payload(self.item, TEXT)
        self.assertEqual(payload["stage"], "single")
        self.assertEqual(set(json.loads(payload["content"])), {"instruction"})
        self.assertNotIn("PRIVATE", payload["content"])
        for secret in ("PRIVATE prespecified rule", "PRIVATE diagnostic", "The expected sum is six."):
            with self.assertRaises(ValueError):
                solver_payload({**self.item, "prompt": self.item["prompt"] + "\n" + secret}, TEXT)
        self.assertEqual(solver_payload({**self.item, "rule": TEXT}, TEXT), payload)
        with self.assertRaises(ValueError):
            solver_payload({**self.item, "criteria": self.item["criteria"][:-1]}, TEXT)
        for change in ({"scoring": "Penalize"}, {"id": "inputs"}):
            with patch.dict(self.item["criteria"][0], change), self.assertRaises(ValueError):
                solver_payload(self.item, TEXT)
        self.launch.assert_not_called()

    def test_explicit_opt_in_and_binding(self):
        result = self.result()
        with self.assertRaises(ValueError):
            self.start(result, confirm=1)
        for key, value in [("operation", "answer"), ("status", "failed"), ("responseHash", "stale")]:
            with patch.dict(result["receipt"], {key: value}), self.assertRaises(ValueError):
                self.start(result)
        with patch.dict(self.item, {"prompt": "A changed task?"}), self.assertRaises(ValueError):
            self.start(result)
        with self.assertRaises(ValueError):
            self.runner.start("version", self.item, TEXT + " New source.", "P-001", result, confirm=True)
        with patch.dict(self.value, {"code": ""}), self.assertRaises(ValueError):
            self.start()
        with patch.dict(self.value, {"extra": "field"}), self.assertRaises(ValueError):
            self.start()
        self.launch.assert_not_called()

    def test_mixed_question_must_be_explicit_and_cannot_split_a_penalty(self):
        from backend.scoring_policy import channel
        implicit = deepcopy(self.item)
        for c in implicit["criteria"]:
            del c["scoring"]
        original = solver_payload(self.item, TEXT)
        self.assertEqual(solver_payload(implicit, TEXT), original)
        penalty = dict(id="extra", text="States an unsupported group size.", dimension="Inputs used",
                       importance="Low", scoring="Deduct")
        implicit["criteria"].append(penalty)
        with self.assertRaises(ValueError):
            solver_payload(implicit, TEXT)
        self.item["criteria"].append(penalty)
        if channel() == "2":
            self.assertEqual(solver_payload(self.item, TEXT), original)
        else:
            with self.assertRaises(ValueError):
                solver_payload(self.item, TEXT)
        penalty["checks"] = ["first", "second"]
        with self.assertRaises(ValueError):
            solver_payload(self.item, TEXT)
        self.launch.assert_not_called()

    def test_one_replay_and_grade_after_restart(self):
        values = self.launch_once()
        self.assertEqual(values["dimensions"]["calculated_value"], "6")
        self.assertNotIn("packet", self.status())
        self.assertEqual(self.start()["id"], self.key)
        self.launch.assert_called_once()
        write(self.path / "result.json", self.report)
        self.runner = PaperExecution(self.folder, self.launch)
        row = self.status()
        self.assertEqual(row["replay"]["reward"], 1)
        self.assertNotIn("packet", self.runner.history("version")[0])
        self.assertEqual(self.runner.history("other"), [])
        for version, key in (("other", self.key), ("version", "../unsafe")):
            with self.assertRaises(ValueError):
                self.runner.status(version, key)
        packet = row["packet"]
        for value in ("PRIVATE solution", "PRIVATE diagnostic", self.key, "solver-run"):
            self.assertNotIn(value, json.dumps(packet))
        reply = judge_reply(packet)
        with self.assertRaises(ValueError):
            self.runner.grade("version", self.key, reply, confirm=False)
        with patch.dict(reply, {"requestHash": "0" * 64}), self.assertRaises(ValueError):
            self.runner.grade("version", self.key, reply, confirm=True)
        outcome = self.runner.grade("version", self.key, reply, confirm=True)
        self.assertEqual(outcome["status"], "scored")
        self.assertEqual(outcome["score"]["mean"], 1)
        self.assertEqual([c["criterionId"] for c in outcome["score"]["criteria"]], ["inputs", "how", "total"])
        self.assertEqual(self.status(), outcome)
        with self.assertRaises(ValueError):
            self.runner.grade("version", self.key, reply, confirm=True)

    def test_extraction_requires_actual_script(self):
        self.item.update(kind="extraction_only", criteria=[{
            "id": "source", "dimension": "", "importance": "High", "text": "Lists the supplied group sizes.",
        }])
        self.value = {"extracted_value": "Two and four", "code": "print(c(2,4))"}
        self.assertEqual(self.launch_once(), {"extracted_value": "Two and four"})

    def test_execution_zero_survives_text_grade(self):
        self.launch_once()
        self.report["workflow"].update(status="failed", reason="R failed.", stdout="", reward=0)
        write(self.path / "result.json", self.report)
        result = self.runner.grade("version", self.key, judge_reply(self.status()["packet"]), confirm=True)
        self.assertEqual(result["score"]["mean"], 1)
        self.assertEqual(result["replay"]["reward"], 0)

    def test_reject_mismatched_reports(self):
        for field, value in [
            ("runId", "other"), ("imageId", "bogus"), ("skillHash", "skill"), ("taskHash", "old"),
            ("answerHash", "changed"), ("codeHash", "changed"), ("reward", 0), ("stdout", ""),
        ]:
            with self.subTest(field):
                self.launch.return_value = Mock()
                self.launch.return_value.poll.return_value = None
                self.launch_once()
                report = deepcopy(self.report)
                (report if field in report else report["workflow"])[field] = value
                write(self.path / "result.json", report)
                row = self.status()
                self.assertEqual(row["status"], "failed")
                self.assertNotIn("packet", row)
                self.assertNotIn("replay", row)
                self.launch.return_value.poll.return_value = 0

    def test_no_local_execution_fallback(self):
        self.launch.side_effect = OSError("not installed")
        row = self.start()
        self.assertEqual(row["status"], "failed")
        self.assertNotIn("replay", row)
        self.assertNotIn("packet", row)

    def test_paper_routes_use_only_the_confirmed_frozen_solver_job(self):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "fixture-test-no-external-calls",
                                     "STUDIO_AI_MODEL": "fixture-solver",
                                     "STUDIO_DATA_DIR": str(self.folder)}, clear=True):
            if __package__:
                from . import serve_paper_fixture as fixture
            else:
                import serve_paper_fixture as fixture
            from backend.app import create_app
            app = create_app(storage=self.folder)
        app.state.ai.call = fixture.provider
        app.state.papers.harbor.launcher = self.launch
        self.enterContext(patch("backend.app.load_seed", fixture.seed))
        client = self.enterContext(TestClient(app, base_url="http://127.0.0.1:8940",
                                              headers={"x-studio-client": "local"}))

        def post(path, body, status=200):
            response = client.post(path, json=body)
            self.assertEqual(response.status_code, status, response.text)
            return response.json()

        state = client.get("/api/state").json()["data"]
        trial = state["trials"][0]
        selected = [[d["id"], d["questions"][0]["id"]] for d in state["decisions"]]
        created = post("/api/papers", dict(project=state["projects"][0]["id"], trial=trial["id"],
                                           protocolHash=trial["workflowProtocol"]["hash"],
                                           owner="Tester", selected=selected))
        paper = "/api/papers/" + created["id"]
        request = dict(stage="solver", ids=["L-001"])
        preview = post(paper + "/preview", request)
        run = post(paper + "/runs", dict(**request, ticket=preview["ticket"], confirm=True))
        for _ in range(200):
            progress = client.get("/api/paper-runs/" + run["runId"]).json()
            if progress["status"] != "running":
                break
            time.sleep(0.02)
        self.assertEqual(progress["status"], "completed")
        root = paper + "/execution"
        selection = dict(runId=run["runId"], itemId="L-001", confirm=True)
        for extra in ({"confirm": False}, {"itemId": "L-002"}, {"instruction": "fake"}, {"code": "print(99)"}):
            post(root, {**selection, **extra}, 422)
        self.launch.assert_not_called()
        replay = post(root, selection)
        self.launch.assert_called_once()
        directory = self.launch.call_args.args[0]
        task = read(directory / "task.json")
        self.assertNotIn(fixture.WRONG, json.dumps(task))
        write(directory / "result.json", dict(
            runId=replay["id"], taskHash=digest(task["instruction"]), harborVersion=VERSION,
            image="tdb-studio-r:2", imageId="sha256:" + "a" * 64, skillHash=None,
            workflow=dict(trialId="fictional", status="passed", reward=1, stdout="30", reason="",
                          answerHash=digest(task["workflow"]["output"]),
                          codeHash=digest(task["workflow"]["code"]), skillHash=None),
        ))
        url = root + "/" + replay["id"]
        packet = client.get(url).json()["packet"]
        self.assertIn(fixture.WRONG, packet["content"])
        reply = judge_reply(packet)
        reply["results"][0]["evidence"] = "Day 30"
        scored = post(url + "/grade", dict(reply=reply, confirm=True))
        self.assertEqual(scored["status"], "scored")
        self.assertEqual(client.get(root).json(), [scored])
        self.assertIsNone(client.get(paper).json()["score"])
