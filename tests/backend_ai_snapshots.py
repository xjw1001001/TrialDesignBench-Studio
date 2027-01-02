"""Validate AI provenance on save and restore, using only temporary local storage."""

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
from backend.scoring_policy import channel
from scripts.dev import synthetic_workspace
from scripts.preview_scoring import synthetic_payload


def workspace():
    return dict(
        projects=[dict(id="p", name="Project", description="", trialIds=["t"])],
        trials=[dict(id="t", name="Trial", title="", phase="", indication="", doi="", sourceUrl="",
                     sourceName="", sections=[dict(id="s", section="1", title="", page="1", text="Day 12")])],
        decisions=[], reviews=[],
    )


def sample():
    def receipt(op):
        return dict(id=op, operation=op, time="2026-12-17", status="completed", model="m", requestedModel="m",
                    host="localhost", requestHash="a"*64, inputTokens=None, outputTokens=20, elapsedMs=47)

    work = workspace()
    meta = dict(projectId="p", trialId="t", instructionHash="1"*64, rubricHash="2"*64)
    items, links, marks, scored = [], [], [], []
    for n in (1, 2):
        key = f"P-{n:03d}"
        criterion = dict(id=key+"/answer/1", criterionId=f"c{n}", question=key,
                         dimension="", importance="High", text="Correct day")
        items.append(dict(id=key, prompt=f"Timing {n}?", answer="Day 12", code="12"))
        links.append(dict(question=key, prompt=items[-1]["prompt"], decisionId="d", decision="Timing",
                          revision=1, questionId=f"q{n}", evidence=[], criteria=[criterion]))
        marks.append(dict(id=criterion["id"], verdict="pass", rationale="Day matches"))
        scored.append(dict(id=key, earned=3, possible=3, score=1))
    work["aiAttempts"] = [dict(meta, id="run", taskId="task", receipt=receipt("answer"), items=items)]
    work["aiGrades"] = [dict(meta, id="grade", attemptId="run", receipt=receipt("judge"), links=links, marks=marks)]
    work["calibrations"] = [dict(
        meta, id="card", taskId="task", mode="ai", gradeId="grade", reviewer="Tester", time="2026-12-17",
        links=deepcopy(links), scores=dict(version="1", mean=1, questions=scored, dimensions={"extraction": 1}),
        answers={i["id"]: i["answer"] for i in items}, verdicts={m["id"]: m["verdict"] for m in marks},
    )]
    return work


def compiled_sample(client):
    """Produce a new all-Add grade and card bound to this app's private build."""
    payload = synthetic_payload(all_add=True)
    compiled = client.post("/api/compile", json=payload)
    compiled.raise_for_status()
    task = compiled.json()
    identity = {k: task[k] for k in ("taskId", "instructionHash", "rubricHash")}
    work = sample()
    attempt, grade, card = (work[name][0] for name in ("aiAttempts", "aiGrades", "calibrations"))
    prompts = payload["intake"]["comparison"]["prompts"]
    links, items = [], []
    for prompt, decision in zip(prompts, synthetic_workspace()["decisions"], strict=True):
        qid = prompt["id"]
        local = decision["questions"][0]
        rows = [c for c in task["criteria"] if c["question"] == qid]
        criteria = [dict(c, criterionId=source["id"]) for c, source in zip(rows, local["criteria"], strict=True)]
        links.append(dict(question=qid, prompt=prompt["question"], questionId=local["id"],
                          decisionId=decision["id"], decision=decision["title"], revision=decision["revision"],
                          evidence=[], criteria=criteria))
        items.append(dict(id=qid, prompt=prompt["question"], answer="Synthetic response", code=""))
    votes = {c["id"]: "pass" for c in task["criteria"]}
    if channel() == "2":
        response = client.post("/api/score-compiled", json=dict(identity, verdicts=votes))
    else:
        rows = [dict(id=c["id"], question=c["question"], dimension=c["dimension"],
                     importance=c["importance"], verdict=votes[c["id"]]) for c in task["criteria"]]
        response = client.post("/api/score", json={"criteria": rows})
    response.raise_for_status()
    attempt.update(identity, items=items)
    grade.update(instructionHash=task["instructionHash"], rubricHash=task["rubricHash"], links=links,
                 marks=[dict(id=k, verdict=v, rationale="Synthetic mark") for k, v in votes.items()])
    card.update(identity, links=deepcopy(links), verdicts=votes, scores=response.json(),
                answers={item["id"]: item["answer"] for item in items})
    return work


