"""Confirm exact, server-built paper requests and persist their outcomes locally.

One PaperJobs instance per single-process Studio. Review metadata, validated output
and receipts are durable. Credentials, preview tickets and provider requests stay in
memory. On interruption, never resubmit a possibly billed request.
"""
from __future__ import annotations

from contextlib import closing, contextmanager
from copy import deepcopy
from dataclasses import dataclass
import json
from pathlib import Path
import sqlite3
from threading import Lock, Thread
import time
from uuid import uuid4

from fastapi import HTTPException

from ..ai_prompts import validate_result
from ..ai_provider import Provider, ProviderError
from ..ai_service import AIService, ROLE_FOR, _fingerprint, _require, _utc, single_response_hash
from .store import encode, now as event_time, reader

_SCHEMA = """
CREATE TABLE IF NOT EXISTS paper_job_runs (
    run_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, stage TEXT NOT NULL,
    request_hash TEXT NOT NULL, status TEXT NOT NULL, cancel INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS paper_job_history ON paper_job_runs(version_id, stage);
CREATE TABLE IF NOT EXISTS paper_jobs (
    run_id TEXT NOT NULL REFERENCES paper_job_runs(run_id),
    job_key TEXT NOT NULL, operation TEXT NOT NULL, request_hash TEXT NOT NULL,
    status TEXT NOT NULL, receipt TEXT, result TEXT, PRIMARY KEY(run_id, job_key)
);
"""

_UNKNOWN = "The provider may have processed this request. Check usage before sending a new one."
_INVALID = "The response failed the evidence, ID or format checks. Review the request before retrying."
_RESTART = "Studio stopped before this batch finished. Check usage and review any remaining requests."
_MAX_PREVIEW_BYTES = 24 * 1024 * 1024


@dataclass(frozen=True, slots=True, repr=False)
class _Call:
    key: str
    operation: str
    payload: dict
    system: str
    content: str | dict
    schema: dict
    cfg: Provider
    limit: int | None
    digest: str
    pinned: bool = False

    def preview(self, version_id, stage):
        size = len(self.content["image"]) if self.operation == "figure" else len(self.content)
        return dict(key=self.key, versionId=version_id, stage=stage, operation=self.operation,
                    model=self.cfg.model, system=self.system, content=self.content, schema=self.schema,
                    maxTokens=self.limit, requestHash=self.digest,
                    characters=len(self.system) + size + len(json.dumps(self.schema, ensure_ascii=False)))


