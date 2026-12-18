"""Feedback follows stable IDs across saved tasks, including manual re-evaluation."""

from copy import deepcopy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.models import Snapshot, Studio

if __package__:
    from .backend_ai_snapshots import sample
else:
    from backend_ai_snapshots import sample


def workshop():
    data = sample()
    original = data["calibrations"][0]
    original["time"] = "2026-12-17T09:00:00.000Z"
    later = deepcopy(original)
    del later["gradeId"]
    later.update(id="later", mode="manual", time="2026-12-17T05:00:00-05:00")
    # A rebuild changed both the public question number and the private criterion position.
    question = later["links"][0]
    question.update(revision=2, question="P-003")
    question["criteria"][0].update(question="P-003", id="P-003/answer/2", text="State the day")
    later["scores"]["questions"][0]["id"] = "P-003"
    later["answers"]["P-003"] = later["answers"].pop("P-001")
    later["verdicts"]["P-003/answer/2"] = later["verdicts"].pop("P-001/answer/1")
    data["calibrations"].append(later)
    event = dict(id="first", reportId="card", questionId="q1", criterionId="c1", author="Rater",
                 time="2026-12-17T09:01:00Z", kind="note", cause="question", note="Clarify the units.")
    data["feedback"] = [
        event,
        dict(event, id="edit", kind="revision", cause="rubric", before="Correct day", after="State the day",
             agent="example/model:small", time="2026-12-17T09:03:00Z"),
        dict(event, id="done", kind="resolve", cause="answer", note="Day identified.", retestId="later",
             time="2026-12-17T10:01:00Z"),
        dict(event, id="again", kind="reopen", cause="evidence", note="Check the original source.",
             time="2026-12-17T10:02:00Z"),
    ]
    return data


class FeedbackTest(unittest.TestCase):
    def test_legacy_workspaces_and_feedback_round_trip(self):
        for data in (sample(), dict(sample(), feedback=[]), workshop()):
            snap = dict(version=1, data=data)
            self.assertEqual(Snapshot.model_validate_json(json.dumps(snap)).model_dump(), snap)
            self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def test_reject_bad_events_and_nonstable_identifiers(self):
        for changes in [
            dict(id="edit"), dict(kind="approve"), dict(cause="other", note=" "),
            dict(cause="unknown"), dict(author=""), dict(time="yesterday"),
            dict(time="2026-02-31T02:00:00Z"), dict(agent="https://example.invalid"),
            dict(agent="sk-example"), dict(agent="not a model"), dict(before=None),
            dict(after=3), dict(receipt={}), dict(questionId="P-001"), dict(criterionId="P-001/answer/1"),
            dict(questionId="q2"), dict(criterionId="c2"), dict(reportId="missing"),
            dict(retestId="card"), dict(retestId="missing"),
        ]:
            with self.subTest(changes=changes):
                data = workshop()
                data["feedback"][0].update(changes)
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)
        for key in workshop()["feedback"][0]:
            with self.subTest(missing=key):
                data = workshop()
                del data["feedback"][0][key]
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)

    def test_retest_requires_same_context_and_stable_target(self):
        for change in (
            lambda r: r.update(projectId="p2"),
            lambda r: r.update(trialId="t2"),
            lambda r: r.update(mode="simulation"),
            lambda r: r["links"][0].update(decisionId="another"),
            lambda r: r["links"][0].update(questionId="replaced"),
            lambda r: r["links"][0]["criteria"][0].update(criterionId="replaced"),
            lambda r: r["links"][0]["criteria"][0].update(question="P-002"),
            lambda r: r["links"][0]["criteria"].append(deepcopy(r["links"][0]["criteria"][0])),
            lambda r: r.update(time="2026-12-17T04:00:00-05:00"),
            lambda r: r.update(time="2026-12-17T12:00:00+04:00"),
            lambda r: r.update(time="unknown"),
        ):
            with self.subTest(change=change):
                data = workshop()
                data["trials"].append(dict(data["trials"][0], id="t2"))
                data["projects"][0]["trialIds"].append("t2")
                data["projects"].append(dict(data["projects"][0], id="p2"))
                change(data["calibrations"][1])
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)
                # The reports alone are still valid older workspace data.
                del data["feedback"]
                Studio.model_validate(data)

    def test_cannot_skip_review_or_close_a_revision_on_old_wording(self):
        for mutate in (
            lambda logs, card: logs[1].update(before="Unrelated criterion"),
            lambda logs, card: logs[1].update(after="Correct day"),
            lambda logs, card: logs[2].pop("retestId"),
            lambda logs, card: logs[3].update(kind="note"),
            lambda logs, card: logs[0].update(kind="reopen"),
            lambda logs, card: logs[0].update(retestId="later"),
            lambda logs, card: card.update(time="2026-12-17T09:02:00Z"),
            lambda logs, card: card["links"][0].update(revision=1),
            lambda logs, card: card["links"][0]["criteria"][0].update(text="Correct day"),
        ):
            with self.subTest(change=mutate):
                data = workshop()
                mutate(data["feedback"], data["calibrations"][1])
                with self.assertRaises(ValidationError):
                    Studio.model_validate(data)

    def test_manual_feedback_accepted_but_simulations_excluded(self):
        data = workshop()
        data["feedback"] = [dict(data["feedback"][0], reportId="later")]
        Studio.model_validate(data)
        data["calibrations"][1]["mode"] = "simulation"
        with self.assertRaisesRegex(ValidationError, "non-simulation"):
            Studio.model_validate(data)

    def test_put_appends_events_and_explicit_restore_can_read_older_backup(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(
            os.environ, {"STUDIO_DATA_DIR": folder, "OPENAI_API_KEY": "", "STUDIO_AI_API_KEY": ""}
        ):
            from backend.app import create_app
            from scripts.restore import read_backup

            root = Path(folder)
            (root / "data").mkdir()
            data = workshop()
            events = data.pop("feedback")
            backup = root / "backup.json"
            backup.write_text(json.dumps(data), encoding="utf-8")
            (root / "data" / "trials.json").write_text(json.dumps(data.pop("trials")), encoding="utf-8")
            (root / "data" / "seed.json").write_text(json.dumps(data), encoding="utf-8")
            with TestClient(create_app(root, root / "state"), base_url="http://127.0.0.1") as client:
                saved = client.get("/api/state").json()
                for event in events:
                    saved["data"].setdefault("feedback", []).append(event)
                    result = client.put("/api/state", json=saved)
                    self.assertEqual(result.status_code, 200, result.text)
                    saved = result.json()
                for change in (
                    lambda d: d.pop("feedback"),
                    lambda d: d.update(feedback=[]),
                    lambda d: d["feedback"].reverse(),
                    lambda d: d["feedback"][0].update(note="Overwritten"),
                ):
                    attempt = deepcopy(saved)
                    change(attempt["data"])
                    rejected = client.put("/api/state", json=attempt)
                    self.assertEqual(rejected.status_code, 422, rejected.text)
                    self.assertIn("append-only", rejected.json()["detail"])
                    self.assertEqual(client.get("/api/state").json(), saved)
                self.assertNotIn("feedback", read_backup(backup))
                backup.write_text(json.dumps(saved["data"]), encoding="utf-8")
                self.assertEqual(read_backup(backup), saved["data"])
