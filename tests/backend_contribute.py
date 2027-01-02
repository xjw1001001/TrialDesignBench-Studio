"""All contributions here target a fake HTTP transport with fictional data."""
import base64
from copy import deepcopy
from hashlib import sha256
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
import httpx
from pydantic import ValidationError

from backend.app import create_app
from backend.contribute import Upload, API, _json, _original, _render, render, publish
from backend.models import Studio
from backend.persistence import WorkspaceStore
from backend.scoring_policy import channel

DIGEST = "d23f3e03e3aee2660275a70cc5a6f7462d0ecd683dcd339d8eb71684a482bda9"
MIXED_DIGEST = "f33d24d7e930acf3400ffc27c8acadaf1ff0f99ca01f76fe76e1a6a693f84739"
HEAD, COMMIT = "a" * 40, "b" * 40
REQUEST = Upload(projectId="p", trialId="t", decisionId="d", revision=1, username="fictional",
                 hash=DIGEST, baselineHash="", confirmUpload=True)
FOLDER = "submissions/10_0000_example__fictional"


def fixture(*, mixed=False):
    now = "2026-01-01T00:00:00Z"
    page = "The visit is due on day 4."
    digest = sha256(_json([page])).hexdigest()
    section = "protocol:" + digest + ":p1"
    doc = {"hash": digest, "name": "Fictional protocol", "url": "",
           "sections": [{"id": section, "title": "Visit", "page": "1", "section": "1", "text": page}]}
    question = {"id": "q", "label": "", "element": "Interim analyses", "kind": "extraction_only",
                "prompt": "What day is the visit due?", "referenceAnswer": "Do not share",
                "criteria": [{"id": "c", "scoring": "Add", "importance": "High", "text": "Day 4", "dimension": ""}]}
    if mixed:
        question["criteria"].insert(0, dict(id="penalty", dimension="", text="Invents an extra visit.",
                                             importance="Low", scoring="Deduct"))
    decision = {"projectId": "p", "trialId": "t", "id": "d", "status": "approved", "guidedId": "s",
                "title": "Window", "scope": "All visits", "rule": "Private note", "revision": 1,
                "exceptions": "", "updated": now,
                "author": "fictional", "category": "Other", "questions": [question],
                "evidence": [{"sectionId": section, "quote": "day 4"}]}
    content = {k: decision[k] for k in ("title", "scope", "rule", "exceptions", "evidence", "questions", "category")}
    decision["history"] = [{"author": "fictional", "revision": 1, "submitted": now, "content": content}]
    session = {"trialId": "t", "id": "s", "step": 4, "decisionId": "d", "revision": 1,
               "base": content, "draft": content, "verified": True,
               "evidenceHash": digest, "paused": False,
               "checkpoints": [{"step": i, "by": "Second" if i == 3 else "fictional"} for i in range(4)]}
    return Studio.model_validate({
        "projects": [{"id": "p", "name": "Pilot", "description": "", "trialIds": ["t"], "guided": [session]}],
        "trials": [{"id": "t", "name": "Synthetic", "doi": "10.0000/example", "workflowProtocol": doc,
                    "title": "Visit", "phase": "", "indication": "", "sourceUrl": "", "sourceName": "Notes",
                    "sections": [{"id": "notes", "title": "Study", "page": "1", "section": "1", "text": "Notes"}]}],
        "decisions": [decision],
        "reviews": [{"id": "r", "target": "question", "time": now, "decisionId": "d", "revision": 1,
                     "action": "approved", "reviewer": "Second", "guidedId": "s", "note": "Private"}],
    }).model_dump()


class Hub:
    def __init__(self):
        self.record = None
        self.posts = []
        self.lose_response = False
        self.forbid = False
        self.mismatch = False

    def client(self):
        return httpx.Client(base_url="https://huggingface.co", transport=httpx.MockTransport(self.handle))

    def handle(self, request):
        path = request.url.path
        if path == API + "/revision/main":
            return httpx.Response(200, json={"sha": HEAD})
        if path == API + "/tree/" + HEAD + "/" + FOLDER:
            if self.forbid:
                return httpx.Response(403, text="Private server details")
            if not self.record:
                return httpx.Response(404, headers={"x-error-code": "EntryNotFound"})
            return httpx.Response(200, json=[{"type": "file", "path": self.record["submissionId"],
                                             "lastCommit": {"id": COMMIT}}])
        if path == API + "/commit/main":
            assert request.method == "POST"
            header, item = [json.loads(line) for line in request.content.splitlines()]
            assert header["key"] == "header" and header["value"]["parentCommit"] == HEAD
            assert item["key"] == "file" and item["value"]["path"].startswith(FOLDER + "/")
            self.posts.append(item)
            self.record = json.loads(base64.b64decode(item["value"]["content"]))
            assert self.record["submissionId"] == item["value"]["path"]
            if self.lose_response:
                raise httpx.ReadTimeout("Private network details")
            return httpx.Response(200, json={"commitOid": COMMIT})
        assert self.record and path.endswith("/" + self.record["submissionId"])
        return httpx.Response(200, json={} if self.mismatch else self.record)


