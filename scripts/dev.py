"""Run Studio on loopback, or exercise the real offline build in disposable storage."""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
TRIAL = "synthetic-visit"
PROJECT = "synthetic-workshop"
STAMP = "2026-01-01T00:00:00Z"


def synthetic_workspace() -> dict:
    """A portable Studio backup. Everything, including the reviews, is fictional."""
    trial = dict(id=TRIAL, name="VISIT-01", phase="Synthetic", doi="", indication="",
                 title="Fictional visit-window workshop", sourceName="Fictional protocol",
                 sourceUrl="", sections=[])
    project = dict(id=PROJECT, name="Synthetic workshop", trialIds=[TRIAL],
                   description="Review a synthetic answer, improve the task and evaluate it again.")
    cases = [
        ("window", "Visit eligibility",
         "Protocol A accepts observations from study days 26 through 30, including both endpoints.",
         "The observation must fall in the closed interval [26, 30].",
         "A participant has an observation on day 30. Is it eligible? Explain how the upper boundary applies.",
         "Yes. Day 30 is the last included day.",
         "Accepts the day 30 observation.", "Explains that the upper bound is inclusive."),
        ("tie", "Tied observations",
         "Among eligible observations choose the one nearest day 28. If distances are equal, use the later day.",
         "Use absolute distance to day 28, breaking equal distances in favor of the later day.",
         "Two eligible observations occurred on days 27 and 29. Which one is retained, and why?",
         "Retain day 29. Both are one day from day 28, so the later one wins the tie.",
         "Selects the observation on day 29.", "Explains the equal distances and the later-day tie rule."),
    ]
    decisions, reviews = [], []
    for i, (key, title, quote, rule, prompt, answer, high, low) in enumerate(cases, 1):
        trial["sections"].append(dict(id=key, section=str(i), page="1", title=title, text=quote))
        criteria = [
            dict(id=f"{key}-{level}", text=text, dimension="", importance=level, scoring="Add")
            for level, text in (("High", high), ("Low", low))
        ]
        question = dict(id=f"q-{key}", kind="extraction_only", label=title, element="Visit timing",
                        prompt=prompt, referenceAnswer=answer, criteria=criteria)
        content = dict(title=title, category="Other", scope="Protocol A visit selection",
                       rule=rule, exceptions="", evidence=[dict(sectionId=key, quote=quote)],
                       questions=[question])
        author = "Example author"
        history = [dict(revision=1, content=content, author=author, submitted=STAMP)]
        decisions.append(dict(id=key, projectId=PROJECT, trialId=TRIAL, status="approved",
                              revision=1, author=author, updated=STAMP, history=history, **content))
        reviews.append(dict(id=f"review-{key}", decisionId=key, revision=1, reviewer="Example reviewer",
                            time=STAMP, action="approved", target="Decision",
                            note="Synthetic approval for the local workshop."))
    return dict(projects=[project], trials=[trial], decisions=decisions, reviews=reviews)


def _build_input(data: dict) -> dict:
    """Serialize the two VISIT-01 extraction questions in their approved order."""
    prompts = []
    for i, decision in enumerate(data["decisions"], 1):
        q = decision["questions"][0]
        criteria = [dict(criterion=c["text"], importance=c["importance"], scoring=c["scoring"])
                    for c in q["criteria"]]
        prompts.append(dict(id=f"P-{i:03}", design_element="Others", design_element_other=q["element"],
                            question=q["prompt"], question_type=q["kind"],
                            rubrics=[dict(artifact="output.json", dimension="", criteria=criteria)]))
    identity = dict(trial_id=TRIAL, username="demo")
    intake = dict(**identity, version="v1", submittedAt=STAMP,
                  submissionId=f"submissions/{TRIAL}__demo/v1.json",
                  comparison=dict(**identity, prompts=prompts))
    sections = data["trials"][0]["sections"]
    document = "\n\n".join(f"## {s['title']}\n\n{s['text']}" for s in sections)
    return dict(intake=intake, document=document)


