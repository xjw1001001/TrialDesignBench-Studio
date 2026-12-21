"""Run a pair of Harbor trials or replay one independent workflow submission."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
import tempfile
from contextlib import nullcontext, redirect_stdout
from importlib.metadata import version
from pathlib import Path

from .contract import (
    ARMS,
    HARBOR_VERSION,
    MAX_INPUT,
    SINGLE,
    atomic_file,
    digest,
    parse,
    read_json,
    serialize,
    validate,
)

# Compose-level network_mode none needs no bridge, DNS or egress sidecar.
# Only Harbor's own temporary log mounts are added by the Docker backend.
COMPOSE = """services:
  main:
    network_mode: none
    pull_policy: never
    user: "0:0"
    entrypoint: []
    pids_limit: 64
    security_opt:
      - no-new-privileges:true
    tmpfs:
      - /tmp:size=96M,mode=1777,nosuid,nodev
"""


def image_id(image: str):
    if not re.fullmatch(r"[a-z0-9][a-z0-9._/-]*:[a-zA-Z0-9_][a-zA-Z0-9._-]*", image):
        raise ValueError("Expected a local tagged image.")
    raw = subprocess.check_output(
        ["docker", "image", "inspect", "--format", "{{.Id}}", image],
        timeout=15,
        stderr=subprocess.DEVNULL,
        text=True,
    ).strip()
    if not re.fullmatch("sha256:[0-9a-f]{64}", raw):
        raise ValueError("Missing image identity.")
    return raw


def prepare(root: Path, data: dict, image: str, exchange: Path | None, *, single: bool = False):
    task = root / "task"
    (task / "environment").mkdir(parents=True)
    (task / "tests").mkdir()
    (task / "instruction.md").write_bytes(data["instruction"].encode())
    (task / "task.toml").write_text(
        f"""schema_version = "1.4"
