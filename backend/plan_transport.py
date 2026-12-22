"""OpenAI ChatGPT plan transport. The token is never sent to a custom host.

See https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
Only an explicit response.completed event is a successful inference.
"""
from __future__ import annotations

import json
import re
from time import monotonic

import httpx

from .figure_input import user_content

from .ai_provider import (MAX_RESPONSE_BYTES, MAX_SECONDS, OPENAI_BASE, ProviderError,
                          _MODEL, _decode, _response_text, _tokens)

# SSE includes per-token frames and repeated snapshots of the same result.
MAX_STREAM_BYTES = 8 * 1024 * 1024
# A full protocol plus a derivation can take several minutes even while the
# model is continuously streaming. Keep the per-read and size limits intact.
SOLVER_STREAM_SECONDS = 300
_INVALID = "ChatGPT returned an unexpected response. Check the model and structured output support."
_INTERRUPTED = "The ChatGPT stream ended before completion. Check usage before trying again."
_LIMIT = "A ChatGPT usage limit was reached. Open Manage usage to check the app and plan limits."
_DENIED = "Check the selected ChatGPT account and its permission to use the plan."
_POLICY = "The selected ChatGPT account, workspace or policy does not allow this request."
_UNAVAILABLE = "ChatGPT plan access is temporarily unavailable. Try again later."
_UNSUPPORTED = "This ChatGPT model or feature is unavailable for this request. Check structured output support."
_ERRORS = {
    "subscription_sharing_user_not_eligible": (403, _POLICY),
    "subscription_sharing_usage_limit_exceeded": (429, _LIMIT),
    "subscription_sharing_usage_unavailable": (503, _UNAVAILABLE),
    "subscription_sharing_unsupported_capability": (400, _UNSUPPORTED),
    "subscription_sharing_route_not_supported": (403, _POLICY),
    "subscription_sharing_invalid_user": (401, _DENIED),
    "subscription_sharing_user_unavailable": (503, _UNAVAILABLE),
    "chatpass_v2_scope_not_authorized": (403, _DENIED),
    "chatpass_v2_invalid_authorization_context": (403, _DENIED),
    "context_length_exceeded": (400, "The input exceeds the selected model’s context. Shorten the request."),
}


def _failure(response, token, body):
    """Keep diagnostics separate from the safe user message. Never copy remote prose."""
    status = response.status_code
    detail = body.get("error")
    obj = detail if isinstance(detail, dict) else body
    code = obj.get("code")
    code = code if isinstance(code, str) and code in _ERRORS else None
    fallback = {400: _UNSUPPORTED, 401: _DENIED, 403: _POLICY, 429: _LIMIT, 503: _UNAVAILABLE}
    default = (status if 400 <= status < 600 else 502,
               fallback.get(status, "ChatGPT could not complete the request. Check usage before retrying."))
    local_status, message = _ERRORS.get(code, default)
    error = ProviderError(message, local_status)
    error.code = code
    error.http_status = status
    error.shape = "error" if detail else "detail" if "detail" in body else "code" if code else "unknown"
    param = obj.get("param")
    request_id = response.headers.get("x-request-id", "")
    error.param = (param if isinstance(param, str) and re.fullmatch(r"[\w.\[\]-]{1,100}", param)
                   and token not in param else None)
    error.request_id = (request_id if re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", request_id)
                        and token not in request_id else None)
    return error


def _chunks(response, limit, deadline):
    for chunk in response.iter_bytes():
        if monotonic() > deadline:
            raise ProviderError("The ChatGPT request timed out. Check usage before retrying.", 504)
        limit -= len(chunk)
        if limit < 0:
            raise ProviderError("The ChatGPT response exceeded the local size limit.", 502)
        yield chunk


def _events(chunks):
    # Work in bytes so UTF-8, lines and records may all cross HTTP chunk boundaries.
    buffer = bytearray()
    data = []
    for chunk in chunks:
        buffer.extend(chunk)
        start = 0
        while (end := buffer.find(b"\n", start)) != -1:
            line = buffer[start:end].removesuffix(b"\r")
            start = end + 1
            if line.startswith(b"data:"):
                data.append(line[5:].removeprefix(b" "))
            elif not line and data:
                raw = b"\n".join(data)
                data.clear()
                if raw == b"[DONE]":
                    return
                yield _decode(raw.decode("utf-8"))
        del buffer[:start]


def _valid_model(slug, token):
    return (isinstance(slug, str) and _MODEL.fullmatch(slug) and token not in slug
            and not slug.lower().startswith(("sk-", "sk_", "bearer")))


