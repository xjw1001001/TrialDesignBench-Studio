"""Synthetic API probes for private grading and independent draft diagnostics."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.scoring_policy import channel
from scripts.dev import synthetic_workspace
from scripts.preview_scoring import synthetic_payload


def verify_compiled(root):
    check = unittest.TestCase()
    with TemporaryDirectory(dir=root) as tmp:
        storage = Path(tmp)

        def client():
            return TestClient(create_app(storage=storage), base_url="http://localhost")

        with client() as api:
            response = api.post("/api/compile", json=synthetic_payload())
            check.assertEqual(response.status_code, 200, response.text)
            task = response.json()
            check.assertNotIn("Adds an extra fictional procedure.", task["instruction"])
            check.assertNotIn("Deduct", task["instruction"])
            check.assertEqual([c["scoring"] for c in task["criteria"]], ["Add", "Deduct", "Add", "Add"])
            add = api.post("/api/compile", json=synthetic_payload(all_add=True)).json()
            check.assertEqual(task["instructionHash"], add["instructionHash"])
            check.assertNotEqual(task["rubricHash"], add["rubricHash"])
        route = "/api/score-compiled"
        with client() as api:
            body = {k: task[k] for k in ("taskId", "instructionHash", "rubricHash")}
            votes = {c["id"]: "fail" if c["scoring"] == "Deduct" else "pass" for c in task["criteria"]}
            body["verdicts"] = votes
            response = api.post(route, json=body)
            check.assertEqual(response.status_code, 200, response.text)
            scores = response.json()["questions"]
            check.assertEqual([q["score"] for q in scores], [2/3, 1])
            for change in (dict(instructionHash="0"*64), dict(rubricHash="0"*64), dict(taskId="other"),
                           dict(verdicts={}), dict(scoring="Add"), dict(criteria=task["criteria"])):
                check.assertEqual(api.post(route, json={**body, **change}).status_code, 422)
            duplicate = json.dumps(body).replace('"fail"', '"fail", "P-001/answer/2": "pass"')
            check.assertEqual(api.post(route, content=duplicate,
                                       headers={"Content-Type": "application/json"}).status_code, 400)

            question = synthetic_workspace()["decisions"][0]["questions"][0]
            question["criteria"][1]["scoring"] = "Deduct"
            draft = dict(question=question, keyIds=["window-High"],
                         verdicts={"window-High": "pass", "window-Low": "fail"})
            result = api.post("/api/score-guided", json=draft)
            check.assertEqual(result.status_code, 200, result.text)
            check.assertEqual(result.json()["questions"][0]["score"], 2/3)
            check.assertEqual(result.json()["conclusion"]["status"], "pass")
            draft["keyIds"] = ["window-Low"]
            check.assertEqual(api.post("/api/score-guided", json=draft).status_code, 422)
            with closing(sqlite3.connect(storage / "compiled-rubrics.sqlite3")) as db, db:
                db.execute("UPDATE rubrics SET raw=?", (b"{}",))
            check.assertEqual(api.post(route, json=body).status_code, 422)
    return dict(net=2/3, guided=2/3, reopened=True, tamperBlocked=True)


class CompiledAPITest(unittest.TestCase):
    def test_private_compilation(self):
        with TemporaryDirectory() as root:
            if channel() == "2":
                verify_compiled(root)
            else:
                with TestClient(create_app(storage=Path(root)), base_url="http://localhost") as client:
                    self.assertEqual(client.post("/api/compile", json=synthetic_payload()).status_code, 422)
                    self.assertFalse((Path(root) / "compiled-rubrics.sqlite3").exists())
