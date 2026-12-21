"""Data exchanged with independent solvers. No project or grading objects allowed."""

from __future__ import annotations

import json
import os
import re
import tempfile
from hashlib import sha256
from pathlib import Path

ARMS = ("control", "skill")
SINGLE = ("workflow",)
MAX_ANSWER = 1024 * 1024
MAX_INPUT = 12 * 1024 * 1024
HARBOR_VERSION = "0.23.0"


def digest(text: str) -> str:
    return sha256(text.encode("utf-8")).hexdigest()


def read_json(path: Path, limit: int) -> dict:
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular local file.")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    return parse(data, limit)


def parse(raw: bytes, limit: int) -> dict:
    if not 0 < len(raw) <= limit:
        raise ValueError("Invalid file size.")

    def unique(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise ValueError("Duplicate JSON field.")
        return result

    data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=unique)
    if not isinstance(data, dict):
        raise ValueError("Expected a JSON object.")  # noqa: TRY004 - malformed wire payload
    serialize(data)  # reject non-finite values and invalid Unicode
    return data


def serialize(value: object) -> bytes:
    return json.dumps(value, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def atomic_file(path: Path, value: object):
    """Publish only a complete new request/report within a per-run private directory."""
    if path.exists() or path.is_symlink():
        raise FileExistsError("Use a new file.")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        stream.write(serialize(value))
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def text(value: object, max_bytes: int) -> bool:
    return (
        isinstance(value, str)
        and bool(value.strip())
        and "\0" not in value
        and len(value.encode()) <= max_bytes
    )


def check_submission(submission: dict, prompt_id: str):
    if (
        not isinstance(submission, dict)
        or set(submission) != {"output", "code"}
        or not text(submission["code"], MAX_ANSWER)
        or len(serialize(submission)) > MAX_ANSWER
    ):
        raise ValueError("Supply a bounded answer and R source.")
    output = submission["output"]
    if not isinstance(output, dict) or set(output) != {"output"}:
        raise ValueError("Use the TDB output wrapper.")
    rows = output["output"]
    if (
        not isinstance(rows, list)
        or len(rows) != 1
        or not isinstance(rows[0], dict)
        or rows[0].get("id") != prompt_id
    ):
        raise ValueError("Expected one matching prompt ID.")


def validate(data: dict, exchange: Path | None, *, single: bool = False):
    if single and exchange is not None:
        raise ValueError("A workflow replay needs a completed submission.")
    arms = SINGLE if single else ARMS
    keys = {"instruction", "promptId"}
    if not single:
        keys.add("skillText")
    if exchange is None:
        keys.update(arms)
    if set(data) - {"runId"} != keys:
        raise ValueError("Invalid Harbor task fields.")
    if not text(data["instruction"], 8 * 1024 * 1024) or (
        not single and not text(data["skillText"], 128 * 1024)
    ):
        raise ValueError("Invalid instruction or skill.")
    if not re.fullmatch(r"P-\d{3}", str(data["promptId"])):
        raise ValueError("Invalid prompt ID.")
    if "runId" in data and not text(data["runId"], 256):
        raise ValueError("Invalid run ID.")
    for arm in arms:
        if exchange is None:
            check_submission(data[arm], data["promptId"])
        elif not exchange.is_dir() or any(
            (exchange / f"{arm}-{suffix}.json").exists()
            or (exchange / f"{arm}-{suffix}.json").is_symlink()
            for suffix in ("request", "answer")
        ):
            raise ValueError("Use a fresh exchange directory.")
