"""Immutable paper editions alongside (never inside) the editable workspace snapshot."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

from fastapi import HTTPException


def encode(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(data):
    return sha256(encode(data).encode()).hexdigest()


def now():
    return datetime.now(timezone.utc).isoformat()


def check(condition, message, code=422):
    if not condition:
        raise HTTPException(code, message)


class Papers:
    def __init__(self, path):
        self.path = path

    def db(self):
        self.path.parent.mkdir(exist_ok=True, parents=True)
        db = sqlite3.connect(self.path, timeout=8)
        db.row_factory = sqlite3.Row
        db.executescript("""
            CREATE TABLE IF NOT EXISTS paper_documents (
                id TEXT PRIMARY KEY, project TEXT, trial TEXT, role TEXT, payload TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS paper_editions (
                id TEXT PRIMARY KEY, paper TEXT NOT NULL, number INTEGER NOT NULL, parent TEXT,
                project TEXT, trial TEXT, created TEXT, owner TEXT, note TEXT, count INTEGER,
                contents TEXT NOT NULL, UNIQUE(paper,number));
            CREATE INDEX IF NOT EXISTS paper_scope ON paper_editions(project,trial);
            CREATE TABLE IF NOT EXISTS paper_events (
                id TEXT PRIMARY KEY, edition TEXT NOT NULL, at TEXT, payload TEXT NOT NULL);
        """)
        return db

    def document(self, project, trial, role, data):
        key = digest([project, trial, role, data])
        with closing(self.db()) as db, db:
            db.execute("INSERT OR IGNORE INTO paper_documents VALUES (?,?,?,?,?)",
                       (key, project, trial, role, encode(data)))
        return key

    def source(self, key, project, trial, role):
        with closing(self.db()) as db:
            row = db.execute("SELECT payload FROM paper_documents WHERE id=? AND project=? AND trial=? AND role=?",
                             (key, project, trial, role)).fetchone()
        check(row, "The selected document is unavailable in this study.", 404)
        return json.loads(row[0])

    def list(self, project, trial):
        with closing(self.db()) as db:
            return [dict(r) for r in db.execute(
                """SELECT id,paper,number,parent,created,owner,note,count FROM paper_editions
                   WHERE project=? AND trial=? ORDER BY created DESC""", (project, trial))]

    def get(self, version):
        with closing(self.db()) as db:
            row = db.execute("SELECT * FROM paper_editions WHERE id=?", (version,)).fetchone()
        check(row, "Unknown paper version.", 404)
        result = dict(row)
        return {**json.loads(result.pop("contents")), **result}

    def append(self, project, trial, owner, note, contents, parent=None):
        version = uuid4().hex
        paper = parent["paper"] if parent else version
        with closing(self.db()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            number = db.execute("SELECT COALESCE(MAX(number),0) FROM paper_editions WHERE paper=?",
                                (paper,)).fetchone()[0] + 1
            check(not parent or number == parent["number"] + 1,
                  "This paper has a newer version. Reopen the latest version before saving.", 409)
            db.execute("INSERT INTO paper_editions VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                       (version, paper, number, parent["id"] if parent else None, project, trial,
                        now(), owner, note, len(contents["items"]), encode(contents)))
        return self.get(version)

    def events(self, version):
        with closing(self.db()) as db:
            return [dict(id=r["id"], at=r["at"], **json.loads(r["payload"])) for r in db.execute(
                "SELECT * FROM paper_events WHERE edition=? ORDER BY at", (version,))]

    def record(self, version, event):
        with closing(self.db()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            locked = db.execute("SELECT 1 FROM paper_events WHERE edition=? AND json_extract(payload,'$.type')='freeze'",
                                (version,)).fetchone()
            check(not locked, "This candidate is frozen. Create a revision to continue.", 409)
            db.execute("INSERT INTO paper_events VALUES (?,?,?,?)",
                       (uuid4().hex, version, now(), encode(event)))
