"""Plan a separate TDB 1.8.0 regrade of a trusted, completed Harbor job.

    python scripts/plan_regrade.py JOB --tasks REBUILT --output FRESH_ROOT

The default is read-only. Review the inputs and the task code before adding
--execute --confirm PLAN_SHA256 --harbor ABSOLUTE_HARBOR_EXECUTABLE. This may
run containers and incur judge charges. Never use uploaded jobs or executables.
Keep FRESH_ROOT private. Results require independent report validation.
"""
from __future__ import annotations

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tomllib

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.report_validation import _canary, valid_trial_counts
from backend.scoring_policy import resolve
from scripts.harbor_pair.contract import MAX_INPUT, read_json, serialize


def _check(condition, message):
    if not condition:
        raise ValueError(message)


def _directory(path):
    _check(path.is_dir() and not path.is_symlink() and not path.is_junction(), "Expected an unlinked directory.")
    return path.resolve(strict=True)


def _digest(root):
    from trialdesignbench.provenance import digest_tree

    # copytree and digest_tree both follow file links. Reject them before either.
    for path in root.rglob("*"):
        _check(not path.is_symlink() and not path.is_junction() and (path.is_dir() or path.is_file()),
               "Linked or special files are not supported in regrade inputs.")
    return digest_tree(root)


def _roster(job):
    from trialdesignbench.canary import CANARY_TASK_ID
    from trialdesignbench.report import _task_id

    cfg = read_json(job / "config.json", MAX_INPUT)
    tasks = cfg.get("tasks")
    _check(isinstance(tasks, list) and tasks and all(
        isinstance(t, dict) and isinstance(t.get("path"), str) and t["path"] for t in tasks
    ), "Missing task paths in config.json.")
    paths = [Path(t["path"]) for t in tasks]
    names = {p.name for p in paths}
    _check(len({n.casefold() for n in names}) == len(paths) and CANARY_TASK_ID in names and len(names) > 1,
           "Require distinct tasks and exactly one network canary in config.json.")
    trials = []
    for trial in (p for p in job.iterdir() if p.is_dir()):
        row = read_json(trial / "result.json", MAX_INPUT)
        _check(row.get("trial_name") == trial.name and isinstance(row.get("task_name"), str),
               "Missing or mismatched Harbor trial identity.")
        task = _task_id(row["task_name"])
        trials.append(task)
        if task == CANARY_TASK_ID:
            probe = read_json(trial / "verifier" / "canary.json", MAX_INPUT)
            _check(row.get("exception_info") is None and _canary(probe), "Network canary failed.")
    _check(set(trials) == names and valid_trial_counts(cfg, trials),
           "Missing or duplicate trials, including the network canary.")
    return paths, dict(sorted(Counter(trials).items()))


