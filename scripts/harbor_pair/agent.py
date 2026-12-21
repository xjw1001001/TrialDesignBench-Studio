"""Harbor external-agent bridge. All paths and commands are controlled by Studio."""

import asyncio
import base64
import time
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.models.task.task import strip_canary

from .contract import (
    MAX_ANSWER,
    atomic_file,
    check_submission,
    digest,
    read_json,
    serialize,
)


class ExternalSolver(BaseAgent):
    @staticmethod
    def name():
        return "studio-external-solver"

    def version(self):
        return "1.0"

    def __init__(self, *, arm, skill_hash, task_file, submission_dir, exchange, prompt_id, **kwargs):
        super().__init__(**kwargs)
        self.arm = arm
        self.skill_hash = skill_hash
        self.task_file = Path(task_file)
        self.submission_dir = Path(submission_dir)
        self.exchange = Path(exchange) if exchange else None
        self.prompt_id = prompt_id

    async def setup(self, environment):
        pass

    async def run(self, instruction, environment, context):
        # Only release the solver request after Harbor's actual skill injection.
        # This also guards against a base image preloaded with a different skill.
        raw = self.task_file.read_bytes().decode("utf-8")
        if instruction != strip_canary(self.task_file.read_text(encoding="utf-8")):
            raise RuntimeError("Public instruction changed.")
        packet = {"instruction": raw}
        inspect = await environment.exec(
            "test -f /.dockerenv && test ! -e /var/run/docker.sock && "
            'test "$(ls -A /sys/class/net)" = lo && '
            "mkdir -p /app /skills && find /skills -mindepth 1 -type f -print",
            user="root",
        )
        files = (inspect.stdout or "").splitlines()
        expected = ["/skills/solver/SKILL.md"] if self.arm == "skill" else []
        if inspect.return_code or files != expected:
            raise RuntimeError("Unexpected network or solver skill set.")
        if expected:
            result = await environment.exec("base64 -w0 /skills/solver/SKILL.md", user="root")
            if result.return_code:
                raise RuntimeError("Cannot read injected skill.")
            skill = base64.b64decode((result.stdout or "").strip(), validate=True).decode("utf-8")
            if digest(skill) != self.skill_hash:
                raise RuntimeError("Skill integrity check failed.")
            packet["skillText"] = skill
        if self.exchange:
            atomic_file(self.exchange / f"{self.arm}-request.json", packet)
            answer_path = self.exchange / f"{self.arm}-answer.json"
            deadline = time.monotonic() + 900
            while not answer_path.exists():
                if time.monotonic() >= deadline:
                    raise TimeoutError("External solver did not provide an answer within 15 minutes.")
                await asyncio.sleep(0.5)
        else:
            answer_path = self.submission_dir / "answer.json"
        answer = read_json(answer_path, MAX_ANSWER)
        check_submission(answer, self.prompt_id)
        for name, content in (
            ("output.json", serialize(answer["output"])),
            ("output.R", answer["code"].encode()),
        ):
            path = self.submission_dir / name
            path.write_bytes(content)
            await environment.upload_file(source_path=path, target_path=f"/app/{name}")
        atomic_file(
            self.logs_dir / "delivery.json",
            {
                "arm": self.arm,
                "taskHash": digest(raw),
                "skillHash": self.skill_hash,
                "codeHash": digest(answer["code"]),
                "answerHash": digest(serialize(answer["output"]).decode()),
            },
        )
