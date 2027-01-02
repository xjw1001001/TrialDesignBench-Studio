"""Offline scoring compatibility matrix. Invoke with the pinned 1.7.3 Python."""
from __future__ import annotations

import argparse
from importlib import metadata
from itertools import product
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OLD_STUDIO = "0dc6961c5d28133dcd254dad33b16ee18875459b"
PR3 = "124491a6f6703661f5578fcb00485bccddc6d1cb"
PINS = {
    1: ("1.7.3", "9363ac36aadb6b91d6eecedf87c7194797f3c4e2", ROOT / "requirements-dev.txt"),
    2: ("1.8.0", "1e44f0a024c29d842b143dec7ae5442df983d52f", HERE / "requirements-candidate.txt"),
}


def offline(event, args):
    # On Windows the asyncio wakeup pipe is implemented by socket.socketpair().
    if event in {"socket.connect", "socket.bind"} and isinstance(args[1], tuple):
        address, frame = args[1], sys._getframe(1)
        while frame:
            if (frame.f_globals.get("__name__") == "socket"
                    and frame.f_code.co_name in {"socketpair", "_fallback_socketpair"}
                    and address[0] in {"127.0.0.1", "::1"} and address[1] != 8765):
                return
            frame = frame.f_back
    if event in {"socket.connect", "socket.bind", "socket.sendto", "socket.getaddrinfo",
                 "subprocess.Popen", "os.system"}:
        raise AssertionError(f"Unexpected I/O in test worker: {event}")


def verify_install(major):
    import trialdesignbench as tdb
    from trialdesignbench.schema import SCHEMA_VERSION
    from trialdesignbench.scoring import SCORING_VERSION

    version, sha, pin = PINS[major]
    dist = metadata.distribution("trialdesignbench")
    assert Path(tdb.__file__).resolve() == Path(dist.locate_file("trialdesignbench/__init__.py")).resolve()
    assert Path(tdb.__file__).resolve().is_relative_to(Path(sys.prefix).resolve())
    assert tdb.__version__ == dist.version == version
    assert SCHEMA_VERSION == SCORING_VERSION == str(major)
    source = json.loads(dist.read_text("direct_url.json") or "{}")
    assert source["vcs_info"]["vcs"] == "git" and source["vcs_info"]["commit_id"] == sha
    assert source["url"] == "https://github.com/BBSW-org/TrialDesignBench.git"
    assert f"trialdesignbench @ git+{source['url']}@{sha}" in pin.read_text("utf-8").splitlines()
    return dict(package=version, sha=sha, schema=SCHEMA_VERSION, scoring=SCORING_VERSION)


def studio(major):
    from backend.score_task import score_task

    # The public manual adapter currently has no polarity field.
    correct = 0
    for votes in product(("pass", "fail", "unclear", "error"), repeat=3):
        rows = [dict(id=f"c{i}", question="P-001", dimension="", importance=level, verdict=v)
                for i, (level, v) in enumerate(zip(("High", "Medium", "Low"), votes, strict=True))]
        result = score_task({"criteria": rows})
        expected = sum(w for w, v in zip((3, 2, 1), votes, strict=True) if v == "pass") / 6
        assert result["version"] == str(major) and result["mean"] == expected
        if major == 2:
            assert result["rubricPenalty"] == result["questions"][0]["penalty"] == 0
        correct += 1
    assert correct == 64
    return dict(addCases=64, correct=correct)


def worker(action, work, tree):
    assert work == Path.cwd() and work.name.startswith("studio-scoring-")
    sys.addaudithook(offline)
    sys.path[:0] = [str(tree), str(tree / "tests"), str(HERE)]
    major = 2 if action == "v2" else 1
    if major == 2:
        os.environ["STUDIO_SCORING_V2"] = "1"
    install = verify_install(major)
    if action == "previous":
        import backend_upgrade_recovery as previous
        assert Path(previous.__file__).resolve().is_relative_to(tree)
        folder = work / "legacy"
        folder.mkdir()
        previous.write_baseline(folder)
        return {"source": OLD_STUDIO}

    import history
    if action == "pr3":
        assert Path(history.fixture.__file__).resolve().is_relative_to(tree)
        history._check_view(work / "original")
        return history.read_v2(work, pr3=True)
    if action == "rollback":
        return history.rollback(work)
    if action == "manifest":
        return history.legacy(work)

    import arithmetic
    import intake
    import reporting
    grade = work / "old-grade.json"
    result = dict(install=install, arithmetic=arithmetic.run(major), studio=studio(major),
                  intake=intake.run(major))
    if major == 1:
        reporting.write_v1_grade(grade)
        result["history"] = history.seed(work, install["sha"])
    else:
        import report_guard
        from scripts.preview_scoring import preview
        add, mixed = preview(all_add=True), preview()
        assert add["instructionHash"] == mixed["instructionHash"]
        assert add["criterionIds"] == mixed["criterionIds"] and add["rubricHash"] != mixed["rubricHash"]
        assert add["scores"]["questions"][0]["score"] == .75
        assert mixed["scores"]["questions"][0]["score"] == 2 / 3
        result["privatePreview"] = dict(add=.75, mixed=2 / 3, polarityBound=True)
        result["reportGuard"] = report_guard.run()
        from backend_paper_mixed import matrix_probe
        paper = matrix_probe(work / "mixed-paper")
        assert paper["net"] == paper["original"] == 2 / 3 and paper["penalty"] == 1
        assert all(paper[k] for k in ("reopened", "rollbackGuard", "rejudgeOnFlip"))
        result["mixedPaper"] = paper
        from backend_compiled_scores import verify_compiled
        result["compiled"] = verify_compiled(work)
        import harbor_v2
        import regrade_guard
        result["harbor"] = harbor_v2.run()
        result["regrade"] = regrade_guard.run()
        result["history"] = history.candidate(work)
        result["report"] = reporting.run(major, legacy_grade=grade)
    return result


