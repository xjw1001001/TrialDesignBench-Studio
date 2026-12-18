"""Atomic snapshot storage for a single local workspace.

The client holds domain-level revision history. The version here only guards
against losing edits made in another tab or process.
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Callable


class StaleWrite(Exception):
    def __init__(self, version: int):
        super().__init__("Another tab saved changes. Reload the workspace before saving again.")
        self.version = version


class WorkspaceStore:
    def __init__(self, path: Path, seed: Callable[[], dict]):
        self.path = path
        self.seed = seed

    def _connect(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        return sqlite3.connect(self.path, timeout=8.0)

    @staticmethod
    def _serialize(data: dict) -> str:
        return json.dumps(data, allow_nan=False, separators=(",", ":"), ensure_ascii=False)

    def read(self) -> dict:
        with closing(self._connect()) as db, db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS workspace ("
                "id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, "
                "payload TEXT NOT NULL)"
            )
            row = db.execute("SELECT version, payload FROM workspace WHERE id=1").fetchone()
            if row is None:
                # Only construct the example on first load. The source files can be
                # updated without replacing the user's saved state on the next boot.
                db.execute(
                    "INSERT OR IGNORE INTO workspace(id,version,payload) VALUES(1,1,?)",
                    (self._serialize(self.seed()),),
                )
                row = db.execute("SELECT version, payload FROM workspace WHERE id=1").fetchone()
        return {"version": row[0], "data": json.loads(row[1])}

    def write(self, version: int, data: dict) -> dict:
        raw = self._serialize(data)
        # Ensure a client that tries a write before the first GET cannot silently
        # initialize the database with its submitted contents.
        with closing(self._connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace'"
            ).fetchone():
                raise StaleWrite(0)
            result = db.execute(
                "UPDATE workspace SET payload=?,version=version+1 WHERE id=1 AND version=?",
                (raw, version),
            )
            if result.rowcount != 1:
                row = db.execute("SELECT version FROM workspace WHERE id=1").fetchone()
                raise StaleWrite(row[0] if row else 0)
        return {"version": version + 1, "data": data}