def _catalog(raw, token):
    rows = _decode(raw.decode("utf-8"))["models"]
    if not isinstance(rows, list):
        raise ValueError
    result, seen = [], set()
    for row in rows:
        if not isinstance(row, dict) or row.get("visibility") != "list":
            continue
        slug = row.get("slug")
        if not _valid_model(slug, token) or slug in seen:
            continue
        name = row.get("display_name") or slug
        if not isinstance(name, str) or not name.isprintable() or len(name) > 200 or token in name:
            continue
        seen.add(slug)
        result.append({"slug": slug, "display_name": name.strip() or slug})
    return result


def _stream(response, token, deadline):
    deltas = []
    created_model = None
    for event in _events(_chunks(response, MAX_STREAM_BYTES, deadline)):
        kind = event["type"]
        if kind == "response.created":
            created_model = (event.get("response") or {}).get("model")
        if kind in ("response.failed", "error"):
            raise _failure(response, token, event.get("response") or event)
        if kind == "response.incomplete":
            raise ProviderError("ChatGPT returned an incomplete answer. Shorten the request.", 422)
        if kind in ("response.refusal.delta", "response.refusal.done"):
            raise ProviderError("ChatGPT declined the request. Review the selected material.", 422)
        if kind == "response.output_text.delta":
            deltas.append(event["delta"])
        if kind != "response.completed":
            continue
        reply = event["response"]
        if reply.get("error"):
            raise _failure(response, token, reply)
        # A request alias cannot serve as evidence of which model actually ran.
        actual = reply.get("model", created_model)
        if not _valid_model(actual, token) or reply.get("status", "completed") != "completed":
            raise ValueError
        # Prefer the completed snapshot. If only deltas were provided, parse them
        # after completion, never while the server could still send a failure.
        text = _response_text(reply) if "output" in reply else "".join(deltas)
        if len(text.encode("utf-8")) > MAX_RESPONSE_BYTES:
            raise ProviderError("The ChatGPT answer exceeded the local size limit.", 502)
        value = _decode(text)
        encoded = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
        if token.encode() in encoded:
            raise ValueError
        usage = reply.get("usage") or {}
        return {"value": value, "model": actual, "inputTokens": _tokens(usage.get("input_tokens")),
                "outputTokens": _tokens(usage.get("output_tokens"))}
    raise ProviderError(_INTERRUPTED, 502)


def _request(token, payload, transport, *, solver=False):
    if (not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9._~+/-]{1,32768}=*", token)
            or token.lower().startswith(("sk-", "sk_"))):
        raise ProviderError(_DENIED, 401)
    streaming = payload is not None
    method, path = ("POST", "/responses") if streaming else ("GET", "/models")
    headers = {"Authorization": "Bearer " + token, "Accept-Encoding": "identity",
               "Accept": "text/event-stream" if streaming else "application/json"}
    timeout = httpx.Timeout(connect=10, read=90 if streaming else 20, write=20, pool=5)
    deadline = monotonic() + (SOLVER_STREAM_SECONDS if streaming and solver else MAX_SECONDS)
    try:
        with httpx.Client(transport=transport, timeout=timeout, follow_redirects=False, trust_env=False) as client:
            with client.stream(method, OPENAI_BASE + path, json=payload, headers=headers) as response:
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise ProviderError(_INVALID, 502)
                if response.status_code != 200:
                    try:
                        body = _decode(b"".join(_chunks(response, 65536, deadline)).decode("utf-8"))
                    except (ValueError, RecursionError):
                        body = {}
                    raise _failure(response, token, body)
                if streaming:
                    return _stream(response, token, deadline)
                return _catalog(b"".join(_chunks(response, MAX_RESPONSE_BYTES, deadline)), token)
    except httpx.TimeoutException:
        raise ProviderError("The ChatGPT request timed out. Check usage before retrying.", 504) from None
    except (httpx.HTTPError, OSError):
        raise ProviderError("Could not reach ChatGPT. Check the connection and usage before retrying.", 502) from None
    except (ValueError, TypeError, KeyError, IndexError, RecursionError, AttributeError):
        raise ProviderError(_INVALID, 502) from None


def list_models(token: str, *, transport: httpx.BaseTransport | None = None) -> list[dict]:
    """Return eligible models in the selected account's catalog order."""
    return _request(token, None, transport)


def complete(token: str, model: str, system: str, content: str | dict, schema: dict, *,
             transport: httpx.BaseTransport | None = None, solver: bool = False) -> dict:
    """Use only the supplied ChatGPT grant. Neither fallback nor retries are allowed."""
    if not isinstance(token, str) or not _valid_model(model, token):
        raise ProviderError("Select a model from the ChatGPT catalog.", 422)
    payload = {
        "model": model, "instructions": system, "input": [{"role": "user", "content": user_content(content)}],
        "store": False, "stream": True,
        "text": {"format": {"type": "json_schema", "name": "studio_result",
                            "strict": True, "schema": schema}},
    }
    return _request(token, payload, transport, solver=solver)
