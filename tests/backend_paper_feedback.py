"""A disposable local study with fake provider replies and a fake Harbor report."""
from importlib.util import find_spec
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from backend.harbor_service import VERSION, digest, read, write
from backend.paper.store import digest as record_digest

if __package__:
    from . import serve_paper_fixture as fixture
else:
    import serve_paper_fixture as fixture


def seed(root, *, mixed=False):
    data = fixture.seed(root)
    decision = data["decisions"][0]
    decision["rule"] = "PRIVATE limiting rule"
    q = decision["questions"][0]
    q.update(kind="derivation_required", prompt=fixture.COUNT, referenceAnswer="PRIVATE answer",
             criteria=[dict(id=key, text="PRIVATE " + text, dimension=dim, scoring="Add", importance=weight)
                       for key, text, dim, weight in [
                           ("in", "limits", "Inputs used", "Medium"),
                           ("how", "inclusive", "Method", "Low"),
                           ("total", "five days", "Calculated value", "High"),
                       ]])
    if mixed:
        q["criteria"].append(dict(id="exclusive", dimension="Calculated value", scoring="Deduct",
                                  text="PRIVATE Claims four days by excluding the final day.", importance="Low"))
    return data


@unittest.skipUnless(find_spec("trialdesignbench"), "Requires local TDB")
class PaperFeedback(unittest.TestCase):
    mixed = False

    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        with patch.dict(os.environ, {"OPENAI_API_KEY": "fixture-test-no-external-calls",
                                     "STUDIO_AI_MODEL": "fixture-solver", "STUDIO_AI_JUDGE_MODEL": "fixture-judge",
                                     "STUDIO_PAPERS": "1", "STUDIO_DATA_DIR": str(self.folder)}, clear=True):
            from backend.app import create_app
            app = create_app(storage=self.folder)
        self.app = app
        self.log = []
        self.fail_call = 0
        self.drift_call = 0
        app.state.ai.call = self.provider
        self.launch = Mock()
        self.launch.return_value.poll.return_value = None
        app.state.papers.harbor.launcher = self.launch
        self.enterContext(patch("backend.app.load_seed", lambda root: seed(root, mixed=self.mixed)))
        self.client = self.enterContext(TestClient(app, base_url="http://127.0.0.1:8940",
                                                   headers={"x-studio-client": "local"}))
        data = self.get("/api/state")["data"]
        trial = data["trials"][0]
        selected = [[d["id"], d["questions"][0]["id"]] for d in data["decisions"]]
        created = self.post("/api/papers", dict(project=data["projects"][0]["id"], trial=trial["id"],
                                                 protocolHash=trial["workflowProtocol"]["hash"],
                                                 owner="Tester", selected=selected))
        self.paper = "/api/papers/" + created["id"]
        self.root = self.paper + "/execution"

    def provider(self, config, _system, content, schema, _limit):
        self.log.append(config.model)
        if len(self.log) == self.fail_call:
            return dict(model=config.model, value={}, inputTokens=1, outputTokens=1)
        data = json.loads(content)
        if "instruction" in data:
            revised = "r_stdout" in data["instruction"]
            value = dict(inputs_used="26 to 30", method="Inclusive counting",
                         calculated_value="5 days" if revised else "4 days",
                         code="print(999)" if revised else "print(30 - 26 + 1)")
        else:
            q, = data["questions"]
            value = dict(verdicts=[dict(id=c["id"], verdict="fail" if
                         c["dimension"] == "Calculated value" and "4 days" in q["answer"] else "pass",
                         rationale="Synthetic assessment") for c in q["criteria"]])
        model = "different" if len(self.log) == self.drift_call else config.model
        return dict(model=model, value=value, inputTokens=1, outputTokens=1)

    def post(self, path, body, status=200):
        response = self.client.post(path, json=body)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def get(self, path, status=200):
        response = self.client.get(path)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def send(self, path, preview, expected="completed", **request):
        job = self.post(path + "/runs", dict(**request, ticket=preview["ticket"], confirm=True))
        for _ in range(200):
            result = self.get("/api/paper-runs/" + job["runId"])
            if result["status"] != "running":
                break
            time.sleep(0.02)
        self.assertEqual(result["status"], expected, result)
        return job["runId"]

    def start(self):
        request = dict(stage="solver", ids=["L-001"])
        run = self.send(self.paper, self.post(self.paper + "/preview", request), **request)
        row = self.post(self.root, dict(runId=run, itemId="L-001", confirm=True))
        self.replay = self.root + "/" + row["id"]
        self.url = self.replay + "/feedback"
        return row

    def replayed(self, passed=True):
        row = self.start()
        directory = self.launch.call_args.args[0]
        task = read(directory / "task.json")
        write(directory / "result.json", dict(
            runId=row["id"], taskHash=digest(task["instruction"]), harborVersion=VERSION,
            image="tdb-studio-r:2", imageId="sha256:" + "a" * 64, skillHash=None,
            workflow=dict(trialId="fictional", status="passed" if passed else "failed", reward=int(passed),
                          stdout="[1] 5" if passed else "", reason="" if passed else "Failed execution",
                          answerHash=digest(task["workflow"]["output"]),
                          codeHash=digest(task["workflow"]["code"]), skillHash=None),
        ))
        return self.get(self.replay)

    def preview(self, stage="r_feedback", status=200):
        return self.post(self.url + "/preview", dict(stage=stage), status)

    def test_compare_revision_and_restore_from_receipts(self):
        original = self.replayed()
        self.assertIn("PRIVATE", original["packet"]["content"])
        self.assertEqual(self.get(self.url)["stage"], "r_feedback")
        self.app.state.ai.models["answer"] = "new-solver"
        self.preview("r_compare", 409)
        for key in ("code", "stdout", "model", "answer", "itemId"):
            self.post(self.url + "/preview", {"stage": "r_feedback", key: "override"}, 422)
        preview = self.preview()
        self.assertEqual(len(self.log), 1)
        revision, = preview["requests"]
        self.assertEqual(revision["model"], "fixture-solver")
        self.assertNotIn("PRIVATE", revision["content"])
        instruction = json.loads(revision["content"])["instruction"]
        doc = json.loads(instruction.split("## Input document\n")[1])
        self.assertEqual(set(doc), {"protocol", "previous_submission", "r_stdout"})
        self.assertEqual(doc["previous_submission"]["calculated_value"], "4 days")
        self.assertEqual(doc["r_stdout"], original["replay"]["stdout"])
        self.assertEqual(doc["r_stdout"].strip(), "[1] 5")
        start = dict(stage="r_feedback", ticket=preview["ticket"], confirm=False)
        self.post(self.url + "/runs", start, 422)
        self.send(self.url, preview, stage="r_feedback")
        self.post(self.url + "/runs", {**start, "confirm": True}, 409)
        updated = self.get(self.url)
        self.assertTrue(updated["codeChanged"])
        self.assertEqual(updated["after"]["calculated_value"], "5 days")
        grading = self.preview("r_compare")
        self.assertEqual(grading["count"], 2)
        before, after = [json.loads(r["content"])["questions"][0] for r in grading["requests"]]
        self.assertIn("4 days", before["answer"])
        self.assertIn("5 days", after["answer"])
        self.assertEqual(before["code"], doc["previous_submission"]["code"])
        self.assertEqual(before, dict(after, answer=before["answer"]))
        self.assertIn("PRIVATE five days", json.dumps(after))
        # Match only what reaches the judge. Random receipt IDs can contain "999".
        for request in grading["requests"]:
            self.assertEqual(request["model"], "fixture-judge")
            wire = json.dumps([request["system"], request["content"], request["schema"]])
            for token in ("fixture-solver", "print(999)", "PRIVATE answer", "r_stdout", "PRIVATE limiting rule"):
                self.assertNotIn(token, wire)
        self.send(self.url, grading, stage="r_compare")
        saved = self.get(self.url)
        self.assertIsNone(saved["stage"])
        self.assertEqual(saved["comparison"]["scores"][1], 1)
        self.assertLess(saved["comparison"]["scores"][0], 1)
        self.assertEqual(self.get(self.replay), original)
        self.assertEqual(self.log, ["fixture-solver"] * 2 + ["fixture-judge"] * 2)
        self.assertIsNone(self.get(self.paper)["score"])
        self.assertEqual(self.get(self.url), saved)
        self.preview("r_compare", 409)
        self.launch.assert_called_once()

    def test_failed_replay_and_unknown_version(self):
        self.replayed(False)
        self.preview(status=422)
        self.get(self.url.replace(self.paper, "/api/papers/absent"), 404)
        self.assertEqual(len(self.log), 1)

    def freeze_paper(self, *, legacy=False):
        self.app.state.ai.call = fixture.provider
        for stage in ("answer", "judge"):
            request = dict(stage=stage, ids=[q["id"] for q in self.get(self.paper)["edition"]["items"]])
            self.send(self.paper, self.post(self.paper + "/preview", request), **request)
        ordinary = self.get(self.paper)
        for item, row in ordinary["reviews"].items():
            self.post(self.paper + "/decision", dict(owner="Reviewer", itemId=item, note="Checked",
                      gradeId=row["grade"]["receipt"]["id"]))
        if legacy:
            manifest = []
            for item in ordinary["edition"]["items"]:
                row = ordinary["reviews"][item["id"]]
                manifest.append(dict(itemId=item["id"], revision=record_digest(item),
                                     answer=row["answer"]["receipt"]["id"], grade=row["grade"]["receipt"]["id"]))
            self.app.state.papers.db.record(ordinary["edition"]["id"], dict(
                type="freeze", owner="Author", manifest=manifest))
        else:
            self.post(self.paper + "/freeze", dict(confirm=True, owner="Author"))
        return ordinary

    def test_frozen_paired_ratings_stay_distinct_and_never_use_the_current_scorer(self):
        with patch("backend.paper.execution.DIMENSIONS", ("Inputs used", "Calculated value", "Method")):
            self.replayed()
        self.send(self.url, self.preview(), stage="r_feedback")
        self.send(self.url, self.preview("r_compare"), stage="r_compare")
        measured = self.get(self.url)
        ordinary = self.freeze_paper()
        with (patch("backend.paper.r_feedback.grade_summary", side_effect=AssertionError),
              patch("backend.paper.api.grade_summary", side_effect=AssertionError)):
            self.assertEqual(self.get(self.url), measured)
            self.assertEqual(self.get(self.paper)["score"], ordinary["score"])
            db = self.app.state.papers.db
            events = db.events(ordinary["edition"]["id"])
            with patch.object(db, "archive", return_value=(events, [])):
                self.get(self.url, 409)
        self.launch.assert_called_once()

    def test_legacy_feedback_shows_raw_judgments_without_scoring_or_reducing(self):
        with patch("backend.paper.execution.DIMENSIONS", ("Inputs used", "Calculated value", "Method")):
            replay = self.replayed()
        self.send(self.url, self.preview(), stage="r_feedback")
        self.send(self.url, self.preview("r_compare"), stage="r_compare")
        measured = self.get(self.url)
        self.freeze_paper(legacy=True)
        wb = self.app.state.papers
        history, results = wb.jobs.archived(replay["versionId"])
        verdicts = [r["value"]["verdicts"] for r in results if r["stage"] == "r_compare"]
        with (patch("backend.paper.r_feedback.grade_summary", side_effect=AssertionError),
              patch("backend.paper.r_feedback.reduced_marks", side_effect=AssertionError)):
            saved = self.get(self.url)
            self.assertEqual(saved["before"], measured["before"])
            self.assertEqual(saved["after"], measured["after"])
            self.assertIsNone(saved["comparison"]["scores"])
            self.assertEqual([c["marks"] for c in saved["comparison"]["checks"]],
                             [list(pair) for pair in zip(*verdicts, strict=True)])
            with (patch.object(wb.jobs, "archived", return_value=(history, results)),
                  patch.dict(verdicts[0][0], id="unknown")):
                self.get(self.url, 409)
            # A later paper calculation does not supply the missing R history.
            source = self.get(self.paper)["scoreHistory"]["sourceHash"]
            self.post(self.paper + "/recompute", dict(owner="Reviewer", confirm=True, sourceHash=source),
                      409 if replay.get("scoringVersion") == "2" else 200)
            self.assertEqual(self.get(self.url), saved)
        self.assertEqual(len(self.log), 4)
        self.launch.assert_called_once()

    def test_mismatched_revision_cannot_be_graded(self):
        self.replayed()
        self.drift_call = 2
        self.send(self.url, self.preview(), stage="r_feedback")
        self.preview("r_compare", 422)
        self.assertEqual(len(self.log), 2)

    def test_judge_drift_cannot_produce_a_comparison(self):
        self.replayed()
        self.send(self.url, self.preview(), stage="r_feedback")
        self.drift_call = 4
        self.send(self.url, self.preview("r_compare"), stage="r_compare")
        self.assertIn("different judge", self.get(self.url, 422)["detail"])
        self.assertIsNone(self.get(self.paper)["score"])

    def test_frozen_replay_preserves_history_and_invalidates_open_preview(self):
        self.replayed()
        self.send(self.url, self.preview(), stage="r_feedback")
        view = self.get(self.url)
        preview = self.preview("r_compare")
        self.freeze_paper(legacy=True)
        self.assertEqual(self.get(self.url), view)
        self.preview("r_compare", 409)
        self.post(self.url + "/runs", dict(stage="r_compare", ticket=preview["ticket"], confirm=True), 409)
        self.post(self.replay + "/grade", dict(reply={}, confirm=True), 409)
        self.assertEqual(len(self.log), 2)

    def test_different_provider_cannot_receive_prior_submission(self):
        self.replayed()
        self.app.state.ai.url = "https://alternate.invalid"
        self.preview(status=409)
        self.assertEqual(len(self.log), 1)

    def test_only_unfinished_judge_call_retries(self):
        self.replayed()
        self.send(self.url, self.preview(), stage="r_feedback")
        self.fail_call = 4
        self.send(self.url, self.preview("r_compare"), "failed", stage="r_compare")
        self.app.state.ai.models["judge"] = "new-judge"
        retry = self.preview("r_compare")
        self.assertEqual(retry["count"], 1)
        self.assertEqual(retry["requests"][0]["model"], "fixture-judge")
        self.send(self.url, retry, stage="r_compare")
        self.assertEqual(self.get(self.url)["comparison"]["scores"][1], 1)


