"""Isolated tests. Never open the user's running workspace."""
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from backend.persistence import WorkspaceStore
from scripts import restore


def workspace(name):
    return {
        "projects": [{"id": "p", "name": name, "description": "", "trialIds": []}],
        "trials": [], "decisions": [], "reviews": [],
    }


class BackupRestoration(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.target = self.root / "local state"
        self.db_path = self.target / "studio.sqlite3"
        self.store = WorkspaceStore(self.db_path, lambda: workspace("Prior"))
        self.backup = self.root / "studio-backup.json"
        self.backup.write_text(json.dumps(workspace("New"), ensure_ascii=False), encoding="utf-8-sig")

    def invoke(self, *options, backup=None):
        self.output = StringIO()
        with redirect_stdout(self.output), redirect_stderr(self.output):
            return restore.main([str(backup or self.backup), "--data-dir", str(self.target), *options])

    def test_missing_database_not_created(self):
        self.assertEqual(self.invoke(), 1)
        self.assertFalse(self.target.exists())
        self.assertEqual(self.invoke("--apply", "--expect-version", "1"), 1)
        self.assertFalse(self.target.exists())

    def test_preview_and_replacement_guard(self):
        original = self.store.read()
        before = self.db_path.read_bytes()
        self.assertEqual(self.invoke(), 0)
        self.assertIn("--expect-version 1", self.output.getvalue())
        self.assertEqual(self.invoke("--expect-version", "1"), 0)
        with self.assertRaises(SystemExit):
            self.invoke("--apply")
        self.assertEqual(self.invoke("--apply", "--expect-version", "2"), 1)
        self.assertEqual(self.db_path.read_bytes(), before)
        self.assertEqual(self.store.read(), original)
        self.assertEqual(list(self.target.glob("*.json")), [])

    def test_invalid_json_intake_and_broken_links(self):
        original = self.store.read()
        broken = workspace("Bad link")
        broken["projects"][0]["trialIds"] = ["absent"]
        for bad in ["{", '{"comparison":{"prompts":[]}}', json.dumps(broken), json.dumps(workspace(""))]:
            self.backup.write_text(bad, encoding="utf-8")
            self.assertEqual(self.invoke("--apply", "--expect-version", "1"), 1)
            self.assertEqual(self.store.read(), original)
        self.assertEqual(list(self.target.glob("*.json")), [])

    def test_apply_and_roll_back(self):
        original = self.store.read()
        self.assertEqual(self.invoke("--apply", "--expect-version", "1"), 0)
        self.assertEqual(self.store.read(), {"version": 2, "data": workspace("New")})
        [rollback] = self.target.glob("pre-restore-v1-*.json")
        self.assertEqual(json.loads(rollback.read_text(encoding="utf-8")), original["data"])
        self.assertEqual(self.invoke("--apply", "--expect-version", "2", backup=rollback), 0)
        self.assertEqual(self.store.read(), {"version": 3, "data": original["data"]})
        self.assertEqual(len(list(self.target.glob("pre-restore-*.json"))), 2)

    def test_failed_preservation_blocks_writes(self):
        original = self.store.read()
        with patch.object(restore, "preserve", side_effect=OSError("No space left")):
            self.assertEqual(self.invoke("--apply", "--expect-version", "1"), 1)
        self.assertEqual(self.store.read(), original)

    def test_concurrent_save_is_not_overwritten(self):
        self.store.read()
        preserve = restore.preserve

        def race(*args):
            path = preserve(*args)
            self.store.write(1, workspace("Other tab"))
            return path

        with patch.object(restore, "preserve", side_effect=race):
            self.assertEqual(self.invoke("--apply", "--expect-version", "1"), 1)
        self.assertEqual(self.store.read(), {"version": 2, "data": workspace("Other tab")})


if __name__ == "__main__":
    unittest.main()