[agent]
timeout_sec = 960
[environment]
docker_image = {json.dumps(image)}
skills_dir = "/skills"
cpus = 1
memory_mb = 768
build_timeout_sec = 120
[verifier]
environment_mode = "shared"
user = "root"
timeout_sec = 65
""",
        encoding="utf-8",
    )
    (task / "environment/docker-compose.yaml").write_text(COMPOSE)
    (task / "tests/prompt-id").write_text(data["promptId"])
    (task / "tests/check.py").write_text(
        Path(__file__).with_name("verify_container.py").read_text(encoding="utf-8")
    )
    (task / "tests/test.sh").write_text("#!/bin/sh\nset -eu\nexec python3 -I -B /tests/check.py\n")
    skill = root / "skills/solver"
    if not single:
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_bytes(data["skillText"].encode())
    agents = []
    for arm in SINGLE if single else ARMS:
        folder = root / "submitted" / arm
        folder.mkdir(parents=True)
        if exchange is None:
            atomic_file(folder / "answer.json", data[arm])
        agents.append(
            {
                "import_path": "scripts.harbor_pair.agent:ExternalSolver",
                "skills": [str(skill)] if arm == "skill" else [],
                "kwargs": {
                    "arm": arm,
                    "skill_hash": digest(data["skillText"]) if arm == "skill" else None,
                    "submission_dir": str(folder),
                    "task_file": str(task / "instruction.md"),
                    "exchange": str(exchange) if exchange else None,
                    "prompt_id": data["promptId"],
                },
            }
        )
    return {
        "job_name": "workflow" if single else "paired",
        "jobs_dir": root / "jobs",
        "quiet": True,
        "n_concurrent_trials": len(agents),
        "n_attempts": 1,
        "retry": {"max_retries": 0},
        "environment": {"type": "docker", "delete": True, "force_build": False},
        "tasks": [{"path": task}],
        "agents": agents,
    }


def collect(job_dir: Path, task_hash: str, skill_hash: str | None):
    arms = SINGLE if skill_hash is None else ARMS
    answer = {}
    for path in job_dir.glob("*/result.json"):
        result = read_json(path, MAX_INPUT)
        arm = result["config"]["agent"]["kwargs"]["arm"]
        if arm not in arms or arm in answer:
            raise ValueError("Unexpected Harbor trial.")
        record = {
            "trialId": result["id"],
            "status": "error",
            "reward": None,
            "stdout": "",
            "reason": "No valid Harbor verifier result.",
            "skillHash": None,
        }
        answer[arm] = record
        if result.get("exception_info"):
            error = result["exception_info"].get("exception_type", "")
            if re.fullmatch(r"\w{1,96}", error):
                record["reason"] = "Harbor trial error: " + error
            continue
        delivery = read_json(path.parent / "agent/delivery.json", 4096)
        verifier = read_json(path.parent / "verifier/replay.json", 128 * 1024)
        reward = result["verifier_result"]["rewards"]["reward"]
        if (
            delivery["taskHash"] != task_hash
            or delivery["arm"] != arm
            or delivery["skillHash"] != (skill_hash if arm == "skill" else None)
            or any(delivery[k] != verifier[k] for k in ("codeHash", "answerHash"))
            or reward not in (0, 1)
            or bool(reward) != (not verifier["reason"])
        ):
            raise ValueError("Trial identity or verifier mismatch.")
        record.update(
            status="passed" if reward else "failed",
            reward=int(reward),
            stdout=verifier["stdout"],
            reason=verifier["reason"],
            skillHash=delivery["skillHash"],
            codeHash=verifier["codeHash"],
            answerHash=verifier["answerHash"],
        )
    if set(answer) != set(arms):
        raise ValueError("Incomplete Harbor run.")
    return answer


async def run(root, data, image, exchange, *, single=False):
    from harbor.job import Job
    from harbor.models.job.config import JobConfig

    before = image_id(image)
    config = JobConfig.model_validate(prepare(root, data, image, exchange, single=single))
    job = await Job.create(config)
    await job.run()
    if image_id(image) != before:
        raise RuntimeError("Image changed during run.")
    task_hash = digest(data["instruction"])
    skill_hash = None if single else digest(data["skillText"])
    return dict(
        harborVersion=HARBOR_VERSION,
        image=image,
        imageId=before,
        runId=data.get("runId"),
        taskHash=task_hash,
        skillHash=skill_hash,
        **collect(job.job_dir, task_hash, skill_hash),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, help="JSON path, or - for stdin")
    parser.add_argument("--output", required=True, help="New JSON path, or - for stdout")
    parser.add_argument("--image", required=True)
    parser.add_argument("--exchange", type=Path, help="Fresh directory for two external solvers")
    parser.add_argument(
        "--single", action="store_true", help="Replay one workflow answer without any skill"
    )
    parser.add_argument(
        "--jobs-dir", type=Path, help="Optional new private directory for retaining the job"
    )
    args = parser.parse_args()
    os.umask(0o077)
    os.environ["HARBOR_TELEMETRY"] = "0"
    if sys.platform != "linux" or version("harbor") != HARBOR_VERSION:
        raise RuntimeError("Use Harbor 0.23.0 on Linux or WSL.")
    data = (
        parse(sys.stdin.buffer.read(MAX_INPUT + 1), MAX_INPUT)
        if args.input == "-"
        else read_json(Path(args.input), MAX_INPUT)
    )
    exchange = args.exchange.absolute() if args.exchange else None
    validate(data, exchange, single=args.single)
    if args.output != "-" and Path(args.output).exists():
        raise FileExistsError("Output file exists.")
    if args.jobs_dir:
        args.jobs_dir.mkdir(mode=0o700)
    scratch = (
        nullcontext(args.jobs_dir) if args.jobs_dir else tempfile.TemporaryDirectory(prefix="tdb-pair-")
    )
    with scratch as folder, redirect_stdout(sys.stderr):
        result = asyncio.run(run(Path(folder).resolve(), data, args.image, exchange, single=args.single))
    if args.output == "-":
        sys.stdout.buffer.write(serialize(result) + b"\n")
    else:
        atomic_file(Path(args.output), result)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001 - redact errors at the CLI boundary
        # No user input, model output, credentials or private paths on stderr.
        print(
            f"Harbor comparison stopped ({type(exc).__name__}). Check the runtime, image and task files.",
            file=sys.stderr,
        )
        sys.exit(1)
