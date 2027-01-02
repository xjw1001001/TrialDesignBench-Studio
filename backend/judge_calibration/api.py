"""Local capability links. No connection to agent scorecards or credentials."""

import json
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import HTTPException, Request, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from ..scoring_policy import channel, resolve as resolve_policy
from .approved import catalog, check_origin, develop
from .export import archive
from .model import (
    Assignment,
    Ballot,
    Family,
    Resolution,
    ballot,
    check,
    digest,
    new_round,
    now,
    require_current_release,
    resolve,
    sign,
    template,
    verify_record,
    view,
)
from .report import read_report


def assigned_split(db, family, pattern):
    # Include prototype and custom rounds. BEGIN IMMEDIATE serializes concurrent
    # first reservations and freezes for both the family and normalized question.
    splits = db.execute(
        "SELECT split FROM rounds WHERE family=? OR pattern=? "
        "UNION SELECT split FROM family_splits WHERE family=? OR pattern=?",
        (family, pattern, family, pattern),
    ).fetchall()
    check(len(splits) < 2, "This question overlaps two existing splits. Review the family.")
    return splits[0][0] if splits else None


def reserve(db, family, pattern, split):
    check(split in ("dev", "holdout"), "Choose dev or holdout.")
    prior = assigned_split(db, family, pattern)
    check(not prior or prior == split, f"This family or question template is assigned to {prior}.")
    db.execute("INSERT OR IGNORE INTO family_splits VALUES(?,?,?)", (family, pattern, split))


def create(db, payload, store, root, parent=None):
    assignment = Assignment.model_validate(payload)
    item = assignment.item
    check_origin(store, root, item)
    family = item.family.casefold()
    pattern = template(item.prompt)
    if parent:
        old = parent["data"]["item"]
        check(
            old.get("origin") == assignment.model_dump()["item"]["origin"],
            "Reopen the approved question to change its source revision.",
        )
        closed = parent["returned"] or all(p["signed"] for p in parent["panels"])
        check(
            closed
            and old["family"].casefold() == family
            and old["split"] == item.split
            and old["revision"] != item.revision,
            "Use a new revision in the same family and split after return or dual signature.",
        )
        if any(
            old[k] != getattr(item, k)
            for k in ("trial", "element", "prompt", "kind", "sourceVersion", "source")
        ):
            prior = {digest(a) for a in Family.model_validate(old).answers()}
            check(
                all(digest(a) not in prior for a in item.answers()),
                "The public task changed. Prepare fresh answers.",
            )
    reserve(db, family, pattern, item.split)
    record = new_round(assignment, parent["version"] if parent else None)
    ident = secrets.token_hex(16)
    db.execute(
        "INSERT INTO rounds VALUES(?,?,?,?,?)",
        (ident, family, pattern, item.split, json.dumps(record)),
    )
    keys = {role: secrets.token_urlsafe(32) for role in ("owner", "0", "1")}
    db.executemany(
        "INSERT INTO access VALUES(?,?,?)",
        [(digest(key), ident, role) for role, key in keys.items()],
    )
    return {"keys": keys, "review": view(record, "owner")}


def _unique_fields(pairs):
    fields = {}
    for name, value in pairs:
        check(name not in fields, "Duplicate JSON field.")
        fields[name] = value
    return fields


