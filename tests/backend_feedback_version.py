"""A saved scorecard may be inspected after rollback, but a new retest needs compatible scores."""
from copy import deepcopy
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

if __package__:
    from .backend_scorecard_v2 import preview, sample
else:
    from backend_scorecard_v2 import preview, sample


def event(source, followup):
    return dict(id="done", reportId=source, questionId="q1", criterionId="c1",
                author="Reviewer", time="2026-12-17T11:00:00Z", kind="resolve",
                cause="answer", note="Reviewed the follow-up answer.", retestId=followup)


def archive():
    data = sample()
    original = data["calibrations"][0]
    original["time"] = "2026-12-17T09:00:00Z"
    old = deepcopy(original)
    del old["gradeId"]
    old.update(mode="manual")

    def add(card, key, hour=10):
        saved = deepcopy(card)
        saved.update(id=key, time=f"2026-12-17T{hour:02d}:00:00Z")
        data["calibrations"].append(saved)
        return saved

    add(old, "later-v1")
    add(old, "possible")["scores"]["questions"][0].update(possible=2, earned=2)
    add(old, "importance")["links"][0]["criteria"][0]["importance"] = "Medium"
    for version in ("", "unknown"):
        for hour in (9, 10):
            add(old, f"legacy-{version}-{hour}", hour)["scores"]["version"] = version

    new = preview()
    add(new, "v2", 9)
    # An unused weight still identifies a distinct policy.
    add(new, "weights")["scores"]["weights"]["Medium"] = 4
    later = add(new, "later-v2")
    # Follow the reviewed criterion by stable IDs, even after a recompile.
    later["links"].reverse()
    later["scores"]["questions"].reverse()
    return data


class FeedbackVersionTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        with patch.dict(os.environ, {"STUDIO_DATA_DIR": folder.name, "STUDIO_PAPERS": "0"}):
            from backend.app import create_app
            self.client = TestClient(create_app(storage=Path(folder.name)), base_url="http://localhost")
        self.addCleanup(self.client.close)
        resolver = patch("backend.scoring_policy.resolve", side_effect=AssertionError("fresh scorer"))
        resolver.start()
        self.addCleanup(resolver.stop)

    def seed(self, data):
        with patch("backend.app.load_seed", return_value=data):
            state = self.client.get("/api/state").json()
        self.assertEqual(state["data"], data)
        return state

    def test_preexisting_cards_cannot_bypass_retest_compatibility(self):
        saved = self.seed(archive())
        for source, followup in (
            ("card", "later-v2"), ("v2", "later-v1"), ("v2", "weights"),
            ("card", "possible"), ("card", "importance"),
            ("legacy--9", "legacy--10"), ("legacy-unknown-9", "legacy-unknown-10"),
        ):
            with self.subTest(source=source, followup=followup):
                change = deepcopy(saved)
                change["data"]["feedback"] = [event(source, followup)]
                result = self.client.put("/api/state", json=change)
                self.assertEqual(result.status_code, 422, result.text)
                self.assertIn("scoring", result.json()["detail"])
                self.assertEqual(self.client.get("/api/state").json(), saved)

    def test_retest_on_either_compatible_policy_without_loading_a_scorer(self):
        saved = self.seed(archive())
        saved["data"]["feedback"] = [
            event("card", "later-v1"), dict(event("v2", "later-v2"), id="second"),
        ]
        result = self.client.put("/api/state", json=saved)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["data"], saved["data"])

    def test_preexisting_links_remain_readable_but_only_new_links_are_checked(self):
        data = archive()
        data["feedback"] = [event("card", "later-v2")]
        saved = self.seed(data)
        reopen = dict(data["feedback"][0], id="reopen", kind="reopen")
        del reopen["retestId"]
        saved["data"]["feedback"].append(reopen)
        saved["data"]["projects"][0]["name"] = "Renamed"
        result = self.client.put("/api/state", json=saved)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["data"], saved["data"])
        saved = result.json()
        change = deepcopy(saved)
        change["data"]["feedback"].append(dict(event("card", "later-v2"), id="new"))
        self.assertEqual(self.client.put("/api/state", json=change).status_code, 422)
        self.assertEqual(self.client.get("/api/state").json(), saved)