@unittest.skipUnless(find_spec("trialdesignbench"), "Requires local TDB")
class MixedFeedback(unittest.TestCase):
    def test_mixed_feedback_requires_v2_writes_but_no_scorer_for_archive_reads(self):
        from backend.paper.execution import _intake
        from backend.scoring_policy import channel
        if channel() == "1":
            item = seed(Path(self.enterContext(TemporaryDirectory())), mixed=True)["decisions"][0]["questions"][0]
            with self.assertRaisesRegex(ValueError, "criterion scoring"):
                _intake(item, "P-001")
            return
        case = PaperFeedback()
        case.mixed = True
        self.addCleanup(case.doCleanups)
        case.setUp()
        case.replayed()
        for stage in ("r_feedback", "r_compare"):
            case.send(case.url, case.preview(stage), stage=stage)
        measured = case.get(case.url)
        self.assertEqual(measured["comparison"]["scores"], [2 / 6, 1])
        self.assertEqual(measured["comparison"]["criteria"][-1]["scoring"], "Deduct")
        case.freeze_paper()
        with (patch.dict(os.environ, {"STUDIO_SCORING_V2": "0"}),
              patch("backend.scoring_policy.resolve", side_effect=AssertionError),
              patch("backend.paper.packets.resolve", side_effect=AssertionError),
              patch("backend.paper.provenance.resolve", side_effect=AssertionError),
              patch("backend.paper.r_feedback.grade_summary", side_effect=AssertionError),
              patch("backend.paper.r_feedback.reduced_marks", side_effect=AssertionError),
              patch("trialdesignbench.scoring.score_question", side_effect=AssertionError)):
            self.assertEqual(case.get(case.url), measured)
        self.assertEqual(len(case.log), 4)
        case.launch.assert_called_once()
