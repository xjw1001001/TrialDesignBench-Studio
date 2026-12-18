"""Offline browser check with an isolated profile and synthetic ChatGPT plan."""
import json
from pathlib import Path
import sys
import tempfile
import time
from urllib.parse import urlsplit, parse_qs
from unittest.mock import Mock, patch

import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.app import create_app


def answer(token, model, system, content, schema):
    assert token == "offline-fixture" and model.startswith("offline-")
    quote = json.loads(content)["passage"]
    return dict(value=dict(title="Fixture", scope="Primary analysis", rule=quote, quote=quote,
                           category="Other", exceptions=""),
                inputTokens=12, outputTokens=4, model=model)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="plan-qa-") as tmp, patch.dict("os.environ", {
            "OPENAI_API_KEY": "", "STUDIO_AI_API_KEY": "", "STUDIO_AI_BASE_URL": ""}):
        app = create_app(storage=Path(tmp))
        ai = app.state.ai
        ai.call = Mock(side_effect=AssertionError("No fallback"))
        p = ai.plan
        p.auth = Mock()
        p.auth.exchange.return_value = dict(sub="demo", email="fixture@example.invalid",
            access_token="offline-fixture", refresh_token="offline-refresh", expires_at=time.time()+3600,
            scopes=["resource.invoke", "chatgpt.tokens.use.direct"])
        p.auth.revoke.return_value = True
        p.catalog = lambda token: [dict(slug="offline-"+x, display_name="Offline test "+x) for x in ("A", "B")]
        p.call = answer
        callback = "http://127.0.0.1:8767/auth/callback"
        url, browser = p.begin("", callback)
        q = parse_qs(urlsplit(url).query)
        assert ai.finish_login(dict(client_id="oaiapp_test", code="only-test", state=q["state"][0]),
                               browser, callback)
        assert p.ready
        uvicorn.run(app, host="127.0.0.1", port=8767, access_log=False)
