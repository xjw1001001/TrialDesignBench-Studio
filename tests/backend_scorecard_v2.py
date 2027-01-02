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
from backend.scoring_policy import V2_REVISION, V2_VERSION, channel

if __package__:
    from .backend_ai_snapshots import compiled_sample, sample
else:
    from backend_ai_snapshots import compiled_sample, sample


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


def mixed_card():
    card = preview()
    card.update(id="mixed", verdicts={})
    # The first failed Deduct exceeds all the credit on the first question.
    # It must not erase credit in the next question or in other dimensions.
    groups = [
        [("Inputs used", "High", "Deduct", "fail"), ("Inputs used", "Low", "Add", "pass"),
         ("Method", "Medium", "Add", "pass"), ("Method", "Medium", "Deduct", "unclear"),
         ("Calculated value", "Medium", "Add", "pass"), ("Calculated value", "Low", "Deduct", "error")],
        [("Inputs used", "High", "Add", "pass"), ("Method", "Medium", "Add", "fail"),
         ("Calculated value", "Low", "Add", "pass"), ("Calculated value", "Low", "Deduct", "fail"),
         ("Calculated value", "High", "Deduct", "pass")],
    ]
    for link, rules in zip(card["links"], groups, strict=True):
        qid = link["question"]
        link["criteria"] = []
        for index, (dimension, importance, scoring, vote) in enumerate(rules, 1):
            key = f"{qid}/rule/{index}"
            link["criteria"].append(dict(id=key, question=qid, dimension=dimension, importance=importance,
                                         scoring=scoring, criterionId=f"c{index}", text=f"Private check {key}"))
            card["verdicts"][key] = vote
    scores = card["scores"]
    scores.update(weights={"High": 7.5, "Medium": 2.5, "Low": 1.25}, mean=1 / 3, rubricPenalty=5 / 9,
                  dimensions={"Inputs used": 6 / 7, "Method": .5, "Calculated value": 2 / 3})
    scores["questions"][0].update(score=0, earned=6.25, possible=6.25, penalty=7.5,
                                  counts={"pass": 3, "fail": 1, "unclear": 1, "error": 1})
    scores["questions"][1].update(score=2 / 3, earned=8.75, possible=11.25, penalty=1.25,
                                  counts={"pass": 3, "fail": 2, "unclear": 0, "error": 0})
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
        data["calibrations"].append(mixed_card())
        payload = dict(version=1, data=data)
        with patch("backend.scoring_policy.resolve", side_effect=AssertionError("fresh scorer")):
            self.assertEqual(Snapshot.model_validate_json(json.dumps(payload)).model_dump(), payload)
            self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def test_mixed_card_validates_with_saved_weights_and_native_v2(self):
        card = mixed_card()
        self.assertEqual(Scorecard.model_validate(card).model_dump(), card)
        if channel() == "2":
            from trialdesignbench.scoring import ScoringConfig
            from backend.compile_task import compile_private
            from backend.score_task import score_rubric
            from scripts.preview_scoring import synthetic_payload

            payload = synthetic_payload()
            prompts = payload["intake"]["comparison"]["prompts"]
            for prompt, link in zip(prompts, card["links"], strict=True):
                prompt.update(question_type="derivation_required", rubrics=[])
                for dimension in ("Inputs used", "Method", "Calculated value"):
                    criteria = [dict(criterion=c["text"], scoring=c["scoring"], importance=c["importance"])
                                for c in link["criteria"] if c["dimension"] == dimension]
                    prompt["rubrics"].append(dict(dimension=dimension, artifact="output.json", criteria=criteria))
            task, rubric = compile_private(payload)
            votes = dict(zip((c["id"] for c in task["criteria"]), card["verdicts"].values(), strict=True))
            actual = score_rubric(rubric, votes, config=ScoringConfig(weights=card["scores"]["weights"]))
            self.assertEqual(actual, card["scores"])

    def test_mixed_card_rejects_polarity_or_penalty_drift(self):
        for mutate in (
            lambda c: c["links"][0]["criteria"][0].pop("scoring"),
            lambda c: c["links"][1]["criteria"][0].update(scoring=None),
            lambda c: c["links"][0]["criteria"][0].update(scoring="Add"),
            lambda c: c["links"][0]["criteria"][0].update(scoring="unknown"),
            lambda c: c["scores"]["questions"][0].update(penalty=6.25),
            lambda c: c["scores"]["questions"][1].update(penalty=0),
            lambda c: c["scores"].update(rubricPenalty=.5),
            lambda c: c["scores"]["dimensions"].update({"Inputs used": 1 / 7}),
            lambda c: c["scores"]["weights"].update(Medium=2),
        ):
            card = mixed_card()
            mutate(card)
            with self.subTest(line=mutate.__code__.co_firstlineno), self.assertRaises(ValidationError):
                Scorecard.model_validate(card)
        for dimension in ("Inputs used", None):
            card = mixed_card()
            for criterion in card["links"][0]["criteria"]:
                if dimension is None or criterion["dimension"] == dimension:
                    criterion["scoring"] = "Deduct"
            with self.subTest(dimension=dimension), self.assertRaisesRegex(ValidationError, "Add criterion"):
                Scorecard.model_validate(card)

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
                with patch.dict(os.environ, {"STUDIO_DATA_DIR": folder, "STUDIO_PAPERS": "0"}):
                    from backend.app import create_app
                    app = create_app(storage=Path(folder))
                with TestClient(app, base_url="http://localhost") as client:
                    history = compiled_sample(client)
                    original = history["calibrations"][0]
                    history["calibrations"] = [dict(original, id=f"saved-{i}") for i in range(previous)]
                    with patch("backend.app.load_seed", return_value=history):
                        state = client.get("/api/state").json()
                    state["data"]["projects"][0]["name"] = "Unrelated edit"
                    saved = client.put("/api/state", json=state)
                    self.assertEqual(saved.status_code, 200, saved.text)
                    proposed = saved.json()
                    cards = proposed["data"]["calibrations"]
                    cards.insert(0, dict(original, id="shadow"))
                    if not previous:
                        cards.append(dict(cards[0], id="second"))
                    result = client.put("/api/state", json=proposed)
                    self.assertEqual(result.status_code, 422)
                    self.assertIn("AI grade", result.json()["detail"])
                    self.assertEqual(client.get("/api/state").json(), saved.json())

    def test_new_ai_card_requires_matching_polarity_contract_and_v2_registry(self):
        for missing in ("polarity", "registry"):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                with patch.dict(os.environ, {"STUDIO_DATA_DIR": folder, "STUDIO_PAPERS": "0"}):
                    from backend.app import create_app
                    source = create_app(storage=root / "source")
                    target = create_app(storage=root / "other") if missing == "registry" else source
                with TestClient(source, base_url="http://localhost") as compiler:
                    history = compiled_sample(compiler)
                card = history["calibrations"].pop()
                grade = history["aiGrades"][0]
                if missing == "polarity":
                    # The grade agrees with the card, but uses the opposite
                    # contract. An all-Add rubric must not bridge versions.
                    for record in (grade, card):
                        for link in record["links"]:
                            for c in link["criteria"]:
                                if channel() == "2":
                                    c.pop("scoring")
                                else:
                                    c["scoring"] = "Add"
                with TestClient(target, base_url="http://localhost") as client:
                    with patch("backend.app.load_seed", return_value=history):
                        before = client.get("/api/state").json()
                    proposed = deepcopy(before)
                    proposed["data"]["calibrations"].append(card)
                    Snapshot.model_validate(proposed)
                    response = client.put("/api/state", json=proposed)
                    if channel() == "2" or missing == "polarity":
                        self.assertEqual(response.status_code, 422, response.text)
                        self.assertIn("private rubric" if channel() == "2" else "Add criteria",
                                      response.json()["detail"])
                        self.assertEqual(client.get("/api/state").json(), before)
                    else:
                        self.assertEqual(response.status_code, 200, response.text)
                        self.assertEqual(response.json()["data"], proposed["data"])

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

        # The public Add-only diagnostic can still run without a registry.
        diagnostic = preview()
        criteria = [
            dict(id=c["id"], question=c["question"], importance=c["importance"], dimension=c["dimension"],
                 verdict=diagnostic["verdicts"][c["id"]])
            for q in diagnostic["links"] for c in q["criteria"]
        ]
        result = client.post("/api/score", json={"criteria": criteria})
        self.assertEqual(result.status_code, 200, result.text)
        scores = result.json()
        active = channel()
        self.assertEqual(scores["version"], active)
        with patch("backend.score_task.score_task", side_effect=AssertionError("unexpected scoring")):
            for version in ("1" if active == "2" else "2", "unknown", ""):
                denied = client.post("/api/score", json={"criteria": criteria},
                                     headers={"X-Studio-Scoring-Version": version})
                self.assertEqual(denied.status_code, 409, denied.text)
        confirmed = client.post("/api/score", json={"criteria": criteria},
                                headers={"X-Studio-Scoring-Version": active})
        self.assertEqual(confirmed.json(), scores)
        if active == "2":
            self.assertEqual(scores, preview()["scores"])
        else:
            self.assertEqual(set(scores), {"version", "mean", "questions", "dimensions"})

        current = compiled_sample(client)["calibrations"][0]
        current.update(id="new", mode="manual")
        del current["gradeId"]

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