def _votes(task: dict, miss_boundary: bool) -> list[dict]:
    votes = []
    for c in task["criteria"]:
        miss = miss_boundary and c["question"] == "P-001" and c["importance"] == "Low"
        votes.append({k: c[k] for k in ("id", "question", "importance", "dimension")}
                     | {"verdict": "fail" if miss else "pass"})
    return votes


def _example_receipt(label: str, operation: str, model: str, time: str) -> dict:
    key = f"example-{operation}-{label}"
    return dict(id=key, operation=operation, model=model, requestedModel=model,
                time=time, status="completed", host="practice.invalid",
                requestHash=sha256(key.encode()).hexdigest(), elapsedMs=0,
                inputTokens=None, outputTokens=None)


def walkthrough_workspace() -> dict:
    """Compile and score a practice workspace. All answers and reviews are hand-written."""
    from backend.compile_task import compile_task
    from backend.score_task import score_task

    data = synthetic_workspace()
    data["projects"][0]["name"] = "Practice · Synthetic ratings"
    data.update(practice=True, aiAttempts=[], aiGrades=[], calibrations=[])
    payload = _build_input(data)
    task = compile_task(payload)
    meta = dict(projectId=PROJECT, trialId=TRIAL, instructionHash=task["instructionHash"],
                rubricHash=task["rubricHash"])
    links = []
    prompts = payload["intake"]["comparison"]["prompts"]
    for d, p in zip(data["decisions"], prompts, strict=True):
        q = d["questions"][0]
        compiled = [c for c in task["criteria"] if c["question"] == p["id"]]
        criteria = []
        for c, source in zip(compiled, q["criteria"], strict=True):
            if any(c[k] != source[k] for k in ("text", "importance", "dimension")):
                raise ValueError("Practice rubric differs from the compiled VISIT-01 task.")
            criteria.append(dict(c, criterionId=source["id"]))
        links.append(dict(question=p["id"], prompt=q["prompt"], decisionId=d["id"], decision=d["title"],
                          revision=d["revision"], questionId=q["id"], evidence=d["evidence"], criteria=criteria))

    for label, day, boundary_answer, tie_answer, boundary_rationale in (
        ("A", "2026-01-02",
         "Yes. Day 30 is at the edge of the visit window.",
         "Use day 29. Both visits are one day from day 28, so the later visit wins the tie.",
         "The answer locates the boundary but never says that observations on it are included."),
        ("B", "2026-01-03",
         "Yes. The window includes both endpoints, so day 30 is the last eligible day.",
         "Keep day 29. Days 27 and 29 are equally close to day 28 and the later day takes priority.",
         "The answer explicitly includes both endpoints and identifies day 30 as the last eligible day."),
    ):
        run = f"run-{label}"
        items = [dict(id=q["question"], prompt=q["prompt"], code="", answer=answer)
                 for q, answer in zip(links, (boundary_answer, tie_answer), strict=True)]
        answer = _example_receipt(label, "answer", f"Example {label}", day + "T09:00:00Z")
        data["aiAttempts"].append(dict(meta, id=run, taskId=task["taskId"], items=items, receipt=answer))
        rationales = {
            "window-High": "The response accepts the observation made on day 30.",
            "window-Low": boundary_rationale,
            "tie-High": "The selected observation is day 29.",
            "tie-Low": "The response identifies the equal distances and applies the later-day tie rule.",
        }
        for mode in (("ai", "manual") if label == "A" else ("ai",)):
            votes = _votes(task, miss_boundary=mode == "ai" and label == "A")
            card = dict(meta, id=f"{mode}-{label}", taskId=task["taskId"], mode=mode, links=links,
                        answers={item["id"]: item["answer"] for item in items},
                        verdicts={v["id"]: v["verdict"] for v in votes},
                        scores=score_task({"criteria": votes}))
            if mode == "ai":
                card.update(reviewer="Example judge", gradeId=f"grade-{label}", time=day + "T09:01:00Z")
                marks = [dict(id=c["id"], verdict=card["verdicts"][c["id"]],
                              rationale=rationales[c["criterionId"]])
                         for q in links for c in q["criteria"]]
                judge = _example_receipt(label, "judge", card["reviewer"], card["time"])
                data["aiGrades"].append(dict(meta, id=card["gradeId"], attemptId=run, links=links,
                                             receipt=judge, marks=marks))
            else:
                # This reviewer accepts "Yes" plus "at the edge" as an implicit explanation.
                card.update(reviewer="Example human reviewer", attemptId=run, time=day + "T09:05:00Z")
            data["calibrations"].append(card)
    return data


