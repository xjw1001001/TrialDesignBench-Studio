"""Copied to /tests by Harbor. Never invoke submitted code outside the isolated container."""

import json
import os
import re
import resource
import signal
import subprocess
import tempfile
from hashlib import sha256
from pathlib import Path

APP = Path("/app")
REPORT = Path("/logs/verifier")
LIMIT = 16384


def complete(value):
    if isinstance(value, dict):
        return bool(value) and all(complete(item) for item in value.values())
    if isinstance(value, list):
        return bool(value) and all(complete(item) for item in value)
    return value is not None and (not isinstance(value, str) or bool(value.strip()))


def shape(data, prompt_id):
    row = data["output"][0]
    if (
        set(data) != {"output"}
        or len(data["output"]) != 1
        or row["id"] != prompt_id
        or set(row) != {"id", "design_element", "question", "question_type", "output"}
        or not complete(row)
    ):
        return False
    if row["question_type"] == "derivation_required":
        return set(row["output"]) == {"dimensions"} and set(row["output"]["dimensions"]) == {
            "inputs_used",
            "method",
            "calculated_value",
        }
    return row["question_type"] == "extraction_only" and set(row["output"]) == {"extracted_value"}


def limits():
    for key, value in (
        (resource.RLIMIT_FSIZE, 65536),
        (resource.RLIMIT_CPU, 12),
        (resource.RLIMIT_NPROC, 32),
        (resource.RLIMIT_NOFILE, 1024),
        (resource.RLIMIT_CORE, 0),
    ):
        resource.setrlimit(key, (value, value))


def replay(uid):
    # A separate UID and temporary directory per pass. No inherited provider
    # environment, terminal, network or access to Harbor's mounted log tree.
    with tempfile.TemporaryDirectory(dir="/tmp") as temp, tempfile.TemporaryFile() as output:
        os.chown(temp, uid, uid)
        env = {
            "HOME": temp,
            "PATH": "/usr/local/bin:/usr/bin:/bin",
            "TMPDIR": temp,
            "LC_ALL": "C",
            "TZ": "UTC",
            "OPENBLAS_NUM_THREADS": "1",
            "OMP_NUM_THREADS": "1",
        }
        proc = subprocess.Popen(
            ["Rscript", "--vanilla", "output.R"],
            cwd=APP,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=subprocess.DEVNULL,
            user=uid,
            group=uid,
            extra_groups=[],
            start_new_session=True,
            preexec_fn=limits,  # noqa: PLW1509 - single-threaded verifier process in the container
        )
        try:
            status = proc.wait(timeout=18)
        finally:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
        if status:
            return None
        output.seek(0)
        raw = output.read(LIMIT + 1)
        if not 0 < len(raw) <= LIMIT or not raw.strip() or b"\x00" in raw:
            return None
        return raw


def verify():
    if (
        os.geteuid() != 0
        or not Path("/.dockerenv").is_file()
        or {p.name for p in Path("/sys/class/net").iterdir()} != {"lo"}
        or Path("/var/run/docker.sock").exists()
    ):
        raise RuntimeError("Expected an isolated Docker environment.")
    for directory in ("/logs", "/tests"):
        os.chown(directory, 0, 0)
        os.chmod(directory, 0o700)
    os.chown(APP, 0, 0)
    os.chmod(APP, 0o755)
    for name in ("output.json", "output.R"):
        path = APP / name
        if not path.is_file() or path.is_symlink() or path.stat().st_size > 1024 * 1024:
            raise RuntimeError("Unexpected submission file.")
        os.chown(path, 0, 0)
        os.chmod(path, 0o444)
    expected = Path("/tests/prompt-id").read_text().strip()
    data = json.loads((APP / "output.json").read_bytes())
    try:
        if not shape(data, expected):
            return "Invalid or incomplete TDB output.", b""
    except (ValueError, TypeError, KeyError, IndexError):
        return "Invalid TDB output shape.", b""
    try:
        a = replay(60101)
        b = replay(60102)
    except subprocess.TimeoutExpired:
        return "R execution timed out.", b""
    if a is None or b is None:
        return "R failed or printed empty or oversized output.", b""
    if a != b:
        return "R output differed across two runs.", b""
    if data["output"][0]["question_type"] == "derivation_required" and not re.search(rb"\d", a):
        return "R printed no numerical output.", b""
    return "", a


if __name__ == "__main__":
    reason, output = verify()
    record = {
        "reason": reason,
        "stdout": output.decode("utf-8", errors="replace"),
        "answerHash": sha256((APP / "output.json").read_bytes()).hexdigest(),
        "codeHash": sha256((APP / "output.R").read_bytes()).hexdigest(),
    }
    (REPORT / "replay.json").write_text(json.dumps(record))
    (REPORT / "reward.txt").write_text("0" if reason else "1")
