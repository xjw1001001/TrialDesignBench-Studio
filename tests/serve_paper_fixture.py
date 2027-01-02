"""Loopback UI fixture. All study data, judgments and receipts are synthetic."""

import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.responses import JSONResponse
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.harbor_service import digest
from backend.models import Studio
from scripts.dev import TRIAL, synthetic_workspace

WRONG = "States the upper bound excludes day 30."
PENALTY = "Claims every other study also includes day 30."
FIX = "Explains that day 30 is the inclusive upper bound."
COUNT = "How many distinct integer visit days are eligible? Show the inclusive calculation."
TOPICS = {
    "Hypotheses/Endpoints": ("Endpoints", "Primary endpoint",
        "The primary outcome is the change in a fictional symptom score at the selected visit.",
        "Which primary outcome is assessed and when?", "Change in the fictional symptom score at the selected visit."),
    "Multiplicity control": ("Multiplicity", "Testing order",
        "The secondary endpoint is tested only after the primary test succeeds.",
        "When can the secondary endpoint be tested?", "Only after a successful primary test."),
    "Interim analyses": ("Interim analyses", "Interim testing",
        "A safety review occurs on day 15. No formal efficacy interim analysis is planned.",
        "Does the scheduled safety review constitute interim efficacy testing?", "No. Day 15 is for safety only."),
    "Sample size and power": ("Sample size", "Allocation",
        "The study plans 80 participants, with equal allocation to two groups.",
        "What are the target enrollment and allocation?", "80 participants with 1:1 allocation."),
    "Others": ("Other", "Visit schedule",
        "All eligible observations must be recorded before discharge.",
        "What event limits observation timing within the visit window?", "Discharge ends the recording window."),
}


def seed(_root, *, mixed=False):
    data = synthetic_workspace()
    data["practice"] = True
    trial = data["trials"][0]
    pages = [s["text"] for s in trial["sections"]] + [row[2] for row in TOPICS.values()]
    pages.append("The familywise type I error will be controlled at the one-sided level 0.01.")
    source = digest(pages)
    sections = [dict(id=f"protocol:{source}:p{i}", page=str(i), section=str(i),
                     title=f"Fictional protocol · p. {i}", text=text) for i, text in enumerate(pages, 1)]
    trial["workflowProtocol"] = dict(name="VISIT-01 fictional protocol", url="", hash=source, sections=sections)
    for i, d in enumerate(data["decisions"]):
        d["evidence"][0]["sectionId"] = sections[i]["id"]
        if i == 0:
            criteria = d["questions"][0]["criteria"]
            criteria[0]["text"] = "States a day 30 eligibility decision."
            criteria[1]["text"] = WRONG
            if mixed:
                penalty = criteria.pop()
                penalty.update(scoring="Deduct", text=PENALTY)
                criteria.insert(0, penalty)
                d["history"][-1]["content"]["questions"][0]["criteria"] = deepcopy(criteria)
    return Studio.model_validate(data).model_dump()


def evidence(request, page=1):
    text = next(p["text"] for p in request["pages"] if p["doc"] == "Protocol" and p["page"] == page)
    return [dict(doc="Protocol", page=page, quote=text)]


def plan(data):
    changes = []
    tested = {}
    if data["feedback"].startswith("Post-test adjustments v1\n"):
        evidence_rows = json.loads(data["feedback"].split("\nTest results\n", 1)[1])["results"]
        tested = {row["id"]: row for row in evidence_rows}
    for item in data["items"]:
        if any(c["text"] == WRONG for c in item["criteria"]):
            if tested and item["id"] not in tested:
                continue
            edited = deepcopy(item)
            for c in edited["criteria"]:
                if c["text"] == WRONG:
                    c["text"] = FIX
            reason = "Accept the inclusive upper bound."
            if tested:
                result = tested[item["id"]]
                assert any(m["verdict"] == "fail" for m in result["marks"])
                assert "day 30 is included" in result["answer"]
                reason = f"Accept day 30 in the rubric. {item['id']} lost points for correctly including the last eligible day."
            changes.append(dict(op="edit_criteria", reason=reason, item=edited))
    if not any(q["prompt"] == COUNT for q in data["items"]):
        criteria = [
            dict(id="C01", text="Uses both limits, 26 and 30.", dimension="Inputs used", importance="Medium", checks=[]),
            dict(id="C02", text="Adds one for inclusive counting.", dimension="Method", importance="High", checks=[]),
            dict(id="C03", text="Reports five eligible days.", dimension="Calculated value", importance="High", checks=[]),
        ]
        added = dict(id="", label="Inclusive day count", element="Visit timing", prompt=COUNT,
                     kind="derivation_required", referenceAnswer="30 − 26 + 1 = 5 eligible days.",
                     rule="Both endpoints count.", evidence=evidence(data), criteria=criteria)
        reason = "Test a numerical consequence of the rule."
        if tested:
            reason = f"Ask for the number of eligible days. {next(iter(tested))} tested a boundary without requiring a calculation."
        changes.append(dict(op="add_item", reason=reason, item=added))
    return dict(changes=changes)


def study_set(data):
    drafts, missing = [], []
    for quota in data["quotas"]:
        topic = quota["element"]
        category, label, rule, prompt, reference = TOPICS[topic]
        available = prompt not in data["existing"]
        if available:
            idx = data["evidence"].index(rule)
            question = dict(label=label, prompt=prompt, kind="extraction_only",
                            element="Visit timing" if topic == "Others" else topic,
                            evidenceIndex=idx, criteria=[
                                dict(text="Reports the specified design rule.", importance="High", dimension=""),
                                dict(text="References the protocol page.", importance="Medium", dimension=""),
                            ])
            drafts.append(dict(title=label, category=category, scope="Fictional study.", exceptions="",
                               rule=rule, referenceAnswer=reference, question=question,
                               quotes=[dict(sourceIndex=idx, quote=rule)]))
        if quota["count"] > int(available):
            missing.append(dict(element=topic, reason="No further distinct rules in this fictional protocol."))
    return dict(drafts=drafts, missing=missing)


