"""Reopen synthetic SQLite and pending Harbor records in a fresh interpreter.

Set STUDIO_TDB_BASELINE to the previous package directory (see INSTALL.md)
to write with that version. Ordinary offline discovery tests a clean restart.
"""
from copy import deepcopy
import json
import os
from importlib.metadata import version as package_version
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from backend.paper.execution import PaperExecution

if __package__:
    from . import backend_paper_execution as replay, backend_papers as papers
else:
    import backend_paper_execution as replay
    import backend_papers as papers


def open_paper(root):
    api = papers.PaperAPI()
    api.root, api.sent, api.author_reply = root, [], None
    api.client = api.open_client()
    return api


def write_baseline(root, *, legacy_replay=False):
    import trialdesignbench as tdb

    if previous := os.environ.get("STUDIO_TDB_BASELINE"):
        if not Path(tdb.__file__).resolve().is_relative_to(Path(previous).resolve()):
            raise RuntimeError("The baseline package was not loaded from STUDIO_TDB_BASELINE.")
        if tdb.__version__ != "1.7.2":
            raise RuntimeError("Expected Studio's previous 1.7.2 build.")
        # Only this synthetic writer may use the retired pin. Production never
        # honors STUDIO_TDB_BASELINE as an alternative scoring environment.
        with patch.multiple("backend.scoring_policy", V1_VERSION="1.7.2",
                            V1_REVISION="8eb1ba3e3d988e1eb93ebd2bf9f1b9cf8674f634"):
            return _write_records(root, legacy_replay)
    return _write_records(root, legacy_replay)


def _write_records(root, legacy_replay):
    protocol, _ = papers.seed(root)
    api = open_paper(root)
    try:
        api.digest = protocol
        version = api.create()
        api.trial(version, "answer", papers.IDS, 2)
        graded = api.trial(version, "judge", papers.IDS, 2)
        disputed = graded["reviews"][papers.IDS[0]]
        api.post(f"/{version}/decision", dict(
            itemId=papers.IDS[0], owner=papers.REVIEWER, gradeId=disputed["grade"]["receipt"]["id"],
            criterion="C002", note=papers.NOTE,
        ))
        api.post(f"/{version}/freeze", papers.SEAL)
        frozen = api.view(version)
    finally:
        api.doCleanups()

    # Simulate the container's result. Leave the independent judgment pending.
    run = replay.PaperReplay()
    try:
        run.setUp()
        run.runner = PaperExecution(root, run.launch)
        if legacy_replay:
            # The package-upgrade test also covers the historical Studio order.
            with patch("backend.paper.execution.DIMENSIONS", ("Inputs used", "Calculated value", "Method")):
                run.launch_once()
        else:
            # Cross-build rollback must exercise each writer's actual order.
            run.launch_once()
        replay.write(run.path / "result.json", run.report)
        saved = run.status()
        reply = replay.judge_reply(saved["packet"])
    finally:
        run.doCleanups()
    snapshot = dict(version=version, frozen=frozen, replay=saved, reply=reply)
    (root / "baseline.json").write_text(json.dumps(snapshot), encoding="utf-8")


@papers.NEEDS_TDB
class UpgradeRecovery(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()
        env = os.environ.copy()
        paths = [str(Path(__file__).resolve().parent)]
        if previous := env.get("STUDIO_TDB_BASELINE"):
            self.assertEqual(package_version("trialdesignbench"), "1.7.3")
            env["STUDIO_TDB_BASELINE"] = str(Path(previous).resolve())
            paths.insert(0, env["STUDIO_TDB_BASELINE"])
        if env.get("PYTHONPATH"):
            paths.append(env["PYTHONPATH"])
        env["PYTHONPATH"] = os.pathsep.join(paths)
        subprocess.run(
            [sys.executable, "-B", "-c",
             "import sys, pathlib, backend_upgrade_recovery as test\n"
             "test.write_baseline(pathlib.Path(sys.argv[1]), legacy_replay=True)", str(self.root)],
            cwd=Path(__file__).resolve().parents[1], env=env, check=True, timeout=60,
        )
        self.saved = json.loads((self.root / "baseline.json").read_text(encoding="utf-8"))

    def test_frozen_receipts_and_selective_retest(self):
        api = open_paper(self.root)
        self.addCleanup(api.doCleanups)
        version, frozen = self.saved["version"], self.saved["frozen"]
        self.assertTrue(frozen["frozen"])
        self.assertEqual(frozen["score"]["mean"], .875)
        self.assertEqual(api.view(version), frozen)
        first, second = papers.IDS
        items = deepcopy(frozen["edition"]["items"])
        items[0]["criteria"][1]["importance"] = "High"
        weighted = api.revise(version, items)
        current = api.view(weighted)
        self.assertEqual(current["score"]["mean"], .75)
        self.assertEqual(current["reviews"][first]["grade"], frozen["reviews"][first]["grade"])
        self.assertEqual(api.sent, [])

        items[0]["criteria"][1]["text"] = "Specifies day 30 as eligible."
        rubric = api.revise(weighted, items)
        self.assertEqual(api.view(rubric)["reviews"][first], {"answer": frozen["reviews"][first]["answer"]})
        updated = api.trial(rubric, "judge", papers.IDS)
        self.assertEqual(updated["reviews"][second], frozen["reviews"][second])
        self.assertEqual(updated["score"]["mean"], 1)

        items[1]["prompt"] += " Explain the tie rule."
        rewritten = api.revise(rubric, items)
        self.assertEqual(api.view(rewritten)["reviews"][second], {})
        api.trial(rewritten, "answer", papers.IDS)
        final = api.trial(rewritten, "judge", papers.IDS)
        self.assertEqual(final["reviews"][first], updated["reviews"][first])
        self.assertEqual([r["model"] for r in api.sent], ["fixture-judge", "fixture-solver", "fixture-judge"])
        self.assertEqual(api.view(version), frozen)

    def test_pending_replay_accepts_original_blind_judgment(self):
        launcher = Mock()
        runner = PaperExecution(self.root, launcher)
        original = self.saved["replay"]
        key = original["id"]
        self.assertEqual(runner.status("version", key), original)
        outcome = runner.grade("version", key, self.saved["reply"], confirm=True)
        self.assertEqual(outcome["score"]["mean"], 1)
        self.assertEqual([r["criterionId"] for r in outcome["score"]["criteria"]], ["inputs", "total", "how"])
        self.assertEqual(outcome["replay"], original["replay"])
        launcher.assert_not_called()