def check(app) -> None:
    """Exercise real task compilation and arithmetic in-process without any model or server."""
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://127.0.0.1") as client:
        client.get("/").raise_for_status()
        snapshot = client.get("/api/state").raise_for_status().json()
        result = client.post("/api/compile", json=_build_input(snapshot["data"]))
        if result.status_code != 200:
            raise SystemExit(f"Offline compile failed. {result.text}")
        task = result.json()
        if len(task["criteria"]) != 4 or any(c["text"] in task["instruction"] for c in task["criteria"]):
            raise SystemExit("Unexpected rubric or private criterion exposed in public instructions.")
        score = client.post("/api/score", json={"criteria": _votes(task, miss_boundary=True)})
        if score.status_code != 200 or score.json()["mean"] != 0.875:
            raise SystemExit(f"Expected 87.5% on the synthetic workshop. Received {score.text}")
        print("Passed. Two questions, four criteria, one low-weight miss, mean 87.5%.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--demo", action="store_true", help="Run a disposable synthetic workshop")
    group.add_argument("--walkthrough", action="store_true", help="Practice reviewing a fictional disagreement")
    group.add_argument("--check", action="store_true", help="Check the build and scoring without a live server")
    group.add_argument("--print-demo", action="store_true", help="Write synthetic workspace JSON to stdout")
    parser.add_argument("--port", type=int, help="Local port, normally 8765 (demo 8766, walkthrough 8767)")
    args = parser.parse_args()
    if args.print_demo:
        print(json.dumps(synthetic_workspace(), indent=2))
        return
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if not (ROOT / "dist" / "index.html").is_file():
        raise SystemExit("Run npm ci and npm run build in the project directory first.")
    sys.path.insert(0, str(ROOT))
    port = args.port or (8767 if args.walkthrough else 8766 if args.demo else 8765)

    import uvicorn

    if not (args.check or args.demo or args.walkthrough):
        from backend.app import app

        uvicorn.run(app, host="127.0.0.1", port=port, access_log=False)
        return

    # Redirect all storage before importing the module that constructs the default app.
    with TemporaryDirectory(prefix="studio-workshop-") as tmp:
        os.environ["STUDIO_DATA_DIR"] = tmp
        for name in list(os.environ):
            if name.startswith("STUDIO_AI_") or name in ("OPENAI_API_KEY", "OPENAI_BASE_URL"):
                del os.environ[name]

        from backend.app import create_app
        from backend.models import Studio
        from backend.persistence import WorkspaceStore

        storage = Path(tmp)
        try:
            seed = walkthrough_workspace() if args.walkthrough else synthetic_workspace()
        except (ValueError, RuntimeError) as exc:
            raise SystemExit(f"Could not build the practice task. {exc}") from exc
        WorkspaceStore(storage / "studio.sqlite3", lambda: Studio.model_validate(seed).model_dump()).read()
        app = create_app(storage=storage)
        if args.check:
            check(app)
        else:
            route = "feedback" if args.walkthrough else f"exports/{TRIAL}"
            if args.walkthrough:
                print("Practice only. All answers and ratings are fictional. No model was contacted.", flush=True)
            print(f"Disposable workshop at http://127.0.0.1:{port}/#{route}", flush=True)
            print("Stopping this process discards the demo database. Use only synthetic examples.", flush=True)
            uvicorn.run(app, host="127.0.0.1", port=port, access_log=False)


if __name__ == "__main__":
    main()