class ContributionTests(unittest.TestCase):
    def test_mixed_contribution_matches_browser_and_rejects_wrong_policy(self):
        data = fixture(mixed=True)
        req = REQUEST.model_copy(update={"hash": MIXED_DIGEST})
        with patch.dict(os.environ, STUDIO_SCORING_V2="0"), self.assertRaises(HTTPException):
            render(data, req)
        # An opt-in alone cannot authorize an unverified installation.
        with patch.dict(os.environ, STUDIO_SCORING_V2="1"), \
                patch("backend.contribute.scoring_policy.resolve", side_effect=ValueError), \
                self.assertRaises(HTTPException):
            render(data, req)
        if channel() == "1":
            return
        comparison, base = render(data, req)
        self.assertEqual(sha256(_json(comparison)).hexdigest(), MIXED_DIGEST)
        prompt, = comparison["prompts"]
        self.assertEqual(_original(prompt), prompt)
        self.assertEqual([c["scoring"] for c in prompt["rubrics"][0]["criteria"]], ["Deduct", "Add"])
        self.assertNotIn("Private", str(comparison))
        self.assertNotIn("Do not share", str(comparison))
        with self.assertRaises(HTTPException):
            render(data, REQUEST)
        hub = Hub()
        with hub.client() as client:
            self.assertEqual(publish(client, comparison, base, MIXED_DIGEST)["hash"], MIXED_DIGEST)
        self.assertEqual(hub.record["comparison"], comparison)
        self.assertEqual(len(hub.posts), 1)

    def test_v2_requires_credit_in_every_dimension_including_inherited_rubrics(self):
        q = fixture(mixed=True)["decisions"][0]["questions"][0]
        q.update(kind="derivation_required", element="Interim analyses")
        q["criteria"][0]["dimension"] = "Method"
        q["criteria"][1]["dimension"] = "Inputs used"
        q["criteria"].append(dict(q["criteria"][1], id="total", dimension="Calculated value"))
        if channel() == "1":
            with self.assertRaises(HTTPException):
                _render(q, "Other", "P-001")
            return
        with self.assertRaisesRegex(ValidationError, "Add criterion"):
            _render(q, "Other", "P-001")
        q["criteria"].append(dict(q["criteria"][1], id="method", dimension="Method"))
        raw = _render(q, "Other", "P-001")
        method = raw["rubrics"].pop(1)
        raw["rubrics"].append(method)
        self.assertEqual(_original(raw), raw)
        method["criteria"].pop()
        with self.assertRaisesRegex(ValidationError, "Add criterion"):
            _original(raw)

    def test_mixed_original_keeps_polarity_only_after_explicit_confirmation(self):
        data = fixture()
        comparison, _ = render(data, REQUEST)
        before = deepcopy(comparison)
        prompt = before["prompts"][0]
        prompt["question"] = "What day is the first visit?"
        prompt["rubrics"][0]["criteria"].insert(0, dict(
            criterion="Invents a visit.", importance="Low", scoring="Deduct"))
        comparison["prompts"][0]["id"] = "P-002"
        comparison["prompts"].insert(0, prompt)
        raw = dict(submissionId=FOLDER + "/2020.json", comparison=before,
                   username="fictional", trial_id="10.0000_example")
        base = dict(id=raw["submissionId"], hash="c" * 64, submittedAt="2020-01-01T00:00:00Z",
                    raw=raw, author="fictional", trialId="10.0000_example", questions=[{}])
        data["projects"][0]["submissions"] = [base]
        req = REQUEST.model_copy(update={"baselineHash": base["hash"], "hash": sha256(_json(comparison)).hexdigest()})
        with self.assertRaises(HTTPException):
            render(data, req)
        req = req.model_copy(update={"keepOriginals": True})
        with patch.dict(os.environ, STUDIO_SCORING_V2="0"), self.assertRaises(ValidationError):
            render(data, req)
        if channel() == "2":
            self.assertEqual(render(data, req), (comparison, base))
            hub = Hub()
            hub.record = raw
            with hub.client() as client:
                self.assertEqual(publish(client, comparison, base, req.hash)["count"], 2)
            self.assertEqual(hub.record["comparison"], comparison)
            self.assertEqual(len(hub.posts), 1)

    def test_rebuild_matches_browser_and_excludes_private_notes(self):
        comparison, base = render(fixture(), REQUEST)
        self.assertEqual(sha256(_json(comparison)).hexdigest(), DIGEST)
        self.assertIsNone(base)
        self.assertNotIn("Private", str(comparison))
        self.assertNotIn("Do not share", str(comparison))

    def test_stale_checkpoint_approval_revision_evidence_and_digest_rejected(self):
        for mutate in (
            lambda d: d.update(practice=True),
            lambda d: d["projects"][0]["guided"][0].update(step=3),
            lambda d: d["projects"][0]["guided"][0].update(verified=False),
            lambda d: d["projects"][0]["guided"][0]["draft"].update(scope="Stale"),
            lambda d: d["projects"][0]["guided"][0]["checkpoints"].pop(),
            lambda d: d["decisions"][0].update(revision=2),
            lambda d: d["decisions"][0]["questions"][0].update(prompt="Changed"),
            lambda d: d["decisions"][0]["evidence"][0].update(sectionId="sap"),
            lambda d: d["decisions"][0]["evidence"][0].update(quote="Absent"),
            lambda d: d["reviews"][0].update(reviewer=" FICTIONAL "),
            lambda d: d["reviews"][0].update(guidedId="old"),
            lambda d: d["reviews"][0].update(action="comment"),
        ):
            data = fixture()
            mutate(data)
            with self.assertRaises(HTTPException):
                render(data, REQUEST)

    def test_keep_valid_originals_only_after_confirmation_and_remote_verification(self):
        data = fixture()
        comparison, _ = render(data, REQUEST)
        before = deepcopy(comparison)
        before["prompts"][0]["question"] = "What day is the first visit?"
        comparison["prompts"][0]["id"] = "P-002"
        comparison["prompts"].insert(0, before["prompts"][0])
        raw = {"submissionId": FOLDER + "/2020.json", "comparison": before,
               "username": "fictional", "trial_id": "10.0000_example"}
        base = {"id": raw["submissionId"], "hash": "c" * 64, "submittedAt": "2020-01-01T00:00:00Z",
                "raw": raw, "author": "fictional", "trialId": "10.0000_example", "questions": [{}]}
        data["projects"][0]["submissions"] = [base]
        req = REQUEST.model_copy(update={"baselineHash": base["hash"], "hash": sha256(_json(comparison)).hexdigest()})
        with self.assertRaises(HTTPException):
            render(data, req)
        req = req.model_copy(update={"keepOriginals": True})
        self.assertEqual(render(data, req), (comparison, base))
        hub = Hub()
        hub.record = dict(raw, submissionId=FOLDER + "/2021.json")
        with hub.client() as client:
            with self.assertRaises(HTTPException):
                publish(client, comparison, base, req.hash)
            self.assertEqual(hub.posts, [])
            hub.record = raw
            receipt = publish(client, comparison, base, req.hash)
            self.assertNotEqual(receipt["submissionId"], raw["submissionId"])
            self.assertEqual(receipt["count"], 2)
        before["prompts"][0]["design_element"] = "Others"
        with self.assertRaises(HTTPException):
            render(data, req)

    def test_unverified_readback_never_returns_success(self):
        comparison, base = render(fixture(), REQUEST)
        hub = Hub()
        hub.mismatch = True
        with hub.client() as client, self.assertRaises(HTTPException):
            publish(client, comparison, base, DIGEST)

    def test_loopback_routes_authorization_and_recovery_after_lost_response(self):
        with tempfile.TemporaryDirectory() as root:
            workspace = WorkspaceStore(Path(root) / "studio.sqlite3", fixture)
            workspace.read()
            app = create_app(storage=Path(root))
            hub = Hub()
            payload = REQUEST.model_dump()
            with TestClient(app, base_url="http://127.0.0.1") as client, patch.dict(
                os.environ, {"STUDIO_HF_AUTHOR": "fictional", "STUDIO_HF_TOKEN": ""}
            ):
                def send(**changes):
                    return client.post("/api/contribute", json={**payload, **changes})

                self.assertEqual(client.get("/api/contribute/config").json(), {"enabled": False, "author": ""})
                self.assertEqual(send().status_code, 403)
                os.environ["STUDIO_HF_TOKEN"] = "dummy-test-value"
                constructor = httpx.Client
                with patch("backend.contribute.httpx.Client", side_effect=lambda **kwargs: constructor(
                    **kwargs, transport=httpx.MockTransport(hub.handle)
                )) as factory:
                    self.assertEqual(client.get("/api/contribute/config").json(), {"enabled": True, "author": "fictional"})
                    self.assertEqual(send(confirmUpload=False).status_code, 403)
                    self.assertEqual(send(username="another").status_code, 403)
                    self.assertEqual(send(comparison={}).status_code, 422)
                    self.assertEqual(send(revision=3).status_code, 409)
                    factory.assert_not_called()
                    hub.forbid = True
                    denied = send()
                    self.assertEqual(denied.status_code, 403)
                    self.assertNotIn("Private", denied.text)
                    self.assertFalse(hub.posts)
                    hub.forbid, hub.lose_response = False, True
                    self.assertEqual(send().status_code, 502)
                    receipt = send().json()
                    self.assertEqual(receipt["commit"], COMMIT)
                    self.assertEqual(receipt["hash"], DIGEST)
                    self.assertEqual(receipt["mode"], "uploaded")
                    self.assertNotIn("prompts", receipt)
                    self.assertEqual(len(hub.posts), 1)