def dispatch(storage, key, action, raw, store, root):
    # Resolve only for these new operations. Reading old scores never needs a scorer.
    try:
        check(channel() == "2" and resolve_policy()[1]["scoringVersion"] == "2", "Wrong policy.")
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(409, "Calibration requires the pinned TDB 1.8.0 environment.") from exc
    try:
        data = json.loads(raw, object_pairs_hook=_unique_fields)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise ValueError("Expected a valid JSON document.") from exc
    check(isinstance(data, dict), "Expected an object.")
    if action in ("catalog", "develop", "reserve", "create", "examples", "validate") and key:
        raise HTTPException(403, "Use the Studio author workspace for development.")
    if action == "catalog":
        return catalog(store.read()["data"])
    if action == "validate":
        return Family.model_validate(data).model_dump()
    if action == "examples":
        # Public rehearsal templates only. Never serve private assignments here.
        return json.loads(Path(__file__).with_name("examples.json").read_text(encoding="utf-8"))
    storage.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(storage / "judge-calibration.sqlite3")) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS rounds(id TEXT PRIMARY KEY, family TEXT, "
            "pattern TEXT, split TEXT, snapshot TEXT)"
        )
        db.execute("CREATE TABLE IF NOT EXISTS access(hash TEXT PRIMARY KEY, id TEXT, role TEXT)")
        db.execute(
            "CREATE TABLE IF NOT EXISTS family_splits(family TEXT, pattern TEXT, split TEXT, "
            "PRIMARY KEY(family, pattern))"
        )
        if action in ("develop", "reserve"):
            partition = data.pop("split", None) if action == "reserve" else None
            source = develop(store.read()["data"], data, root)
            pinned = source["pinned"]
            family, pattern = pinned["family"].casefold(), template(pinned["prompt"])
            check(pattern, "Provide a descriptive prompt.")
            if action == "reserve":
                reserve(db, family, pattern, partition)
            return {**source, "assignedSplit": assigned_split(db, family, pattern)}
        if action == "create":
            return create(db, data, store, root)
        row = db.execute(
            "SELECT id, role, snapshot FROM access JOIN rounds USING(id) WHERE hash=?",
            (digest(key),),
        ).fetchone()
        if not row:
            raise HTTPException(403, "Open the private link for this assignment.")
        ident, role, snapshot = row
        record = json.loads(snapshot, object_pairs_hook=_unique_fields)
        verify_record(record)
        if action == "open":
            return view(record, role)
        require_current_release(record)
        if role == "owner" and action == "revise":
            return create(db, data, store, root, record)
        if role == "owner" and action == "report":
            db.commit()
            return read_report(record, data)
        if role == "owner" and action == "export":
            return Response(
                content=archive(record),
                media_type="application/zip",
                headers={"Content-Disposition": 'attachment; filename="calibration.zip"'},
            )
        check(not record["returned"], "This review has been returned for revision.")
        if action == "return":
            reason = data.get("reason")
            check(isinstance(reason, str) and 0 < len(reason.strip()) <= 2000, "Explain the issue.")
            check(not all(p["signed"] for p in record["panels"]), "Signed release is immutable.")
            # Keep free text private to the owner, including when returning before both locks.
            record["returned"] = {
                "time": now(),
                "reason": "Returned for evidence or rubric review.",
            }
            record["returnNote"] = {"role": role, "reason": reason}
        elif role == "owner" and action == "resolve":
            resolve(record, Resolution.model_validate(data))
        elif role != "owner" and action in ("save", "lock"):
            ballot(record, int(role), Ballot.model_validate(data), action == "lock")
        elif role != "owner" and action == "sign":
            check(data.get("confirm") is True, "Confirm the full reconciled edition.")
            sign(record, int(role), data.get("fingerprint"))
        else:
            raise HTTPException(403, "Action unavailable for this role.")
        db.execute("UPDATE rounds SET snapshot=? WHERE id=?", (json.dumps(record), ident))
        return view(record, role)


def install_calibration(app, read_payload, storage, store, root):
    @app.post("/api/judge-calibration/{action}")
    async def calibration(action: str, request: Request):
        raw = await read_payload(request, "application/json", 2 * 1024 * 1024)
        key = request.headers.get("X-Review-Key", "")
        try:
            return await run_in_threadpool(dispatch, storage, key, action, raw, store, root)
        except ValidationError as exc:
            error = exc.errors(include_input=False, include_url=False)[0]
            path = ".".join(map(str, error["loc"]))
            raise HTTPException(422, f"{path} {error['msg']}".strip()) from exc
        except (ValueError, RecursionError) as exc:
            raise HTTPException(422, str(exc)[:320]) from exc
