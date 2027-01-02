"""Exercise both directions against an unmodified pre-PR3 Studio source tree.

Use a trusted baseline checkout at 0dc6961c and the pinned 1.7.3 environment.
All workspaces are disposable. This script never opens a user-supplied database.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch


def worker(code, root, step):
    sys.path[:0] = [str(code), str(code / "tests")]
    import trialdesignbench as tdb
    from trialdesignbench import scoring
    from backend.paper import api
    import backend_upgrade_recovery as fixture

    assert Path(api.__file__).resolve().is_relative_to(code)
    assert tdb.__version__ == "1.7.3" and scoring.SCORING_VERSION == "1"
    if step == "write":
        fixture.write_baseline(root)
        return
    db = root / "state" / "studio.sqlite3"
    before = sha256(db.read_bytes()).hexdigest()
    saved = json.loads((root / "baseline.json").read_text("utf-8"))
    original = saved["frozen"]
    version = saved["version"]
    client = fixture.open_paper(root)
    try:
        view = client.view(version)
        assert sha256(db.read_bytes()).hexdigest() == before
        for key in ("edition", "events", "history"):
            assert view[key] == original[key]
        for key in original["reviews"]:
            for role in ("answer", "grade"):
                assert view["reviews"][key][role] == original["reviews"][key][role]
        if step == "legacy":
            assert view["score"] is None and view["scoreHistory"]["status"] == "legacy"
            assert all("score" not in row for row in view["reviews"].values())
        if step == "calculate":
            assert view == original and view["score"]["mean"] == .875
            with patch.dict(scoring.DEFAULT_WEIGHTS, {"High": 1}):
                assert client.view(version) == original
                calc = client.post(f"/{version}/recompute", dict(owner="Fictional reviewer", confirm=True,
                                   sourceHash=original["scoreHistory"]["sourceHash"]))
                assert calc["mean"] == .75
                assert client.view(version)["score"]["mean"] == .875
        if step == "old":
            assert view["score"]["mean"] == .875 and "scoreHistory" not in view
            assert view["reviews"] == original["reviews"]
        if step == "return":
            assert view["scoreHistory"]["original"] == original["scoreHistory"]["original"]
            assert [r["mean"] for r in view["scoreHistory"]["recomputations"]] == [.75]
        assert not client.sent
    finally:
        client.doCleanups()

    if step in ("legacy", "old", "return"):
        launcher = Mock()
        runner = fixture.PaperExecution(root, launcher)
        key = saved["replay"]["id"]
        state = runner.status("version", key)
        if step == "return":
            assert state["status"] == "scored"
        else:
            assert state == saved["replay"]
            state = runner.grade("version", key, saved["reply"], confirm=True)
        assert state["replay"] == saved["replay"]["replay"]
        assert state["rubricHash"] == saved["replay"]["rubricHash"]
        score = state["score"]
        assert score["requestHash"] == saved["reply"]["requestHash"]
        expected = ["inputs", "how", "total"] if "scoreHistory" in original else ["inputs", "total", "how"]
        assert [r["criterionId"] for r in score["criteria"]] == expected
        launcher.assert_not_called()
        print(f"{step}: verified saved packet and criterion order {expected}")
    if step != "calculate":
        assert sha256(db.read_bytes()).hexdigest() == before
    print(f"{step}: unchanged original receipts and freeze, read-only database check passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", type=Path, required=True)
    previous = parser.parse_args().baseline.resolve()
    current = Path(__file__).resolve().parents[1]
    if not __debug__ or previous == current or not (previous / "tests/backend_upgrade_recovery.py").is_file():
        parser.error("Use the separate pre-PR3 checkout and run without -O.")
    with TemporaryDirectory(prefix="paper-rollback-") as folder:
        tmp = Path(folder)
        env = {k: v for k, v in os.environ.items() if k.upper() in
               {"SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT", "LANG"}}
        env.update(STUDIO_DATA_DIR=str(tmp / "scratch"), STUDIO_SCORING_V2="0", HOME=folder, USERPROFILE=folder)

        def run(code, root, step):
            subprocess.run([sys.executable, "-I", "-B", "-X", "utf8", str(Path(__file__).resolve()),
                            "_fixture", str(code), str(root), step], check=True, cwd=tmp, env=env, timeout=90)

        old, new = tmp / "legacy", tmp / "candidate"
        old.mkdir()
        new.mkdir()
        run(previous, old, "write")
        run(current, Path(shutil.copytree(old, tmp / "upgrade")), "legacy")
        run(current, new, "write")
        run(current, new, "calculate")
        # Use a copy for the downgrade. A legacy client cannot display stored provenance.
        back = Path(shutil.copytree(new, tmp / "downgrade"))
        run(previous, back, "old")
        run(current, back, "return")
        run(previous, old, "old")
        print("Passed pre-PR3 -> PR3, PR3 -> pre-PR3 -> PR3 and original backup recovery.")


if __name__ == "__main__":
    if sys.argv[1:2] == ["_fixture"]:
        worker(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
    else:
        main()
