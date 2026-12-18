"""Preview or explicitly replace a local Studio workspace from a trusted backup.

Run in the Studio Python environment. Use the version printed by the preview
for --expect-version. Refresh all Studio tabs after applying a restore.
"""
from __future__ import annotations

import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sqlite3
import sys
from urllib.parse import urlsplit

from pydantic import ValidationError

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.app import MAX_STATE_BYTES
from backend.models import Studio
from backend.persistence import StaleWrite, WorkspaceStore


def read_backup(file: Path) -> dict:
    # Pretty-printed backups may be larger than the compact request payload.
    if not file.is_file() or file.stat().st_size > 2 * MAX_STATE_BYTES:
        raise ValueError("Choose a local Studio workspace JSON file under 96 MiB.")
    data = Studio.model_validate_json(file.read_text(encoding="utf-8-sig"))
    if not data.projects or any(not p.name.strip() for p in data.projects):
        raise ValueError("A backup must have at least one project and valid project names.")
    for trial in data.trials:
        if not trial.sections:
            raise ValueError("Every trial must contain a document section.")
        if trial.sourceUrl and urlsplit(trial.sourceUrl).scheme not in {"http", "https"}:
            raise ValueError("Only HTTP or HTTPS reference links are supported.")
    if any(d.status != "draft" and not d.history for d in data.decisions):
        raise ValueError("A submitted decision must have a revision history.")
    payload = data.model_dump()
    encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) + 64 > MAX_STATE_BYTES:
        raise ValueError("This workspace exceeds the Studio save limit.")
    return payload


def current(db_path: Path) -> tuple[int, str]:
    # WorkspaceStore.read would bootstrap a missing database during a dry run.
    if not db_path.is_file():
        raise ValueError("Studio database not found. Open Studio once and verify --data-dir.")
    with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
        row = db.execute("SELECT version, payload FROM workspace WHERE id=1").fetchone()
    if not row:
        raise ValueError("Workspace has not been initialized. Open Studio first.")
    return row


def preserve(db_path: Path, version: int, payload: str) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    dest = db_path.with_name(f"pre-restore-v{version}-{stamp}.json")
    with dest.open("x", encoding="utf-8", newline="\n") as file:
        file.write(payload)
        file.flush()
        os.fsync(file.fileno())
    return dest


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("backup", type=Path, help="Workspace backup or recovery JSON")
    parser.add_argument("--data-dir", required=True, type=Path, help="Directory containing studio.sqlite3")
    parser.add_argument("--apply", action="store_true", help="Replace the entire workspace after saving its prior contents")
    parser.add_argument("--expect-version", type=int, help="Current version from the dry run, required for --apply")
    args = parser.parse_args(argv)
    if args.apply and args.expect_version is None:
        parser.error("Run the preview first. --apply requires --expect-version N.")
    try:
        payload = read_backup(args.backup)
        db_path = args.data_dir.resolve() / "studio.sqlite3"
        version, original = current(db_path)
        print(f"Target: {db_path}  (version {version})")
        print("Incoming workspace:", ", ".join(
            f"{len(payload[k])} {k}" for k in ("projects", "trials", "decisions", "reviews")
        ))
        if not args.apply:
            print(f"Preview only. To replace this entire workspace, add --apply --expect-version {version}")
            return 0
        if version != args.expect_version:
            raise StaleWrite(version)
        rollback = preserve(db_path, version, original)
        print(f"Prior workspace preserved in {rollback}")
        # write() uses BEGIN IMMEDIATE and a version-guarded update to catch
        # another save between the read-only query and completion of the backup.
        result = WorkspaceStore(db_path, lambda: {}).write(version, payload)
        print(f"Restored as version {result['version']}. Reload Studio in every open tab.")
        return 0
    except StaleWrite as exc:
        print(f"Workspace version changed to {exc.version}. Run the preview again.", file=sys.stderr)
    except ValidationError as exc:
        issue = exc.errors(include_input=False, include_url=False)[0]
        field = ".".join(map(str, issue["loc"])) or "workspace"
        print(f"Invalid backup at {field}. {issue['msg']}", file=sys.stderr)
    except (ValueError, OSError, sqlite3.Error) as exc:
        print(f"Restore stopped. {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
