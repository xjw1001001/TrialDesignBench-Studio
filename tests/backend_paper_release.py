"""Check a fictional paper release entirely within a disposable local workspace."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi import HTTPException

from backend.contribute import _rebuild, render
from backend.paper.store import Papers, digest
from backend.persistence import WorkspaceStore
from backend.scoring_policy import channel

if __package__:
    from .backend_contribute import MIXED_DIGEST, REQUEST, fixture
else:
    from backend_contribute import MIXED_DIGEST, REQUEST, fixture


class PaperReleaseTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.data = fixture()
        self.workspace = WorkspaceStore(Path(directory.name) / "studio.sqlite3", lambda: self.data)
        self.db = Papers(self.workspace.path)
        self.s = self.data["projects"][0]["guided"][0]
        doc = self.data["trials"][0]["workflowProtocol"]
        source = self.db.document("p", "t", "Protocol",
                                  dict(hash=doc["hash"], pages=[doc["sections"][0]["text"]]))
        q = self.data["decisions"][0]["questions"][0]
        item = dict(id="N1", prompt=q["prompt"], kind=q["kind"], element=q["element"], rule="",
                    evidence=[dict(doc="Protocol", page=1, quote="day 4")], referenceAnswer="",
                    criteria=[dict(text="Day 4", dimension="", importance="High", checks=["private"])])
        self.paper = dict(sources={"Protocol": source}, protocolHash=doc["hash"], items=[item],
                          origins={}, baseline="", sapIds=[])

    def save(self, freeze=True, stale=False):
        v = self.db.append("p", "t", "owner", "test", self.paper)
        self.s.update(questionId="q", mode="propose",
                      paperHandoff=dict(paper=v["paper"], edition=v["id"], itemId="N1"))
        if freeze:
            manifest = [dict(itemId=q["id"], revision="stale" if stale else digest(q))
                        for q in v["items"]]
            self.db.record(v["id"], dict(type="freeze", manifest=manifest))

    def test_only_matching_approvals_reach_local_preflight(self):
        self.save()
        other = deepcopy(self.data["decisions"][0])
        other.update(id="unrelated", guidedId="other")
        other["questions"][0]["prompt"] = "A different question"
        self.data["decisions"].append(other)
        self.data["reviews"].append(dict(self.data["reviews"][0], decisionId="unrelated", id="r2"))
        comparison, _ = render(self.data, REQUEST, self.db)
        self.assertEqual(len(comparison["prompts"]), 1)
        self.assertNotIn("private", str(comparison))
        self.data["decisions"].pop()
        self.data["reviews"].pop()
        req = REQUEST.model_copy(update={"confirmUpload": False})
        self.assertEqual(_rebuild(self.workspace, req.model_dump_json().encode(), preview=True)[1], comparison)

    def test_frozen_mixed_rubric_must_match_the_reviewed_polarities(self):
        self.data = fixture(mixed=True)
        self.s = self.data["projects"][0]["guided"][0]
        q = self.data["decisions"][0]["questions"][0]
        item = self.paper["items"][0]
        item["criteria"] = [dict(c, checks=[]) for c in q["criteria"]]
        self.paper.update(scoreAdapter="paper.mixed.v2", scoreChannel="2")
        self.save()
        req = REQUEST.model_copy(update={"hash": MIXED_DIGEST})
        if channel() == "2":
            comparison, _ = render(self.data, req, self.db)
            self.assertEqual(comparison["prompts"][0]["rubrics"][0]["criteria"][0]["scoring"], "Deduct")
        else:
            with self.assertRaises(HTTPException):
                render(self.data, req, self.db)
        # The preview hash and approval are valid but the stored polarity differs.
        item["criteria"][0]["scoring"] = "Add"
        self.save()
        with self.assertRaises(HTTPException):
            render(self.data, req, self.db)

    def test_pending_wrong_scope_baseline_and_stale_manifest_rejected(self):
        for mutate in (dict(sapIds=["N1"]), dict(baseline="changed"), dict(protocolHash="other"),
                       dict(items=self.paper["items"] + [dict(self.paper["items"][0], id="N2")])):
            before = self.paper
            self.paper = dict(before, **mutate)
            self.save()
            with self.assertRaises(HTTPException):
                render(self.data, REQUEST, self.db)
            self.paper = before
        for opts in (dict(freeze=False), dict(stale=True)):
            self.save(**opts)
            with self.assertRaises(HTTPException):
                render(self.data, REQUEST, self.db)

    def test_imported_row_keeps_its_identity_and_canonical_baseline(self):
        before, _ = render(self.data, REQUEST)
        before["prompts"][0]["question"] = "Original wording?"
        raw = dict(comparison=before)
        baseline = sha256(json.dumps(raw, sort_keys=True).encode()).hexdigest()
        base = dict(hash=baseline, submittedAt="2026-01-01T00:00:00Z", raw=raw,
                    trialId="10.0000_example", questions=[dict(question=dict(id="q"))])
        self.data["projects"][0]["submissions"] = [base]
        decision = self.data["decisions"][0]
        decision.update(intake=dict(hash=baseline, promptId="P-001"), revision=2)
        decision["history"][0]["revision"] = self.data["reviews"][0]["revision"] = 2
        self.paper.update(baseline=baseline,
                          origins={"P-001": dict(decisionId="d", questionId="q", revision=1)})
        self.paper["items"][0]["id"] = "P-001"
        self.save()
        self.s.update(mode="review", revision=2)
        self.s["paperHandoff"]["itemId"] = "P-001"
        request = REQUEST.model_copy(update=dict(revision=2, baselineHash=baseline))
        self.assertEqual(render(self.data, request, self.db)[1], base)
        before["prompts"][0]["question"] = "Tampered baseline?"
        with self.assertRaises(HTTPException):
            render(self.data, request, self.db)

    def test_scoring_prompt_and_identity_changes_rejected_even_with_valid_preview_hash(self):
        original = self.paper["items"][0]
        for mutate in (dict(prompt="Changed?"), dict(element="Different"), dict(criteria=[
                dict(text="Day 4", importance="Low", dimension="", checks=[])])):
            self.paper["items"][0] = dict(original, **mutate)
            self.save()
            with self.assertRaises(HTTPException):
                render(self.data, REQUEST, self.db)
        self.paper["items"][0] = original
        self.save()
        self.s["questionId"] = "other"
        with self.assertRaises(HTTPException):
            render(self.data, REQUEST, self.db)
