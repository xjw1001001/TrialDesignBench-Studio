"""Guard the regrade input boundary using fictional Harbor records only."""
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts.plan_regrade import _roster, regrade


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def synthetic(root):
    job, tasks = root / "old", root / "rebuilt"
    original = root / "recorded"
    config = {"tasks": [], "n_samples": 1, "agents": [{"name": "fixture"}]}
    for name, trial in (("network-canary", "probe"), ("visit", "answer")):
        task = original / name
        config["tasks"].append({"path": str(task)})
        for folder in ([task] if trial == "probe" else [task, tasks / name]):
            folder.mkdir(parents=True)
            (folder / "task.toml").write_text(f'[task]\nname = "trialdesignbench/{name}"\n', encoding="utf-8")
            (folder / "instruction.md").write_text("Synthetic prompt", encoding="utf-8")
        write(job / trial / "result.json", {"trial_name": trial, "task_name": "trialdesignbench/" + name})
    write(job / "config.json", config)
    write(job / "probe/verifier/canary.json", {
        "probe": {"setup": {"blocked": {"blocked.invalid": 7}, "allowed": {"allowed.invalid": 0}}}, "reasons": []
    })
    write(job / "answer/verifier/reward.json", {"reward": 1})
    write(job / "answer/verifier/grade.json", {"scoring_version": "1", "score": .875})
    return job, tasks, root / "new"


class RegradeChecks(unittest.TestCase):
    def test_default_environment_cannot_regrade(self):
        with TemporaryDirectory() as tmp, patch.dict("os.environ", STUDIO_SCORING_V2="0"):
            job, tasks, output = synthetic(Path(tmp).resolve())
            with patch("subprocess.run", side_effect=AssertionError), self.assertRaises(ValueError):
                regrade(job, tasks, output)
            self.assertFalse(output.exists())

    def test_bad_rosters_and_failed_probes(self):
        with TemporaryDirectory() as tmp:
            job, _, _ = synthetic(Path(tmp).resolve())
            self.assertEqual(_roster(job)[1], {"visit": 1, "network-canary": 1})
            config = json.loads((job / "config.json").read_bytes())
            bad = deepcopy(config)
            bad["tasks"].append(bad["tasks"][0])
            for cfg in (bad, {**config, "agents": []}, {**config, "n_samples": 2},
                        {**config, "n_samples": True}, {"tasks": config["tasks"][1:]}):
                write(job / "config.json", cfg)
                with self.assertRaises(ValueError):
                    _roster(job)
            write(job / "config.json", config)
            for status in ({}, {"reasons": []}, {"probe": {}, "reasons": ["failed"]},
                           {"probe": {"setup": {"blocked": {"fixture": 0}}}, "reasons": []}):
                write(job / "probe/verifier/canary.json", status)
                with self.assertRaises(ValueError):
                    _roster(job)
