"""Temporary SQLite and mock transport for guided_smoke.cjs and study_set_smoke.cjs."""
from functools import partial
import json
import os
from pathlib import Path
import tempfile
from unittest.mock import patch

import httpx
import uvicorn

from serve_ai_fixture import ai_provider, create_app, respond
from scripts.dev import synthetic_workspace
from backend_critic import RESULT


def guided_response(request):
    data = json.loads(json.loads(request.content)["input"])
    if set(data) - {"difficulty"} == {"quotas", "evidence", "existing"}:
        # Reuse the offline protocol and both authoring formats from the API test.
        from backend_study_set import FIRST, SECOND, PAGES

        assert data["quotas"] == [
            dict(element=FIRST["question"]["element"], count=1),
            dict(element=SECOND["question"]["element"], count=1),
            dict(element="Others", count=2),
        ]
        assert data["evidence"] == PAGES and not data["existing"]
        first = FIRST
        if data.get("difficulty") == "hard":
            first = dict(FIRST, question=dict(FIRST["question"], criteria=[
                *FIRST["question"]["criteria"],
                dict(text="Distinguishes the assessment date from group enrollment.", importance="High", dimension=""),
            ]))
        result = dict(drafts=[first, SECOND],
                      missing=[dict(element="Others", reason="No other prespecified rule.")])
    elif "query" in data:
        result = dict(citations=[dict(sourceIndex=0, quote=data["evidence"][0])], missing="")
    elif "topic" in data:
        result = dict(reply="The groups differ across analyses.", question="What should be tested?",
                      choices=["Use both analysis groups", "Focus on safety"], recommended=0,
                      citations=[dict(sourceIndex=0, quote=data["evidence"][0])])
    elif "prompts" in data and "settled" in data:
        result = dict(findings=[], gaps=[])
    elif "criteria" in data:
        result = dict(findings=[dict(RESULT["findings"][0], sourceIndex=0, quote=data["evidence"][0])],
                      challenges=RESULT["challenges"])
    else:
        reply = respond(request)
        return httpx.Response(200, json={**reply.json(), "model": json.loads(request.content)["model"]})
    return httpx.Response(200, json={"model": "offline-fixture", "status": "completed",
        "usage": {"input_tokens": 111, "output_tokens": 22},
        "output": [{"type": "message", "role": "assistant", "content": [
            {"type": "output_text", "text": json.dumps(result)}]}]})


def seed(_root):
    data = synthetic_workspace()
    data["practice"] = True
    data["trials"][0]["doi"] = "10.1000/fictional"
    data["trials"][0]["sections"].append(
        dict(id="groups", section="3", page="3", title="Analysis groups",
             text="For synthetic analysis groups, use group A for efficacy and group B for safety."))
    return data


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="guided-qa-") as tmp, patch.dict(os.environ, {
        "OPENAI_API_KEY": "test-only-transport-no-network", "OPENAI_BASE_URL": "",
        "STUDIO_AI_BASE_URL": "", "STUDIO_AI_MODEL": "offline-fixture",
        **{f"STUDIO_AI_{role}_MODEL": "offline-fixture" for role in ("AUTHOR", "ANSWER", "JUDGE")},
        "STUDIO_HF_AUTHOR": "", "STUDIO_HF_TOKEN": ""
    }), patch("backend.app.load_seed", seed):
        app = create_app(storage=Path(tmp))
        app.state.ai.call = partial(ai_provider.complete, transport=httpx.MockTransport(guided_response))
        app.state.ai.ceiling = 20  # Synthetic calls only, including the 5- and 3-reviewer panels.
        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("STUDIO_TEST_PORT", "8789")), access_log=False)