class PaperJobs:
    def __init__(self, db_path: Path, service: AIService):
        self.path = Path(db_path)
        self.service = service
        self._ready = False
        self._init = Lock()

    @contextmanager
    def _db(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=8)) as db:
            db.row_factory = sqlite3.Row
            with self._init:
                if not self._ready:
                    db.executescript(_SCHEMA)
                    with db:
                        # No workers survive a server restart. Separate jobs never
                        # dispatched from the one that might have reached a provider.
                        for row in db.execute("SELECT run_id FROM paper_job_runs WHERE status='running'").fetchall():
                            self._finish(db, row["run_id"], "unknown", _RESTART)
                    self._ready = True
            with db:
                yield db

    @staticmethod
    def _finish(db, run_id, status, error=""):
        db.execute("UPDATE paper_jobs SET status='cancelled' WHERE run_id=? AND status='queued'", (run_id,))
        db.execute("UPDATE paper_jobs SET status='unknown' WHERE run_id=? AND status='running'", (run_id,))
        db.execute("UPDATE paper_job_runs SET status=?, error=?, updated=? WHERE run_id=? AND status='running'",
                   (status, error, _utc(), run_id))

    def _prepare(self, version_id, stage, requests, metadata):
        _require(1 <= len(requests) <= 100, "Preview between 1 and 100 paper requests.")
        calls = []
        keys = set()
        preview_bytes = 2  # JSON array brackets
        for key, op, payload, *selection in requests:
            _require(isinstance(key, str) and key and key not in keys, "Each request needs one unique key.")
            screen = stage in ("screen_answer", "screen_judge")
            _require(not selection or (len(selection) == 1 and (screen or stage in ("r_feedback", "r_compare"))),
                     "Model selection is reserved for optional checks.")
            keys.add(key)
            try:
                prepared = self.service._prepare({"operation": op, "payload": deepcopy(payload)},
                                                 model_override=selection[0] if selection else None)
            except (TypeError, KeyError, ValueError, IndexError, RecursionError):
                raise HTTPException(422, "Check the source length, question fields and scoring criteria.") from None
            call = _Call(key, *prepared, pinned=screen)
            # Count the actual UTF-8 request list, including escaped text and
            # schemas. Stop before constructing the rest of an oversized batch.
            preview_bytes += len(encode(call.preview(version_id, stage)).encode("utf-8")) + bool(calls)
            _require(preview_bytes <= _MAX_PREVIEW_BYTES,
                     "Preview exceeds 24 MiB. Select fewer questions or use shorter source material.", 413)
            if calls:
                prior = calls[0]
                paired = (stage == "screen_answer" and len(calls) == 1 and op == prior.operation == "answer"
                          and (prior.cfg.kind, prior.cfg.base_url, prior.cfg.key) ==
                              (call.cfg.kind, call.cfg.base_url, call.cfg.key))
                _require(paired or (prior.cfg == call.cfg and ROLE_FOR[prior.operation] == ROLE_FOR[op]),
                         "Preview each model and role separately.")
            calls.append(call)

        # Authorize the exact ordered calls and prior dispositions. A second
        # open tab cannot turn a stale preview into a duplicate attempt.
        previous = {}
        uncertain = {}
        with self._db() as db:
            for row in db.execute("""
                SELECT j.job_key,j.request_hash,j.run_id,j.status FROM paper_jobs j
                JOIN paper_job_runs r USING(run_id)
                WHERE r.version_id=? AND r.stage=? ORDER BY r.rowid,j.rowid
            """, (version_id, stage)):
                previous[row["job_key"], row["request_hash"]] = (row["run_id"], row["status"])
                # A requested repeat has a new key but the same provider input.
                if row["status"] == "unknown":
                    uncertain[row["request_hash"]] = row["run_id"]
                elif row["status"] == "completed":
                    uncertain.pop(row["request_hash"], None)
        binding = []
        warning = ""
        for c in calls:
            prior = previous.get((c.key, c.digest))
            if prior:
                _require(prior[1] not in ("running", "queued", "completed"),
                         "This paper request is already active or complete. Refresh the results.", 409)
            unknown_run = uncertain.get(c.digest)
            if unknown_run or (prior and prior[1] == "unknown"):
                warning = _UNKNOWN
            binding.append([c.key, c.digest, prior, unknown_run])
        return calls, _fingerprint(["paper", version_id, stage, binding, metadata]), warning

    def preview(self, version_id, stage, requests, metadata=None):
        service = self.service
        with service.lock:
            calls, digest, warning = self._prepare(version_id, stage, requests, metadata)
            return dict(ticket=service._ticket(digest), requestHash=digest, stage=stage, versionId=version_id,
                        count=len(calls), warning=warning, status=service.status(),
                        requests=[c.preview(version_id, stage) for c in calls])

    def start(self, version_id, stage, requests, ticket, confirm, metadata=None):
        _require(confirm is True and isinstance(ticket, str), "Preview and confirm all paper requests first.")
        service = self.service
        run_id = str(uuid4())
        with service.lock:
            calls, digest, _ = self._prepare(version_id, stage, requests, metadata)
            try:
                token = service._reserve(ticket, digest, calls[0].cfg, len(calls))
            except ProviderError as exc:
                raise HTTPException(exc.status, str(exc)) from None
            try:
                now = _utc()
                with self._db() as db:
                    db.execute("""INSERT INTO paper_job_runs
                        (run_id, version_id, stage, request_hash, status, created, updated)
                        VALUES(?,?,?,?,'running',?,?)""", (run_id, version_id, stage, digest, now, now))
                    db.executemany("""INSERT INTO paper_jobs(run_id,job_key,operation,request_hash,status)
                        VALUES(?,?,?,?,'queued')""", [(run_id, c.key, c.operation, c.digest) for c in calls])
                    if metadata is not None:
                        # Draft source indices depend on this exact page order.
                        # Commit it with the queue before any call can be sent.
                        event = dict(type="request", runId=run_id, feedback=metadata["feedback"],
                                     pageOrder=metadata["pageOrder"], counts=metadata["counts"])
                        db.execute("INSERT INTO paper_events(id,edition,at,payload) VALUES(?,?,?,?)",
                                   (uuid4().hex, version_id, event_time(), encode(event)))
                Thread(target=self._worker, args=(run_id, calls, token), daemon=True,
                       name="studio-paper-worker").start()
            except Exception:
                service.busy = False
                service.count -= len(calls)
                with self._db() as db:
                    self._finish(db, run_id, "failed", "Unable to start the local worker.")
                raise HTTPException(503, "Unable to start the local worker.") from None
        return self.status(run_id)

    def _dispatch(self, call, token, receipt):
        started = time.monotonic()
        try:
            reply = self.service._complete(call.cfg, token, call.system, call.content, call.schema,
                                           call.limit, receipt)
            if call.pinned and receipt["model"] != call.cfg.model:
                return "failed", "Model ID changed. Use the exact provider model ID for this comparison.", None
            try:
                value = validate_result(call.operation, call.payload, reply)
                if call.operation == "solver":
                    changed = [k for k in value if value[k] != reply[k]]
                    if changed:
                        receipt["fallback"] = changed
                    if call.payload["stage"] == "single":
                        from ..harbor_service import digest
                        receipt["responseHash"] = single_response_hash(value)
                        receipt["payloadHash"] = digest(call.payload)
                result = json.dumps(value, allow_nan=False, ensure_ascii=False)
            except (ValueError, TypeError, KeyError, IndexError, RecursionError):
                return "failed", _INVALID, None
            receipt["status"] = "completed"
            return "completed", "", result
        except ProviderError as exc:
            if exc.status in (400, 401, 403, 404, 413, 422, 429):
                return "failed", "Provider rejected the request. Check connection, quota and context limits.", None
            return "unknown", _UNKNOWN, None
        except Exception:
            # Never persist raw provider errors, model output or credentials.
            return "unknown", _UNKNOWN, None
        finally:
            receipt["elapsedMs"] = round((time.monotonic() - started) * 1000)

    def _worker(self, run_id, calls, token):
        sent = 0
        status, error = "cancelled", ""
        try:
            for call in calls:
                # The conditional write decides a race with cancel. Once committed,
                # this call is in flight and its result must be saved even on cancel.
                receipt = self.service._receipt(call.cfg, call.operation, call.digest)
                with self._db() as db:
                    changed = db.execute("""UPDATE paper_jobs SET status='running', receipt=?
                        WHERE run_id=? AND job_key=? AND status='queued'
                        AND EXISTS(SELECT 1 FROM paper_job_runs WHERE run_id=? AND cancel=0 AND status='running')
                    """, (json.dumps(receipt), run_id, call.key, run_id)).rowcount
                if not changed:
                    break
                sent += 1
                outcome, error, result = self._dispatch(call, token, receipt)
                with self.service.lock:
                    self.service.recent.appendleft(receipt)
                with self._db() as db:
                    db.execute("UPDATE paper_jobs SET status=?,receipt=?,result=? WHERE run_id=? AND job_key=?",
                               (outcome, json.dumps(receipt), result, run_id, call.key))
                    db.execute("UPDATE paper_job_runs SET updated=? WHERE run_id=?", (_utc(), run_id))
                if outcome != "completed":
                    status = outcome
                    break
            else:
                status = "completed"
        except Exception:
            status, error = "unknown", "Local recording was interrupted. Check usage before retrying."
        finally:
            with self.service.lock:
                self.service.count -= len(calls) - sent
                self.service.busy = False
                with self._db() as db:
                    self._finish(db, run_id, status, error)

    @staticmethod
    def _status(db, run):
        _require(run is not None, "Unknown paper run.", 404)
        rows = db.execute("""SELECT job_key,operation,status,receipt,request_hash
            FROM paper_jobs WHERE run_id=? ORDER BY rowid""", (run["run_id"],))
        items = [dict(key=r["job_key"], operation=r["operation"], status=r["status"],
                      requestHash=r["request_hash"], receipt=json.loads(r["receipt"]) if r["receipt"] else None)
                 for r in rows]
        return dict(runId=run["run_id"], versionId=run["version_id"], stage=run["stage"], status=run["status"],
                    requestHash=run["request_hash"], count=len(items), cancelRequested=bool(run["cancel"]),
                    completed=sum(r["status"] == "completed" for r in items), created=run["created"],
                    updated=run["updated"], error=run["error"], items=items)

    def status(self, run_id):
        with self._db() as db:
            return self._status(db, db.execute("SELECT * FROM paper_job_runs WHERE run_id=?", (run_id,)).fetchone())

    def cancel(self, run_id):
        with self._db() as db:
            db.execute("UPDATE paper_job_runs SET cancel=1,updated=? WHERE run_id=? AND status='running'",
                       (_utc(), run_id))
        return self.status(run_id)

    def history(self, version_id):
        with self._db() as db:
            return self._history(db, version_id)

    def _history(self, db, version_id):
        rows = db.execute("SELECT * FROM paper_job_runs WHERE version_id=? ORDER BY rowid DESC", (version_id,))
        return [self._status(db, run) for run in rows]

    def results(self, version_id):
        with self._db() as db:
            return self._results(db, version_id)

    @staticmethod
    def _results(db, version_id):
        rows = db.execute("""SELECT j.job_key,r.stage,j.run_id,j.result,j.receipt
            FROM paper_jobs j JOIN paper_job_runs r USING(run_id)
            WHERE r.version_id=? AND j.status='completed' ORDER BY j.rowid""", (version_id,))
        return [dict(key=r["job_key"], stage=r["stage"], runId=r["run_id"],
                     value=json.loads(r["result"]), receipt=json.loads(r["receipt"])) for r in rows]

    def archived(self, version_id):
        with reader(self.path) as db:
            return self._history(db, version_id), self._results(db, version_id)
