"""Offline replay boundaries. No TDB installation, subprocess, or model is needed."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from backend.harbor_service import HarborService, write
from backend.harbor_single import SingleService
from backend.paper.execution import PaperExecution, solver_payload


KEY = "a" * 32


class ReplayVersion(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.launch = Mock(side_effect=AssertionError("Unexpected Harbor launch"))
        store = Mock()
        store.read.return_value = {"data": {}}
        self.pair = HarborService(self.root, store, self.launch)
        self.single = SingleService(self.root, store, self.launch)
        self.paper = PaperExecution(self.root, self.launch)
        self.policy = self.enterContext(patch("backend.scoring_policy.resolve"))
        self.policy.return_value = (None, {"scoringVersion": "2"})
        self.enterContext(patch("backend.harbor_scoring._convert", side_effect=AssertionError))

    def save(self, path, state):
        path.parent.mkdir(parents=True, exist_ok=True)
        write(path, state)
        saved = path.read_bytes()
        self.addCleanup(lambda: self.assertEqual(path.read_bytes(), saved))

    def blocked(self, fn, *args, **kwargs):
        with self.assertRaisesRegex(ValueError, "scoring v1"):
            fn(*args, **kwargs)
        self.launch.assert_not_called()

    def test_unverified_runtime_blocks_new_requests_and_launches(self):
        self.policy.side_effect = ValueError("Unverified scoring v1 installation.")
        self.blocked(self.pair.call, "preview", dict(projectId="p", decisionId="d", questionId="q",
                                                      model="solver", judge="judge"))
        self.save(self.pair.root / KEY / "state.json", dict(pair=dict(status="scored")))
        self.save(self.pair.root / KEY / "task.json", {})
        self.blocked(self.single.call, "preview", dict(pairId=KEY))
        self.blocked(self.single.call, "replay", dict(pairId=KEY, answer={}, trace={}, confirm=True))
        self.blocked(solver_payload, {}, "synthetic")
        self.blocked(self.paper.start, "version", {}, "synthetic", "P-001", {}, confirm=True)
        self.assertFalse(self.single.root.exists() or self.paper.root.exists())

    def test_pending_pairs_and_workflows_are_unchanged_even_after_timeout(self):
        for service, field, statuses in [
            (self.pair, "pair", ("prepared", "answered", "replayed")),
            (self.single, "attempt", ("running", "replayed")),
        ]:
            for i, status in enumerate(statuses):
                key = f"{i:032x}"
                state = {field: dict(id=key, status=status), "started": 0}
                if field == "attempt":
                    state["scoreVersion"] = "1"
                self.save(service.root / key / "state.json", state)
                self.blocked(service.call, "status", dict(id=key))
                self.blocked(service.call, "grade", dict(id=key, confirm=True, reply={}))
                if status == "prepared":
                    self.blocked(service.call, "answer", dict(id=key, confirm=True))

    def test_paper_history_stays_readable_without_rebuilding_a_packet(self):
        self.enterContext(patch("backend.paper.execution.judge_packet", side_effect=AssertionError))
        self.enterContext(patch("backend.paper.execution.score_single", side_effect=AssertionError))
        rows = []
        for i, status in enumerate(("replayed", "running")):
            key = f"{i:032x}"
            row = dict(id=key, versionId="version", status=status, created=2 - i)
            rows.append(row)
            self.save(self.paper._dir("version") / (key + ".json"),
                      dict(row=row, started=0, prompt={}, answer={}))
            self.blocked(self.paper.status, "version", key)
            self.blocked(self.paper.grade, "version", key, {}, confirm=True)
        self.assertEqual(self.paper.history("version"), rows)
        self.assertEqual(self.paper.status("version", rows[0]["id"], include_packet=False), rows[0])

    def test_completed_rows_never_require_a_scorer(self):
        self.policy.side_effect = AssertionError("Unexpected scorer resolution")
        row = dict(id=KEY, versionId="version", status="scored", created=1,
                   score=dict(version="1", mean=0.25, requestHash="f" * 64))
        self.save(self.paper._dir("version") / (KEY + ".json"), dict(row=row))
        self.assertEqual(self.paper.status("version", KEY), row)
        self.assertEqual(self.paper.history("version"), [row])
        for service, field in ((self.pair, "pair"), (self.single, "attempt")):
            state = {field: row}
            self.save(service.root / KEY / "state.json", state)
            self.assertEqual(service.call("status", dict(id=KEY)), state)

    def test_rollback_refuses_foreign_and_mixed_workflow_scores(self):
        self.policy.return_value = (None, {"scoringVersion": "1"})
        state = dict(attempt=dict(id=KEY, status="replayed"), scoreVersion="2")
        self.save(self.single.root / KEY / "state.json", state)
        self.blocked(self.single.call, "grade", dict(id=KEY, confirm=True, reply={}))
        pair = dict(status="scored", scores=dict(control=dict(version="1"), skill=dict(version="2")))
        self.save(self.pair.root / KEY / "state.json", dict(pair=pair))
        self.save(self.pair.root / KEY / "task.json", {})
        self.blocked(self.single.call, "preview", dict(pairId=KEY))
