"""Read mixed historical scorecards offline and save new cards with the pinned scorer."""
from copy import deepcopy
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.models import Scorecard, Snapshot, Studio
from backend.scoring_policy import V2_REVISION, V2_VERSION

if __package__:
    from .backend_ai_snapshots import sample
else:
    from backend_ai_snapshots import sample


def preview():
    card = sample()["calibrations"][0]
    card.update(id="preview", mode="manual")
    del card["gradeId"]
    card["links"][1]["criteria"][0]["importance"] = "Low"
    card["verdicts"]["P-002/answer/1"] = "unclear"
    scores = card["scores"]
    scores.update(version="2", schemaVersion="2", packageVersion=V2_VERSION, revision=V2_REVISION,
                  weights={"High": 3, "Medium": 2, "Low": 1}, rubricPenalty=0,
                  mean=.5, dimensions={"extraction": .75})
    scores["questions"][0].update(penalty=0, counts={"pass": 1, "fail": 0, "unclear": 0, "error": 0})
    scores["questions"][1].update(score=0, earned=0, possible=1, penalty=0,
                                  counts={"pass": 0, "fail": 0, "unclear": 1, "error": 0})
    return card


class ScorecardVersionsTest(unittest.TestCase):
    def test_mixed_archive_round_trip_without_resolving_current_scorer(self):
        data = sample()
        for version in ("", "unrecorded"):
            old = deepcopy(data["calibrations"][0])
            old.update(id="legacy-" + version, mode="manual")
            del old["gradeId"]
            old["scores"].update(version=version, custom="preserve")
            data["calibrations"].append(old)
        data["calibrations"].append(preview())
        payload = dict(version=1, data=data)
        with patch("backend.scoring_policy.resolve", side_effect=AssertionError("fresh scorer")):
            self.assertEqual(Snapshot.model_validate_json(json.dumps(payload)).model_dump(), payload)
            self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def test_incomplete_or_relabeled_cards_fail_closed(self):
        for key in ("version", "schemaVersion", "packageVersion", "revision", "weights", "rubricPenalty"):
            with self.subTest(missing=key), self.assertRaises(ValidationError):
                card = preview()
                del card["scores"][key]
                Scorecard.model_validate(card)
        for key in ("penalty", "counts"):
            with self.subTest(missing=key), self.assertRaises(ValidationError):
                card = preview()
                del card["scores"]["questions"][1][key]
                Scorecard.model_validate(card)
        for key, value in (
            ("version", "1"), ("version", "3"), ("schemaVersion", "1"), ("revision", "a" * 40),
            ("packageVersion", "1.7.3"), ("other", "unexpected"), ("mean", .75),
            ("dimensions", {"extraction": .5}), ("rubricPenalty", .1),
        ):
            with self.subTest(key=key, value=value), self.assertRaises(ValidationError):
                card = preview()
                card["scores"][key] = value
                Scorecard.model_validate(card)
        card = sample()["calibrations"][0]
        card["scores"]["version"] = "2"
        with self.assertRaises(ValidationError):
            Scorecard.model_validate(card)

    def test_invalid_weights_and_counts(self):
        for value in (True, "3", 0, -1, float("inf"), float("nan"), 1e308):
            with self.subTest(weight=value), self.assertRaises(ValidationError):
                card = preview()
                card["scores"]["weights"]["Medium"] = value
                Scorecard.model_validate(card)
        for target in ("counts", "weights"):
            for bad_key in (False, True):
                with self.subTest(target=target, bad_key=bad_key), self.assertRaises(ValidationError):
                    card = preview()
                    scores = card["scores"]
                    mapping = scores["weights"] if target == "weights" else scores["questions"][0]["counts"]
                    if bad_key:
                        mapping["unknown"] = 1
                    else:
                        mapping.popitem()
                    Scorecard.model_validate(card)
        for value in (True, -1, 1.5, 2):
            with self.subTest(count=value), self.assertRaises(ValidationError):
                card = preview()
                card["scores"]["questions"][0]["counts"]["pass"] = value
                Scorecard.model_validate(card)

    def test_saved_points_are_consistent_with_add_only_mapping(self):
        for key, value in (("id", "P-002"), ("penalty", .5), ("earned", 2), ("possible", 4), ("score", .5)):
            with self.subTest(key=key), self.assertRaises(ValidationError):
                card = preview()
                card["scores"]["questions"][0][key] = value
                Scorecard.model_validate(card)
        for key, value in (("question", "P-002"), ("dimension", "unknown"), ("scoring", "Deduct")):
            with self.subTest(key=key), self.assertRaises(ValidationError):
                card = preview()
                card["links"][0]["criteria"][0][key] = value
                Scorecard.model_validate(card)
        card = preview()
        card["verdicts"]["P-002/answer/1"] = "error"
        with self.assertRaises(ValidationError):
            Scorecard.model_validate(card)
        card["scores"]["questions"][1]["counts"].update(unclear=0, error=1)
        self.assertEqual(Scorecard.model_validate(card).model_dump(), card)

    def test_ids_obey_the_scoring_endpoint_contract(self):
        card = preview()
        criterion = card["links"][0]["criteria"][0]
        card["verdicts"]["bad id"] = card["verdicts"].pop(criterion["id"])
        criterion["id"] = "bad id"
        with self.assertRaises(ValidationError):
            Scorecard.model_validate(card)
        card = preview()
        first = card["links"][0]
        first["question"] = first["criteria"][0]["question"] = card["scores"]["questions"][0]["id"] = "P-000"
        with self.assertRaises(ValidationError):
            Scorecard.model_validate(card)

    def test_new_ai_card_cannot_shadow_the_original_grade(self):
        for previous in (0, 1, 2):
            with self.subTest(previous=previous), tempfile.TemporaryDirectory() as folder:
                history = sample()
                original = history["calibrations"][0]
                history["calibrations"] = [dict(original, id=f"saved-{i}") for i in range(previous)]
                with patch.dict(os.environ, {"STUDIO_DATA_DIR": folder, "STUDIO_PAPERS": "0"}):
                    from backend.app import create_app
                    app = create_app(storage=Path(folder))
                with TestClient(app, base_url="http://localhost") as client:
                    with patch("backend.app.load_seed", return_value=history):
                        state = client.get("/api/state").json()
                    state["data"]["projects"][0]["name"] = "Unrelated edit"
                    saved = client.put("/api/state", json=state)
                    self.assertEqual(saved.status_code, 200, saved.text)
                    proposed = saved.json()
                    rows = [dict(id=c["id"], question=c["question"], dimension=c["dimension"],
                                 importance=c["importance"], verdict=original["verdicts"][c["id"]])
                            for link in original["links"] for c in link["criteria"]]
                    score = client.post("/api/score", json={"criteria": rows})
                    self.assertEqual(score.status_code, 200, score.text)
                    cards = proposed["data"]["calibrations"]
                    cards.insert(0, dict(original, scores=score.json(), id="shadow"))
                    if not previous:
                        cards.append(dict(cards[0], id="second"))
                    result = client.put("/api/state", json=proposed)
                    self.assertEqual(result.status_code, 422)
                    self.assertIn("AI grade", result.json()["detail"])
                    self.assertEqual(client.get("/api/state").json(), saved.json())

    def test_only_active_version_can_append_while_history_survives_rollback(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        storage = Path(tmp.name)
        history = sample()
        history["calibrations"].append(preview())
        with patch.dict(os.environ, {"STUDIO_DATA_DIR": tmp.name, "STUDIO_PAPERS": "0"}):
            from backend.app import create_app
            client = TestClient(create_app(storage=storage), base_url="http://localhost")
        self.addCleanup(client.close)
        with patch("backend.app.load_seed", return_value=history):
            state = client.get("/api/state").json()
        self.assertEqual(state["data"], history)

        # A normal workspace edit after switching environments never calls the scorer.
        state["data"]["projects"][0]["name"] = "Renamed"
        with patch("backend.scoring_policy.resolve", side_effect=AssertionError("fresh scorer")):
            response = client.put("/api/state", json=state)
        self.assertEqual(response.status_code, 200, response.text)
        saved = response.json()

        current = preview()
        current["id"] = "new"
        criteria = [
            dict(id=c["id"], question=c["question"], importance=c["importance"], dimension=c["dimension"],
                 verdict=current["verdicts"][c["id"]])
            for q in current["links"] for c in q["criteria"]
        ]
        result = client.post("/api/score", json={"criteria": criteria})
        self.assertEqual(result.status_code, 200, result.text)
        current["scores"] = result.json()
        active = "2" if os.environ.get("STUDIO_SCORING_V2") == "1" else "1"
        self.assertEqual(current["scores"]["version"], active)
        with patch("backend.score_task.score_task", side_effect=AssertionError("unexpected scoring")):
            for version in ("1" if active == "2" else "2", "unknown", ""):
                denied = client.post("/api/score", json={"criteria": criteria},
                                     headers={"X-Studio-Scoring-Version": version})
                self.assertEqual(denied.status_code, 409, denied.text)
        confirmed = client.post("/api/score", json={"criteria": criteria},
                                headers={"X-Studio-Scoring-Version": active})
        self.assertEqual(confirmed.json(), current["scores"])
        if active == "2":
            self.assertEqual(current["scores"], preview()["scores"])
        else:
            self.assertEqual(set(current["scores"]), {"version", "mean", "questions", "dimensions"})

        for old in history["calibrations"]:
            changed = deepcopy(saved)
            next(c for c in changed["data"]["calibrations"] if c["id"] == old["id"])["reviewer"] = "Changed"
            rejected = client.put("/api/state", json=changed)
            self.assertEqual(rejected.status_code, 422, rejected.text)
            self.assertIn("append-only", rejected.json()["detail"])

        # All these cards have valid archive shapes, but none is a valid new score.
        inactive = history["calibrations"][0 if active == "2" else 1]
        drift = preview()
        drift["scores"]["weights"]["Medium"] = 4
        unknown = deepcopy(history["calibrations"][0])
        unknown["scores"]["version"] = ""
        for wrong in (inactive, drift, unknown):
            changed = deepcopy(saved)
            changed["data"]["calibrations"].append(dict(wrong, id="unexpected"))
            rejected = client.put("/api/state", json=changed)
            self.assertEqual(rejected.status_code, 409, rejected.text)
            self.assertEqual(client.get("/api/state").json(), saved)

        for field in ("mean", "scoring"):
            changed = deepcopy(saved)
            proposed = deepcopy(current)
            if field == "mean":
                proposed["scores"]["mean"] = 0
            else:
                proposed["links"][0]["criteria"][0]["scoring"] = "Deduct"
            changed["data"]["calibrations"].append(proposed)
            rejected = client.put("/api/state", json=changed)
            self.assertEqual(rejected.status_code, 422, rejected.text)
            self.assertEqual(client.get("/api/state").json(), saved)
        saved["data"]["calibrations"].append(current)
        response = client.put("/api/state", json=saved)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(client.get("/api/state").json()["data"]["calibrations"], [*history["calibrations"], current])
