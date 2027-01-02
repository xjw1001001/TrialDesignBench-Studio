"""Prove that the regrade CLI plans against pinned TDB and launches only a private copy."""
import contextlib
import io
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from trialdesignbench.run import regrade_command

from backend_regrade import synthetic, write
from scripts.plan_regrade import main, regrade


def _snapshot(root):
    return {p.relative_to(root): (p.read_bytes(), p.stat().st_mtime_ns) for p in root.rglob("*") if p.is_file()}


def run():
    case = TestCase()
    with TemporaryDirectory() as tmp, patch("subprocess.run", side_effect=AssertionError) as launch:
        root = Path(tmp).resolve()
        old, tasks, output = synthetic(root)
        harbor = root / "harbor"
        harbor.touch()
        probe = "network-canary"
        recorded = root / "recorded" / probe
        original = _snapshot(old)
        with patch("trialdesignbench.run.regrade_command", wraps=regrade_command) as command:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                main([str(old), "--tasks", str(tasks), "--output", str(output)])
            first = json.loads(out.getvalue())
            assert first["dryRun"] and not output.exists()
            command.assert_called_once_with(old, tasks, jobs_dir=output, job_name="regraded")

        args = dict(execute=True, confirm=first["planHash"], harbor=harbor)
        for target in (old, tasks, old / "nested", tasks / "nested", recorded / "nested",
                       recorded.parent / "new", root / "old.tasks"):
            with case.assertRaises(ValueError):
                regrade(old, tasks, target)
        with case.assertRaises(ValueError):
            regrade(old, tasks, output, execute=True, confirm="unreviewed", harbor=harbor)
        instruction = tasks / "visit/instruction.md"
        instruction.write_text("Another task", encoding="utf-8")
        with case.assertRaises(ValueError):
            regrade(old, tasks, output)
        instruction.write_text("Synthetic prompt", encoding="utf-8")

        moved = root / "old.tasks" / probe
        saved = root / "lost"
        recorded.rename(saved)
        with case.assertRaises((ValueError, RuntimeError)):
            regrade(old, tasks, output)
        moved.parent.mkdir()
        saved.rename(moved)
        assert regrade(old, tasks, output)["dryRun"]
        shutil.copytree(moved, tasks / probe)
        with case.assertRaises(ValueError):
            regrade(old, tasks, output, **args)  # bundle changed after review
        assert not output.exists()
        current = regrade(old, tasks, output)
        args["confirm"] = current["planHash"]
        launch.assert_not_called()

        def fake(argv, *, cwd, check):
            assert check and argv[0] == str(harbor) and argv.count("-p") == 1
            assert str(old) not in argv and str(tasks) not in argv
            copy = cwd / "source"
            assert argv[3] == str(copy) and _snapshot(copy) == original
            assert argv[-3:] == [str(cwd), "--job-name", "regraded"]
            shutil.copytree(copy, cwd / "regraded")
            write(copy / "answer/verifier/reward.json", {"reward": 0})
            if cwd != output:
                write(cwd / "regraded/probe/verifier/canary.json", {"reasons": ["failed"]})

        launch.side_effect = fake
        result = regrade(old, tasks, output, **args)
        assert not result["dryRun"] and not result["reportValidated"]
        with case.assertRaises(ValueError):
            regrade(old, tasks, output, **args)
        launch.assert_called_once()
        assert launch.call_args.args[0][1:] == current["command"][1:]
        other = root / "failed"
        args["confirm"] = regrade(old, tasks, other)["planHash"]
        with case.assertRaisesRegex(ValueError, "canary failed"):
            regrade(old, tasks, other, **args)
        assert _snapshot(old) == original
        return dict(dryRunByDefault=True, pinnedCommand=True, separateJob=True, originalUnchanged=True,
                    changedInputsRefused=True, movedCanary=True, canaryDeduplicated=True,
                    failedOutputCanaryRejected=True, simulatedLaunch=True)
