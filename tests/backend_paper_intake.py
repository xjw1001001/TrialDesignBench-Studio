"""Add-only Paper operations must never discard a source penalty."""
from contextlib import closing
from copy import deepcopy
import json
import sqlite3
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.paper.packets import import_items, judge_packet, require_add_only
from backend.paper.store import digest, encode
from scripts import dev

if __package__:
    from . import backend_papers as fixture
else:
    import backend_papers as fixture


PENALTY = dict(id="penalty", text="Invents an extra visit.", scoring="Deduct", dimension="", importance="High")


class PaperIntake(unittest.TestCase):
    def test_selected_rubrics_are_checked_before_import(self):
        data = dev.synthetic_workspace()
        trial = data["trials"][0]
        trial["workflowProtocol"] = {"sections": trial["sections"]}
        question = data["decisions"][1]["questions"][0]
        adds = list(question["criteria"])
        for criteria in ([PENALTY], [PENALTY, *adds], [*adds, PENALTY], [dict(PENALTY, scoring="unknown")]):
            question["criteria"] = criteria
            original = deepcopy(data)
            with self.subTest(criteria=criteria), self.assertRaises(HTTPException) as failure:
                import_items(data, dev.PROJECT, trial, "", fixture.CHOICES)
            self.assertEqual(failure.exception.status_code, 409)
            self.assertIn("Add-only", failure.exception.detail)
            self.assertEqual(data, original)
        items, origins = import_items(data, dev.PROJECT, trial, "", fixture.CHOICES[:1])
        require_add_only(dict(items=items, origins=origins))
        self.assertEqual([c["id"] for c in items[0]["criteria"]], ["C001", "C002"])
        self.assertEqual(origins["L-001"]["criterionIds"], ["window-High", "window-Low"])
        items[0]["criteria"].append(PENALTY)
        with self.assertRaises(HTTPException):
            require_add_only(dict(items=items, origins=origins))
        with self.assertRaises(HTTPException):
            judge_packet(items[0], dict(answer="Synthetic answer", code=""))

    @fixture.NEEDS_TDB
    def test_historical_partial_rubric_is_readable_but_cannot_be_graded_again(self):
        api = fixture.PaperAPI()
        self.addCleanup(api.doCleanups)
        api.setUp()
        version = api.create(selected=fixture.CHOICES[:1])
        key = fixture.IDS[0]
        api.trial(version, "answer", [key])
        row = api.trial(version, "judge", [key])["reviews"][key]
        api.sent.clear()
        store = api.client.app.state.papers.db
        # Recreate the old Add-only projection of a mixed source in the disposable test DB.
        with closing(sqlite3.connect(store.path)) as db, db:
            saved = json.loads(db.execute("SELECT contents FROM paper_editions WHERE id=?", (version,)).fetchone()[0])
            item = saved["items"][0]
            origin = saved["origins"][key]
            origin["original"]["criteria"].insert(0, PENALTY)
            item["criteria"][0]["id"], item["criteria"][1]["id"] = "C002", "C003"
            origin["digest"] = digest(item)
            db.execute("UPDATE paper_editions SET contents=? WHERE id=?", (encode(saved), version))
        preview = api.post(f"/{version}/preview", dict(stage="judge", ids=[key], fresh=True), 409)
        self.assertIn("Deduct", preview["detail"])
        api.post(f"/{version}/freeze", fixture.SEAL, 409)

        entry = dict(itemId=key, revision=digest(item), answer=row["answer"]["receipt"]["id"],
                     grade=row["grade"]["receipt"]["id"])
        store.record(version, dict(type="freeze", owner=fixture.AUTHOR, manifest=[entry]))
        before = store.path.read_bytes()
        with (patch("backend.paper.api.grade_summary", side_effect=AssertionError),
              patch("backend.paper.provenance.grade_summary", side_effect=AssertionError)):
            archive = api.view(version)
            self.assertIsNone(archive["score"])
            self.assertEqual(archive["reviews"][key]["grade"], row["grade"])
            self.assertEqual(archive["edition"]["origins"][key], origin)
            body = dict(fixture.SEAL, sourceHash=archive["scoreHistory"]["sourceHash"])
            api.post(f"/{version}/recompute", body, 409)
            api.revise(version, [dict(item, prompt="Another visit?")], status=409)
            self.assertEqual(api.view(version), archive)
        self.assertFalse(api.sent)
        self.assertEqual(store.path.read_bytes(), before)