def regrade(job: Path, tasks: Path, output: Path, *, execute=False, confirm=None, harbor=None):
    """Return an approval-bound plan or run the verified command against new copies."""
    _, policy = resolve()
    _check(policy["scoringVersion"] == "2", "Use the pinned TDB 1.8.0 environment.")
    from trialdesignbench.canary import CANARY_TASK_ID
    from trialdesignbench.run import regrade_command, task_dirs

    job, tasks = _directory(job), _directory(tasks)
    _check(output.name not in ("", ".", "..") and not output.exists() and not output.is_symlink(),
           "Choose an unused output root.")
    output = _directory(output.parent) / output.name
    _check(not output.is_relative_to(job) and not output.is_relative_to(tasks)
           and not job.is_relative_to(tasks) and not tasks.is_relative_to(job),
           "Keep job, rebuilt tasks and output separate.")
    hashes = {"source": _digest(job), "tasks": _digest(tasks)}
    paths, expected = _roster(job)
    available = {p.name for p in task_dirs(tasks)}
    _check(available | {CANARY_TASK_ID} == set(expected), "Rebuilt task set differs from the source.")
    sibling = job.with_name(job.name + ".tasks")
    _check(not output.is_relative_to(sibling), "Keep output outside the original task bundle.")
    roots = [tasks]
    for path in paths:
        _check(path.is_absolute() and not path.drive.startswith("\\\\") and ".." not in path.parts,
               "Use absolute local task paths from a TDB job.")
        original = path if path.is_relative_to(job.parent) and path.is_dir() else sibling / path.name
        original = _directory(original)
        _check(original.is_relative_to(job.parent) and not output.is_relative_to(original)
               and (original.parent == job.parent or not output.is_relative_to(original.parent)),
               "Use the original task tree beside the source job.")
        task = tasks / path.name if path.name in available else original
        if path.name == CANARY_TASK_ID:
            hashes["canary"] = _digest(original)
            _check(task == original or _digest(task) == hashes["canary"], "Rebuilt canary differs from the original.")
            if path.name not in available:
                roots.append(original)
        else:
            instruction = original / "instruction.md"
            _check(instruction.is_file() and not instruction.is_symlink()
                   and instruction.read_bytes() == (task / "instruction.md").read_bytes(),
                   "The public task changed. Collect new answers instead of regrading.")
        identity = tomllib.loads((task / "task.toml").read_text("utf-8")).get("task")
        _check(isinstance(identity, dict) and identity.get("name") == "trialdesignbench/" + path.name,
               "Rebuilt task identity mismatch.")

    # Validate upstream discovery before staging any files. A rebuilt task
    # bundle may already include the canary, in which case only one -p is used.
    options = dict(jobs_dir=output, job_name="regraded")
    native = regrade_command(job, tasks, **options)
    _check(native == ["harbor", "job", "regrade", str(job),
                      *(x for p in roots for x in ("-p", str(p))), "-o", str(output), "--job-name", "regraded"],
           "Unexpected upstream regrade command or canary path.")
    source, rebuilt = output / "source", output / "regraded.tasks"
    argv = ["harbor", "job", "regrade", str(source), "-p", str(rebuilt), "-o", str(output), "--job-name", "regraded"]
    plan = dict(source=str(job), rebuilt=str(tasks), destination=str(output / "regraded"),
                policy=policy, hashes=hashes, trials=expected, command=argv)
    token = sha256(serialize(plan)).hexdigest()
    if not execute:
        _check(confirm is None and harbor is None, "Explicit --execute is required for a confirmed run.")
        return dict(plan, dryRun=True, planHash=token)

    _check(confirm == token, "Inputs or destination changed. Review a fresh plan.")
    _check(harbor and harbor.is_absolute() and harbor.is_file() and harbor.name in ("harbor", "harbor.exe"),
           "Provide an absolute path to the trusted Harbor executable.")
    output.mkdir(mode=0o700)  # exclusive reservation, even for concurrent requests
    shutil.copytree(job, source, symlinks=True)
    shutil.copytree(tasks, rebuilt, symlinks=True)
    _check(_digest(source) == hashes["source"] and _digest(rebuilt) == hashes["tasks"], "Source changed during copy.")
    if len(roots) == 2:
        shutil.copytree(roots[1], rebuilt / CANARY_TASK_ID, symlinks=True)
    _check(_digest(rebuilt / CANARY_TASK_ID) == hashes["canary"], "Canary changed during copy.")
    command = regrade_command(source, rebuilt, **options)
    _check(command == argv, "Unexpected staged regrade command.")
    subprocess.run([str(harbor), *command[1:]], cwd=output, check=True)
    _check(_digest(job) == hashes["source"], "Source changed while regrading. Quarantine this run.")
    result = _directory(output / "regraded")
    _digest(result)
    _check(_roster(result)[1] == expected, "Regraded trial roster differs from the source.")
    return dict(plan, dryRun=False, planHash=token, reportValidated=False)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("job", type=Path)
    parser.add_argument("--tasks", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--execute", action="store_true")
    parser.add_argument("--confirm")
    parser.add_argument("--harbor", type=Path)
    try:
        result = regrade(**vars(parser.parse_args(argv)))
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
