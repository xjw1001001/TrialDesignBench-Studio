"""Run Studio on loopback, or exercise the real offline build in disposable storage."""

from __future__ import annotations

import argparse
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


def check(app) -> None:
    """Exercise real task compilation and arithmetic in-process without any model or server."""
    from fastapi.testclient import TestClient

    with TestClient(app, base_url="http://127.0.0.1") as client:
        client.get("/").raise_for_status()
        snapshot = client.get("/api/state").raise_for_status().json()
        data = snapshot["data"]
        trial = data["trials"][0]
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
        document = "\n\n".join(f"## {s['title']}\n\n{s['text']}" for s in trial["sections"])
        result = client.post("/api/compile", json=dict(intake=intake, document=document))
        if result.status_code != 200:
            raise SystemExit(f"Offline compile failed. {result.text}")
        task = result.json()
        if len(task["criteria"]) != 4 or any(c["text"] in task["instruction"] for c in task["criteria"]):
            raise SystemExit("Unexpected rubric or private criterion exposed in public instructions.")
        votes = []
        for c in task["criteria"]:
            vote = "fail" if c["question"] == "P-001" and c["importance"] == "Low" else "pass"
            votes.append({k: c[k] for k in ("id", "question", "importance", "dimension")} | {"verdict": vote})
        score = client.post("/api/score", json={"criteria": votes})
        if score.status_code != 200 or score.json()["mean"] != 0.875:
            raise SystemExit(f"Expected 87.5% on the synthetic workshop. Received {score.text}")
        print("Passed. Two questions, four criteria, one low-weight miss, mean 87.5%.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--demo", action="store_true", help="Run a disposable synthetic workshop")
    group.add_argument("--check", action="store_true", help="Check the build and scoring without a live server")
    group.add_argument("--print-demo", action="store_true", help="Write synthetic workspace JSON to stdout")
    parser.add_argument("--port", type=int, help="Local port, normally 8765 (8766 for the demo)")
    args = parser.parse_args()
    if args.print_demo:
        print(json.dumps(synthetic_workspace(), indent=2))
        return
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")
    if not (ROOT / "dist" / "index.html").is_file():
        raise SystemExit("Run npm ci and npm run build in the project directory first.")
    sys.path.insert(0, str(ROOT))
    port = args.port or (8766 if args.demo else 8765)

    import uvicorn

    if not (args.check or args.demo):
        from backend.app import app

        uvicorn.run(app, host="127.0.0.1", port=port, access_log=False)
        return

    # Redirect all storage before importing the module that constructs the default app.
    with TemporaryDirectory(prefix="studio-workshop-") as tmp:
        os.environ["STUDIO_DATA_DIR"] = tmp
        for name in list(os.environ):
            if name.startswith("STUDIO_AI_") or name in ("OPENAI_API_KEY", "OPENAI_BASE_URL"):
                del os.environ[name]

        from backend.app import app
        from backend.models import Studio
        from backend.persistence import WorkspaceStore

        seed = Studio.model_validate(synthetic_workspace()).model_dump()
        WorkspaceStore(Path(tmp) / "studio.sqlite3", lambda: seed).read()
        if args.check:
            check(app)
        else:
            print(f"Disposable workshop at http://127.0.0.1:{port}/#exports/{TRIAL}", flush=True)
            print("Stopping this process discards the demo database. Use only synthetic examples.", flush=True)
            uvicorn.run(app, host="127.0.0.1", port=port, access_log=False)


if __name__ == "__main__":
    main()