class AISnapshotTest(unittest.TestCase):
    def check(self, data):
        payload = dict(version=1, data=data)
        self.assertEqual(Snapshot.model_validate_json(json.dumps(payload)).model_dump(), payload)
        self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def reject(self, data):
        with self.assertRaises(ValidationError):
            Studio.model_validate(data)

    def test_optional_fields_do_not_change_original_shape(self):
        self.check(workspace())
        work = sample()
        self.check(work)
        del work["calibrations"]
        self.check(work)
        del work["aiGrades"]
        self.check(work)

    def test_state_put_preserves_saved_answers_and_grades(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        data = root / "data"
        data.mkdir()
        seed = workspace()
        (data / "trials.json").write_text(json.dumps(seed.pop("trials")), encoding="utf-8")
        (data / "seed.json").write_text(json.dumps(seed), encoding="utf-8")
        with patch.dict(os.environ, {"OPENAI_API_KEY": "", "STUDIO_AI_API_KEY": ""}):
            from backend.app import create_app
            app = create_app(root, root / "state")
        client = TestClient(app, base_url="http://localhost")
        self.addCleanup(client.close)
        saved = client.get("/api/state").json()
        history = compiled_sample(client)
        scores = history["calibrations"][0]["scores"]
        self.assertEqual(scores["version"], channel())
        self.assertEqual(scores["mean"], 1)

        # Save each record before adding any dependent rows. A rejected change
        # must be due to saved history, not broken references in the snapshot.
        for collection, rewrite in (
            ("aiAttempts", lambda row: row["items"][0].update(answer="Day 13")),
            ("aiGrades", lambda row: row["marks"][0].update(verdict="fail")),
            ("calibrations", lambda row: row.update(reviewer="Different reviewer")),
        ):
            new = deepcopy(saved)
            new["data"][collection] = history[collection]
            response = client.put("/api/state", json=new)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json(), dict(new, version=saved["version"] + 1))
            saved = response.json()
            for change in ("rewrite", "empty", "omit"):
                with self.subTest(collection=collection, change=change):
                    modified = deepcopy(saved)
                    if change == "rewrite":
                        rewrite(modified["data"][collection][0])
                    elif change == "empty":
                        modified["data"][collection] = []
                    else:
                        del modified["data"][collection]
                    Snapshot.model_validate(modified)
                    rejected = client.put("/api/state", json=modified)
                    self.assertEqual(rejected.status_code, 422, rejected.text)
                    self.assertIn("append-only", rejected.json()["detail"])
                    self.assertEqual(client.get("/api/state").json(), saved)

    def test_regrade_with_new_rubric_matches_original_public_task(self):
        work = sample()
        work["aiGrades"][0]["rubricHash"] = work["calibrations"][0]["rubricHash"] = "f"*64
        self.check(work)
        work["aiGrades"][0]["instructionHash"] = "f"*64
        self.reject(work)

    def test_completed_typed_receipts_only(self):
        for collection in ["aiAttempts", "aiGrades"]:
            for change in [dict(status="failed"), dict(elapsedMs=-1), dict(outputTokens=True),
                           dict(requestHash="BAD"), dict(apiKey="unexpected"), dict(operation="decision")]:
                work = sample()
                work[collection][0]["receipt"].update(change)
                self.reject(work)
            work = sample()
            work[collection].append(deepcopy(work[collection][0]))
            self.reject(work)
            work = sample()
            work[collection][0]["projectId"] = "unknown"
            self.reject(work)

    def test_grade_bound_to_attempt_and_all_criteria_even_without_card(self):
        for mutate in [
            lambda run, g: run["items"].reverse(),
            lambda run, g: run["items"][0].update(prompt="Different"),
            lambda run, g: run["items"][0].update(id="P-002"),
            lambda run, g: g.update(attemptId="unknown"),
            lambda run, g: g["marks"][0].update(verdict="error"),
            lambda run, g: g["marks"][0].update(rationale=" "),
            lambda run, g: g["marks"].pop(),
            lambda run, g: g["marks"].append(g["marks"][0]),
            lambda run, g: g["links"][0]["criteria"][0].update(question="P-002"),
            lambda run, g: g["links"][0]["criteria"].append(g["links"][0]["criteria"][0]),
        ]:
            work = sample()
            del work["calibrations"]
            mutate(work["aiAttempts"][0], work["aiGrades"][0])
            self.reject(work)

    def test_scorecard_cannot_silently_change_answers_or_votes(self):
        for mutate in [
            lambda c: c.pop("gradeId"),
            lambda c: c.update(gradeId=[]),
            lambda c: c.update(taskId="another"),
            lambda c: c.update(rubricHash="3"*64),
            lambda c: c["links"][0].update(revision=3),
            lambda c: c["answers"].update({"P-001": "Day 13"}),
            lambda c: c["verdicts"].update({"P-001/answer/1": "fail"}),
        ]:
            work = sample()
            mutate(work["calibrations"][0])
            self.reject(work)
        for mode in ["manual", "simulation"]:
            work = sample()
            del work["aiAttempts"], work["aiGrades"]
            card = work["calibrations"][0]
            del card["gradeId"]
            card.update(mode=mode, answers={})
            self.check(work)

    def test_ai_source_metadata_and_evidence_index(self):
        work = workspace()
        source = dict(id="r", time="when", model="m")
        q = dict(id="q", label="", kind="extraction_only", element="", prompt="When?", criteria=[],
                 aiSource=dict(source, evidenceIndex=None))
        evidence = dict(sectionId="s", quote="Day 12", aiSource=source)
        content = dict(title="Timing", scope="", rule="Day 12", exceptions="", category="Other",
                       questions=[q], evidence=[evidence])
        d = dict(content, id="d", projectId="p", trialId="t", author="Author", revision=1, status="draft",
                 history=[], updated="today")
        work["decisions"].append(d)
        self.check(work)
        d.update(status="review", history=[dict(revision=1, submitted="today", author="Author", content=content)])
        for index in [None, True, -1, "0", 1]:
            q["aiSource"]["evidenceIndex"] = index
            self.reject(work)
        q["aiSource"]["evidenceIndex"] = 0
        self.check(work)
        evidence["aiSource"]["extra"] = "unexpected"
        self.reject(work)
