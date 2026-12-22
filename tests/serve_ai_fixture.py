"""Isolated browser QA. Only synthetic responses, in-memory HTTP transport, disposable workspace."""
from functools import partial
import json
import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

import httpx
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend import ai_provider
from backend.app import create_app


def compose(data):
    if "fixture:missing" in data["text"]:
        return dict(missing="Add the source passage covering safety analysis.", drafts=[])
    quotes = [dict(sourceIndex=i, quote=excerpt.strip()[:240])
              for i, excerpt in enumerate(data["evidence"][:3])]
    question = dict(
        label="Synthetic example", kind="extraction_only", element="Analysis populations",
        prompt="For this fictional study, which group is used in each analysis? Cite the source.",
        evidenceIndex=0,
        criteria=[
            dict(text="Identifies the group used for efficacy.", importance="High", dimension=""),
            dict(text="Identifies the group used for safety.", importance="High", dimension=""),
            dict(text="Cites the supporting passage.", importance="Medium", dimension=""),
        ],
    )
    return dict(missing="", drafts=[dict(
        title="Fixture · Analysis groups", category="Analysis populations",
        rule="Assign each participant to the group defined by the synthetic protocol.",
        scope="Fictional participants in a local browser test.", exceptions="",
        referenceAnswer="In this fictional example, use group A for efficacy and group B for safety.",
        quotes=quotes, question=question,
    )])


def match(data):
    assert set(data) == {"draft", "candidates"}
    request = data["draft"]["prompt"]
    fields = {"title", "rule", "scope", "exceptions", "evidence"}
    assert set(data["draft"]) == fields | {"prompt"}
    assert all(set(item) == fields | {"prompts"} for item in data["candidates"])
    result = dict(kind="existing", confidence="strong", indices=[0],
                  reason="The same statistical rule applies in this synthetic case.", duplicates=[])
    if "fixture:multiple" in request:
        result.update(kind="multiple", indices=[0, 1], reason="This synthetic case needs both rules.")
    elif "fixture:extend" in request:
        result.update(kind="extend", reason="The rule needs an additional boundary case.")
    elif "fixture:new" in request:
        result.update(kind="new", indices=[], reason="This synthetic task has a new decision target.")
    if "fixture:duplicate" in request:
        result.update(duplicates=[dict(candidateIndex=0, promptIndex=0,
                                       reason="This synthetic question closely repeats an earlier one.")])
    return result


def respond(request):
    body = json.loads(request.content)
    assert body["store"] is False
    data = json.loads(body["input"])
    if "mode" in data:
        value = compose(data)
    elif "candidates" in data:
        value = match(data)
    elif "passage" in data:
        quote = data["passage"].split(". ")[0]
        value = dict(title="Fixture · Primary analysis", category="Endpoints", rule=quote,
                     scope="Primary analysis using the supplied passage.", exceptions="", quote=quote)
    elif "evidence" in data:
        value = {"questions": [
            dict(label=f"Fixture item {i+1}", kind="extraction_only", element="Others",
                 prompt=f"Identify the primary rule in synthetic example {i+1}.",
                 evidenceIndex=0, criteria=[dict(text=f"States the specific source rule for case {i+1}.",
                                                importance="High", dimension=""),
                                            dict(text="Explains the effect of the changed condition.",
                                                 importance="High", dimension="")])
            for i in range(data["count"])]}
    elif "instruction" in data:
        assert set(data) == {"instruction", "questions"}
        assert all(set(q) == {"id", "prompt"} for q in data["questions"])
        value = {"answers": [
            dict(id=q["id"], answer="Offline fixture response for " + q["id"], code="60 - 0" if i else "")
            for i,q in enumerate(data["questions"])]}
    else:
        rows = [c for q in data["questions"] for c in q["criteria"]]
        value = {"verdicts": [dict(id=c["id"], verdict="pass" if i else "unclear",
                                rationale="Fixture verdict for the browser test.") for i,c in enumerate(rows)]}
    return httpx.Response(200, json={"model": "offline-fixture", "status":"completed",
        "usage":{"input_tokens":111,"output_tokens":22},
        "output":[{"type":"message","role":"assistant","content":[
            {"type":"output_text","text":json.dumps(value)}]}]})


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="studio-qa-") as tmp, patch.dict(os.environ,
        {"OPENAI_API_KEY":"test-only-transport-no-network", "OPENAI_BASE_URL":"",
         "STUDIO_AI_BASE_URL":"","STUDIO_AI_MODEL":"offline-fixture"}):
        app = create_app(storage=Path(tmp))
        app.state.ai.call = partial(ai_provider.complete, transport=httpx.MockTransport(respond))
        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("STUDIO_TEST_PORT", "8767")), access_log=False)
