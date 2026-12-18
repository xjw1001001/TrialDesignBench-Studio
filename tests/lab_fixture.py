"""Print a validated, synthetic snapshot without starting Studio or contacting a model."""

import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.models import Snapshot
from backend.score_task import score_task
from scripts.dev import PROJECT, TRIAL, synthetic_workspace


def snapshot():
    data = synthetic_workspace()
    data.update(aiAttempts=[], aiGrades=[], calibrations=[])
    meta = dict(projectId=PROJECT, trialId=TRIAL, instructionHash="1" * 64, rubricHash="2" * 64)
    task = dict(meta, taskId="visit-task")
    links = []
    for i, d in enumerate(data["decisions"], 1):
        q = d["questions"][0]
        key = f"P-{i:03d}"
        criteria = [
            dict(id=f"{key}/answer/{n}", criterionId=c["id"], question=key,
                 dimension=c["dimension"], importance=c["importance"], text=c["text"])
            for n, c in enumerate(q["criteria"], 1)
        ]
        links.append(dict(question=key, prompt=q["prompt"], decisionId=d["id"], decision=d["title"],
                          revision=d["revision"], questionId=q["id"], evidence=d["evidence"],
                          criteria=criteria))

    def receipt(operation, model, n):
        return dict(id=f"{operation}-{n}", operation=operation, time=f"2026-01-0{n}T00:00:00Z",
                    status="completed", model=model, requestedModel=model, host="fixture.test",
                    requestHash=str(n) * 64, inputTokens=None, outputTokens=None, elapsedMs=1)

    for n in (1, 2):
        run = f"run-{n}"
        items = [dict(id=q["question"], prompt=q["prompt"], code="",
                      answer=f"Synthetic answer {n} for {q['question']}") for q in links]
        data["aiAttempts"].append(dict(task, id=run, items=items,
                                       receipt=receipt("answer", f"Fixture {n}", n)))
        # The human and first judge disagree only on the first high-weight criterion.
        ratings = [("ai", "unclear"), ("manual", "fail")] if n == 1 else [("ai", "pass")]
        for mode, first in ratings:
            rows = [dict(id=c["id"], question=c["question"], importance=c["importance"],
                         dimension=c["dimension"], verdict="pass") for q in links for c in q["criteria"]]
            rows[0]["verdict"] = first
            card = dict(task, id=f"{mode}-{n}", mode=mode, reviewer="Fixture reviewer",
                        time=f"2026-01-0{n}T01:00:00Z", links=links,
                        answers={item["id"]: item["answer"] for item in items},
                        scores=score_task({"criteria": rows}),
                        verdicts={row["id"]: row["verdict"] for row in rows})
            if mode == "ai":
                card["gradeId"] = f"grade-{n}"
                marks = [dict(id=row["id"], verdict=row["verdict"], rationale="Fixture rationale")
                         for row in rows]
                data["aiGrades"].append(dict(meta, id=card["gradeId"], attemptId=run, links=links,
                                             marks=marks, receipt=receipt("judge", "Fixture judge", n)))
            else:
                card["attemptId"] = run
            data["calibrations"].append(card)
    return Snapshot.model_validate(dict(version=1, data=data)).model_dump()


if __name__ == "__main__":
    print(json.dumps(snapshot()))
