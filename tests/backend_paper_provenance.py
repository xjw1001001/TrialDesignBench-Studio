"""Freeze, reopen and explicitly recompute fictional papers without a network."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
import sys
import unittest
from unittest.mock import patch

from backend.paper.store import digest
from backend.scoring_policy import channel

if __package__:
    from . import backend_papers as fixture
else:
    import backend_papers as fixture


@fixture.NEEDS_TDB
class FrozenScores(unittest.TestCase):
    def setUp(self):
        api = self.api = fixture.PaperAPI()
        self.addCleanup(api.doCleanups)
        api.setUp()
        self.version = api.create()
        self.path = "/api/papers/" + self.version
        self.wb = api.client.app.state.papers
        self.db = self.wb.db.path
        api.trial(self.version, "answer", fixture.IDS, 2)
        state = api.trial(self.version, "judge", fixture.IDS, 2)
        self.rows = state["reviews"]
        api.post(f"/{self.version}/decision", dict(itemId=fixture.IDS[0], owner=fixture.REVIEWER,
                 gradeId=self.rows[fixture.IDS[0]]["grade"]["receipt"]["id"], note=fixture.NOTE))
        api.sent.clear()

    def freeze(self):
        self.api.post(f"/{self.version}/freeze", fixture.SEAL)
        return self.api.view(self.version)

    def save(self, history, status=200, **changes):
        req = dict(fixture.SEAL, sourceHash=history["sourceHash"])
        return self.api.post(f"/{self.version}/recompute", {**req, **changes}, status)

    def legacy(self):
        # Recreate the manifest-only format from the version before PR3.
        v = self.wb.db.get(self.version)
        manifest = []
        for q in v["items"]:
            row = self.rows[q["id"]]
            manifest.append(dict(itemId=q["id"], revision=digest(q), answer=row["answer"]["receipt"]["id"],
                                 grade=row["grade"]["receipt"]["id"]))
        self.wb.db.record(self.version, dict(type="freeze", owner=fixture.AUTHOR, manifest=manifest))

    def execute(self, sql, *params):
        with closing(sqlite3.connect(self.db)) as db, db:
            db.execute(sql, params)

    def test_archive_uses_exact_records_without_importing_the_scorer_or_recovering_jobs(self):
        frozen = self.freeze()
        history = frozen["scoreHistory"]
        self.assertEqual(history["status"], "saved")
        self.assertEqual(history["original"]["mean"], .875)
        self.assertEqual(history["original"]["policy"]["scoringVersion"], channel())
        self.assertEqual(history["original"]["policy"]["schemaVersion"], channel())
        self.assertEqual(history["original"]["policy"]["adapter"], "paper.add.v" + channel())
        self.assertEqual(history["original"]["items"][0]["weights"], {"C001": 3, "C002": 1})
        self.assertEqual(history["original"]["items"][0]["earned"], 3)
        self.assertEqual(history["original"]["items"][0]["possible"], 4)
        self.assertEqual(history["original"]["items"][0]["gradeHash"], digest(self.rows[fixture.IDS[0]]["grade"]))
        self.assertEqual(history["manifestHash"], digest(frozen["events"][-1]["manifest"]))
        saved, = self.wb.db.scores(self.version)
        self.assertEqual(saved["rubric"][0]["criteria"], frozen["edition"]["items"][0]["criteria"])
        self.assertEqual(digest(saved), history["sourceHash"])
        # A read after restart must not recover an unrelated paper's in-flight job.
        self.execute("""INSERT INTO paper_job_runs(run_id,version_id,stage,request_hash,status,created,updated)
                        VALUES('other','other','answer','test','running','then','then')""")
        before = sha256(self.db.read_bytes()).hexdigest()
        self.api.client = self.api.open_client()
        with (patch.dict(sys.modules, {"trialdesignbench": None, "trialdesignbench.scoring": None}),
              patch("backend.paper.api.grade_summary", side_effect=AssertionError),
              patch("backend.paper.api.mark_key", side_effect=AssertionError),
              patch("backend.paper.screen.screens", side_effect=AssertionError),
              patch("backend.paper.store.Papers.db", side_effect=AssertionError),
              patch("backend.paper.jobs.PaperJobs._db", side_effect=AssertionError)):
            self.assertEqual(self.api.view(self.version), frozen)
            self.assertEqual(self.api.view(self.version), frozen)
        self.assertEqual(sha256(self.db.read_bytes()).hexdigest(), before)
        self.assertEqual(self.api.sent, [])

    def test_explicit_recomputation_is_private_separate_and_idempotent(self):
        from trialdesignbench import scoring
        frozen = self.freeze()
        history = frozen["scoreHistory"]
        self.save(history, 422, confirm=False)
        self.save(history, 409, sourceHash="0" * 64)
        for field in ("score", "weights", "marks", "manifest", "policy"):
            self.save(history, 422, **{field: {}})
        with patch.dict(scoring.DEFAULT_WEIGHTS, {"High": 1}):
            self.assertEqual(self.api.view(self.version), frozen)
            separate = self.save(history)
            self.assertEqual(self.save(history), separate)
            self.assertEqual(separate["mean"], .75)
            self.assertEqual(separate["policy"]["weights"]["High"], 1)
        self.api.client = self.api.open_client()
        read = self.api.view(self.version)
        self.assertEqual(read["scoreHistory"]["recomputations"], [separate])
        read["scoreHistory"]["recomputations"] = []
        self.assertEqual(read, frozen)
        self.assertEqual(self.api.get("/api/state"), self.api.initial)
        self.assertEqual(self.api.sent, [])
        self.assertEqual(len(self.wb.db.scores(self.version)), 2)

    def test_legacy_never_infers_original_version_or_writes_on_open(self):
        self.legacy()
        before = self.db.read_bytes()
        with (patch("backend.paper.api.grade_summary", side_effect=AssertionError),
              patch("backend.paper.provenance.policy", side_effect=AssertionError),
              patch("backend.paper.provenance.reduced_marks", side_effect=AssertionError)):
            legacy = self.api.view(self.version)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertIsNone(legacy["score"])
        self.assertEqual(legacy["scoreHistory"]["status"], "legacy")
        self.assertNotIn("original", legacy["scoreHistory"])
        for k, row in legacy["reviews"].items():
            self.assertNotIn("score", row)
            for role in ("answer", "grade"):
                self.assertEqual(row[role], self.rows[k][role])
        if channel() == "2":
            self.save(legacy["scoreHistory"], 409)
            self.assertEqual(self.api.view(self.version), legacy)
            self.assertEqual(self.db.read_bytes(), before)
            return
        calculation = self.save(legacy["scoreHistory"])
        later = self.api.view(self.version)
        self.assertIsNone(later["score"])
        self.assertEqual(later["scoreHistory"]["status"], "legacy")
        self.assertEqual(later["scoreHistory"]["recomputations"], [calculation])
        self.assertEqual(later["events"], legacy["events"])
        self.assertEqual(self.api.sent, [])

    def test_failed_freeze_rolls_back_snapshot_and_allows_clean_retry(self):
        self.execute("""CREATE TRIGGER interrupt_freeze BEFORE INSERT ON paper_events
                      WHEN json_extract(NEW.payload,'$.type')='freeze'
                      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END""")
        self.api.post(f"/{self.version}/freeze", fixture.SEAL, 503)
        self.assertFalse(self.api.view(self.version)["frozen"])
        self.assertEqual(self.wb.db.scores(self.version), [])
        self.execute("DROP TRIGGER interrupt_freeze")
        self.assertEqual(self.freeze()["score"]["mean"], .875)

    def test_freeze_survives_a_clock_earlier_than_the_review(self):
        with patch("backend.paper.provenance.now", return_value="2000-01-01T00:00:00+00:00"):
            saved = self.freeze()
        self.assertEqual(saved["events"][0]["type"], "freeze")
        self.assertEqual(saved["score"]["mean"], .875)
        self.assertEqual(self.save(saved["scoreHistory"])["mean"], .875)
        self.assertEqual(self.api.view(self.version)["score"], saved["score"])

    def test_legacy_recomputation_checks_the_judged_answer(self):
        self.legacy()
        self.execute("""UPDATE paper_jobs SET result=json_set(result,'$.answers[0].answer','Different answer')
                        WHERE operation='answer'""")
        legacy = self.api.view(self.version)
        with patch("backend.paper.provenance.grade_summary", side_effect=AssertionError):
            self.save(legacy["scoreHistory"], 409)
        self.assertEqual(self.api.view(self.version), legacy)
        self.assertFalse(self.api.sent)

    def test_unreadable_legacy_answer_or_verdicts_are_rejected(self):
        self.legacy()
        original = self.db.read_bytes()
        for op in ("answer", "judge"):
            with self.subTest(operation=op):
                self.execute("UPDATE paper_jobs SET result='{}' WHERE operation=?", op)
                self.assertEqual(self.api.client.get(self.path).status_code, 409)
                self.db.write_bytes(original)

    def test_orphaned_snapshot_cannot_reopen_the_edition_for_writes(self):
        frozen = self.freeze()
        self.execute("DELETE FROM paper_events WHERE json_extract(payload,'$.type')='freeze'")
        before = self.db.read_bytes()
        with patch("backend.paper.api.grade_summary", side_effect=AssertionError):
            self.assertEqual(self.api.client.get(self.path).status_code, 409)
            self.api.post(f"/{self.version}/preview", dict(stage="answer", ids=fixture.IDS), 409)
            self.api.post(f"/{self.version}/freeze", fixture.SEAL, 409)
            self.save(frozen["scoreHistory"], 409)
        self.assertEqual(self.db.read_bytes(), before)
        self.assertEqual(self.api.sent, [])

    def test_legacy_recomputation_rejects_unknown_check_ids(self):
        self.legacy()
        self.execute("""UPDATE paper_jobs SET result=json_set(result,'$.verdicts[0].id','unknown')
                        WHERE operation='judge'""")
        legacy = self.api.view(self.version)
        with patch("backend.paper.provenance.grade_summary", side_effect=AssertionError):
            self.save(legacy["scoreHistory"], 409)
        self.assertEqual(self.api.view(self.version), legacy)
        self.assertEqual(self.api.sent, [])

    def test_double_freeze_keeps_one_event_and_snapshot(self):
        def submit(_):
            return self.api.client.post(self.path + "/freeze", json=fixture.SEAL).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(submit, range(2))), [200, 409])
        self.assertEqual(len(self.wb.db.scores(self.version)), 1)
        self.assertEqual(sum(e["type"] == "freeze" for e in self.wb.db.events(self.version)), 1)

    def test_archive_read_does_not_straddle_a_concurrent_freeze(self):
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("PRAGMA journal_mode=WAL")
        store = self.wb.db
        read_events = store._events

        def freeze_after_read(db, version):
            events = read_events(db, version)
            with patch.object(store, "_events", read_events):
                self.api.post(f"/{self.version}/freeze", fixture.SEAL)
            return events

        with patch.object(store, "_events", freeze_after_read):
            events, scores = store.archive(self.version)
        self.assertFalse(any(e["type"] == "freeze" for e in events))
        self.assertFalse(scores)
        self.assertEqual(self.api.view(self.version)["score"]["mean"], .875)

    def test_missing_receipt_snapshot_or_modified_evidence_never_falls_back(self):
        frozen = self.freeze()
        baseline = self.db.read_bytes()
        for statement in (
            "DELETE FROM paper_scores",
            "UPDATE paper_scores SET payload=json_set(payload,'$.mean',1)",
            "UPDATE paper_events SET payload=json_set(payload,'$.manifest[0].grade','bad') WHERE json_extract(payload,'$.type')='freeze'",
            "UPDATE paper_editions SET contents=json_set(contents,'$.items[0].criteria[0].text','changed')",
            "UPDATE paper_jobs SET result='{}' WHERE operation='judge'",
            "UPDATE paper_jobs SET receipt=json_set(receipt,'$.id','duplicate') WHERE operation='answer'",
            "DELETE FROM paper_jobs WHERE operation='judge'",
            "UPDATE paper_documents SET payload=json_set(payload,'$.pages[0]','altered')",
        ):
            with self.subTest(sql=statement):
                self.execute(statement)
                with patch("backend.paper.api.grade_summary", side_effect=AssertionError):
                    self.assertEqual(self.api.client.get(self.path).status_code, 409)
                    self.save(frozen["scoreHistory"], 409)
                self.db.write_bytes(baseline)
        self.assertEqual(self.api.view(self.version), frozen)
        self.assertFalse(self.api.sent)

    def test_recomputation_rejects_draft_and_incompatible_scoring_version(self):
        self.save({"sourceHash": "0" * 64}, 409)
        history = self.freeze()["scoreHistory"]
        incompatible = "2" if channel() == "1" else "1"
        with patch("trialdesignbench.schema.SCHEMA_VERSION", incompatible):
            self.save(history, 409)
        with patch("trialdesignbench.scoring.SCORING_VERSION", incompatible):
            self.save(history, 409)
        self.assertEqual(self.api.view(self.version)["scoreHistory"], history)

    def test_revised_solver_does_not_receive_archived_metadata(self):
        frozen = self.freeze()
        items = frozen["edition"]["items"]
        items[0]["prompt"] += " Give one reason."
        child = self.api.revise(self.version, items)
        preview = self.api.post(f"/{child}/preview", dict(stage="answer", ids=fixture.IDS[:1]))
        payload = json.loads(preview["requests"][0]["content"])
        self.assertEqual(set(payload), {"instruction", "questions"})
        for token in ("scoreHistory", "sourceHash", "snapshotHash", "recomputations",
                      frozen["scoreHistory"]["sourceHash"], frozen["scoreHistory"]["rubricHash"]):
            self.assertNotIn(token, json.dumps(preview))
        self.assertEqual(self.api.sent, [])