def matrix(args, work):
    v1 = Path(sys.executable).absolute()
    v2 = args.v2_python.absolute()  # Do not resolve a venv's Python symlink.
    assert v2.is_file() and v1.parent != v2.parent, "Use two separate virtual environments"
    assert (ROOT / "node_modules" / "tsx").is_dir(), "Run npm ci in the independent checkout"
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "LANG", "LC_ALL"}}
    env.update(TMP=str(work), TEMP=str(work), TMPDIR=str(work), HOME=str(work), USERPROFILE=str(work),
               STUDIO_DATA_DIR=str(work / "scratch"))

    def run(action, tree=ROOT):
        python = v2 if action == "v2" else v1
        proc = subprocess.run([str(python), "-I", "-B", "-X", "utf8", str(Path(__file__).resolve()),
                               "_worker", action, str(tree)], env=env, cwd=work, stdout=subprocess.PIPE,
                              check=True, timeout=180)
        return json.loads(proc.stdout)

    old = args.legacy_studio
    if old:
        old = old.resolve()
        assert old != ROOT and (old / "tests" / "backend_upgrade_recovery.py").is_file()
        assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=old).decode().strip() == OLD_STUDIO
        assert not subprocess.check_output(["git", "status", "--porcelain"], cwd=old)
    legacy = run("previous", old) if old else run("manifest")
    base = run("v1")
    candidate = run("v2")
    candidate2 = run("v2")
    assert candidate == candidate2, "A fresh candidate process did not reproduce the result"
    restored = run("rollback")
    if args.pr3_studio:
        pr3 = args.pr3_studio.resolve()
        assert pr3 != ROOT
        assert subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=pr3).decode().strip() == PR3
        assert not subprocess.check_output(["git", "status", "--porcelain"], cwd=pr3)
        restored["pr3Reader"] = run("pr3", pr3)
    assert base["history"]["databaseSHA256"] == restored["databaseSHA256"]
    for key in ("instructionHash", "solverHash", "dimensions", "criterionIds", "studioIndexes"):
        assert base["intake"][key] == candidate["intake"][key], key
    assert base["intake"]["rubricHash"] != candidate["intake"]["rubricHash"]

    handoff = candidate["intake"]["mixed"].pop("handoff")
    assert base["intake"]["mixed"].pop("handoff") == handoff
    web = json.loads(subprocess.check_output([shutil.which("node") or "node", "--import", "tsx",
                                              "tests/scoring_v2/studio_reports.ts"],
                                             env=env, cwd=ROOT, input=json.dumps(handoff).encode(), timeout=60))
    blockers = candidate["intake"]["blockers"] + web["blockers"]
    harbor = candidate["harbor"]
    if not all(harbor[k] is True for k in ("pair", "workflow", "paper", "resumed",
                                          "mismatchBlocked", "immutableHistory")):
        blockers.append("new_harbor_judgments_require_v1")
    assert harbor["rawPenalty"] == 1 and harbor["mean"] == 5 / 6
    if not all(candidate["regrade"][key] is True for key in (
        "dryRunByDefault", "pinnedCommand", "separateJob", "originalUnchanged", "changedInputsRefused",
        "movedCanary", "canaryDeduplicated", "failedOutputCanaryRejected", "simulatedLaunch",
    )):
        blockers.append("regrade_or_canary_guard_missing")
    # Only Studio's preflighted entry point is eligible. Keep native CLI
    # observations visible even after the paired protection checks pass.
    guard = candidate["reportGuard"]
    for key, reason in (
        ("mixedWeightsBlocked", "reject_mixed_weights_before_reporting"),
        ("missingVersionBlocked", "quarantine_missing_versions_before_reporting"),
        ("schemaMismatchBlocked", "validate_schema_before_reporting"),
    ):
        if guard.get(key) is not True:
            blockers.append(reason)
    assert guard["harborMean"] == guard["standaloneMean"] == 2 / 3
    assert all(guard[key] is True for key in
               ("mixedWeightsBlocked", "missingVersionBlocked", "schemaMismatchBlocked"))
    assert candidate["arithmetic"]["adapter"]["cases"] == 4096
    assert not web["blockers"], web["blockers"]
    return dict(adapterPassed=True, ready=not blockers, blockers=blockers, v1=base, v2=candidate, legacyWriter=legacy,
                candidateRestartIdentical=True, rollback=restored, studioReports=web)


def main():
    if not __debug__:
        raise SystemExit("These checks require assertions. Remove -O.")
    if sys.argv[1:2] == ["_worker"]:
        print(json.dumps(worker(sys.argv[2], Path.cwd(), Path(sys.argv[3])), allow_nan=False))
        return
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--v2-python", type=Path, required=True, help="Python in the 1.8.0 test environment")
    parser.add_argument("--legacy-studio", type=Path, help="Optional trusted, clean pre-PR3 checkout at 0dc6961c")
    parser.add_argument("--pr3-studio", type=Path, help="Optional unmodified PR3 checkout at 124491a6")
    parser.add_argument("--require-ready", action="store_true", help="Return 2 for a completed matrix with blockers")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="studio-scoring-") as directory:
        result = matrix(args, Path(directory).resolve())
    print(json.dumps(result, indent=2, allow_nan=False))
    if args.require_ready and not result["ready"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
