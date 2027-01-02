"""Immutable paper editions alongside (never inside) the editable workspace snapshot."""
from __future__ import annotations

from contextlib import closing, contextmanager
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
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


@contextmanager
def reader(path):
    """Opening an archive must never initialize tables or recover unrelated jobs."""
    file = Path(path).resolve()
    check(file.is_file(), "Unknown paper version.", 404)
    with closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True, timeout=8)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        yield db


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
        with reader(self.path) as db:
            row = db.execute("SELECT payload FROM paper_documents WHERE id=? AND project=? AND trial=? AND role=?",
                             (key, project, trial, role)).fetchone()
        check(row, "The selected document is unavailable in this study.", 404)
        data = json.loads(row[0])
        check(digest([project, trial, role, data]) == key, "The pinned source failed verification.", 409)
        return data

    def list(self, project, trial):
        with closing(self.db()) as db:
            return [dict(r) for r in db.execute(
                """SELECT id,paper,number,parent,created,owner,note,count FROM paper_editions
                   WHERE project=? AND trial=? ORDER BY created DESC""", (project, trial))]

    def get(self, version):
        with reader(self.path) as db:
            check(db.execute("SELECT 1 FROM sqlite_master WHERE name='paper_editions'").fetchone(),
                  "Unknown paper version.", 404)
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
        with reader(self.path) as db:
            return self._events(db, version)

    @staticmethod
    def _events(db, version):
        return [dict(id=r["id"], at=r["at"], **json.loads(r["payload"])) for r in db.execute(
            "SELECT * FROM paper_events WHERE edition=? ORDER BY at, rowid", (version,))]

    def archive(self, version):
        # A concurrent freeze must appear as both records or neither.
        with reader(self.path) as db:
            return self._events(db, version), self._scores(db, version)

    @contextmanager
    def writing(self, version, *, frozen=False):
        with closing(self.db()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            locked = db.execute("SELECT 1 FROM paper_events WHERE edition=? AND json_extract(payload,'$.type')='freeze'",
                                (version,)).fetchone()
            if frozen:
                check(locked, "Only frozen editions have a score history.", 409)
            else:
                check(not locked, "This candidate is frozen. Create a revision to continue.", 409)
                if self._has_scores_table(db):
                    check(not db.execute("SELECT 1 FROM paper_scores WHERE edition=?", (version,)).fetchone(),
                          "A score has lost its freeze event. Restore the original archive.", 409)
            yield db

    def record(self, version, event):
        with self.writing(version) as db:
            db.execute("INSERT INTO paper_events VALUES (?,?,?,?)",
                       (uuid4().hex, version, now(), encode(event)))

    @staticmethod
    def save_score(db, version, record):
        # Additive and lazy. Older Studio versions can still read the original manifest.
        db.execute("""CREATE TABLE IF NOT EXISTS paper_scores (
            id TEXT PRIMARY KEY, edition TEXT NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL)""")
        db.execute("INSERT INTO paper_scores VALUES (?,?,?,?)",
                   (record["id"], version, encode(record), digest(record)))

    @staticmethod
    def _has_scores_table(db):
        return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='paper_scores'").fetchone()

    def scores(self, version):
        with reader(self.path) as db:
            return self._scores(db, version)

    def _scores(self, db, version):
        if not self._has_scores_table(db):
            return []
        records = []
        for row in db.execute("SELECT * FROM paper_scores WHERE edition=? ORDER BY rowid", (version,)):
            try:
                entry = json.loads(row["payload"])
                valid = (isinstance(entry, dict) and entry.get("id") == row["id"]
                         and entry.get("edition") == version and digest(entry) == row["checksum"])
            except ValueError:
                valid = False
            check(valid, "A saved score failed verification. Restore the original archive.", 409)
            records.append(entry)
        return records