def answer(prompt):
    if prompt == COUNT:
        return "The closed window has 30 − 26 + 1 = 5 days (p. 1).", "print(30 - 26 + 1)"
    if "day 30" in prompt:
        return "Yes, day 30 is included (p. 1).", ""
    if "days 27 and 29" in prompt:
        return "Select day 29 because the distances tie and the later day wins (p. 2).", ""
    for i, row in enumerate(TOPICS.values(), 3):
        if prompt == row[3]:
            return f"{row[4]} (p. {i})", ""
    return "The fictional protocol does not establish this.", ""


def response(data, fields):
    if "topics" in fields:
        return dict(topics=[dict(id=f"D{i}", title=r[1], element=t, rule=r[2],
                                 depends=[], evidence=evidence(data, i))
                            for i, (t, r) in enumerate(TOPICS.items(), 3)])
    if "drafts" in fields:
        return study_set(data)
    if "changes" in fields:
        return plan(data)
    if "finding" in fields:
        return dict(finding="The rubric excludes a day that the protocol accepts.",
                    recommendation="Accept the upper boundary and regrade the same answer.", evidence=evidence(data))
    if "answers" in fields:
        q, = data["questions"]
        assert set(data) == {"instruction", "questions"} and set(q) == {"id", "prompt"}
        assert WRONG not in data["instruction"] and PENALTY not in data["instruction"]
        text, code = answer(q["prompt"])
        return dict(answers=[dict(id=q["id"], answer=text, code=code)])
    if "verdicts" in fields:
        return dict(verdicts=[dict(id=c["id"], verdict="fail" if c["text"] in (WRONG, PENALTY) or (
                                    c["dimension"] == "Calculated value" and "4 days" in q["answer"]
                                ) else "pass",
                                    rationale="Day 30 was included." if c["text"] == WRONG else
                                              "The statement generalizes to unrelated studies." if c["text"] == PENALTY
                                              else "Synthetic match.")
                              for q in data["questions"] for c in q["criteria"]])
    if "code" in fields:
        if "extracted_value" in fields:
            return dict(extracted_value="Day 30 is eligible.", code="print(30)")
        value = "5 days" if "r_stdout" in data["instruction"] else "4 days"
        return dict(inputs_used="Day 26 and day 30", method="Inclusive counting", calculated_value=value,
                    code="print(30 - 26 + 1)")
    raise ValueError("Unsupported fictional request.")


def provider(config, _system, content, schema, _limit):
    data = json.loads(content)
    value = response(data, schema["properties"])
    if config.model == "offline-fixture-b" and "answers" in value and data["questions"][0]["prompt"] == COUNT:
        value["answers"][0].update(answer="4 days", code="print(30 - 26)")
    return dict(model=config.model, inputTokens=100, outputTokens=20, value=value)


def fixture(storage, *, harbor=False, mixed=False):
    from backend.app import create_app

    app = create_app(storage=storage)
    def offline_provider(*args, **kwargs):
        reply = provider(*args, **kwargs)
        for entry in reply["value"].get("answers", []):
            if mixed and "day 30 is included" in entry["answer"]:
                entry["answer"] += " Every other study includes day 30 too."
        return reply

    app.state.ai.call = offline_provider if mixed else provider
    app.state.ai.ceiling = 100

    @app.middleware("http")
    async def offline(request, call_next):
        path = request.url.path
        if path == "/api/paper-fixture" and request.method == "GET":
            return JSONResponse({"offline": True, "trial": TRIAL, **({"mixed": True} if mixed else {})})
        if path.startswith(("/api/harbor", "/api/contribute", "/api/ai/plan")) or (
            not harbor and "/execution" in path and request.method == "POST"
        ):
            return JSONResponse({"detail": "External services and Docker are disabled in this fixture."}, 403)
        return await call_next(request)

    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("STUDIO_TEST_PORT", "8940")))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--harbor", action="store_true",
                      help="Allow confirmed isolated execution of the fixture's preset R scripts.")
    mode.add_argument("--mixed", action="store_true", help="Exercise the isolated scoring v2 installation.")
    args = parser.parse_args()
    port = args.port
    if args.mixed and port == 8765:
        parser.error("Use a disposable test port for the mixed scoring fixture.")
    with TemporaryDirectory(prefix="studio-paper-test-") as tmp, patch.dict(os.environ, {
        "STUDIO_DATA_DIR": tmp, "STUDIO_PAPERS": "1",
        **({"STUDIO_SCORING_V2": "1"} if args.mixed else {}),
        **{f"STUDIO_AI_{role}_MODEL": "offline-fixture" for role in ("AUTHOR", "ANSWER", "JUDGE")},
        "OPENAI_API_KEY": "dummy-local-only", "OPENAI_BASE_URL": "", "STUDIO_AI_BASE_URL": "",
        "STUDIO_AI_MODEL": "offline-fixture", "STUDIO_HF_AUTHOR": "", "STUDIO_HF_TOKEN": "",
    }), patch("backend.app.load_seed", lambda root: seed(root, mixed=args.mixed)):
        if args.mixed:
            from backend.scoring_policy import resolve
            assert resolve()[1]["scoringVersion"] == "2"
        print(f"http://127.0.0.1:{port}/#workflow?mode=paper&trial={TRIAL}", flush=True)
        uvicorn.run(fixture(Path(tmp), harbor=args.harbor, mixed=args.mixed),
                    host="127.0.0.1", port=port, access_log=False)
