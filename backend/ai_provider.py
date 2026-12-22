"""Synchronous structured model calls for Studio's trusted server configuration.

Only the server selects a provider and endpoint. There is one HTTP attempt per
call, with no redirects, tools, conversation state, environment proxies or logs.
The caller still validates each operation's domain-specific output schema.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import json
import re
from time import monotonic
from urllib.parse import urlsplit

import httpx

from .figure_input import user_content


OPENAI_BASE = "https://api.openai.com/v1"
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_SECONDS = 120
_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,199}")
_ENDPOINT = re.compile(
    r"https?://(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~-]+)*/?"
)
_INVALID = "The provider returned an invalid structured response. Check the model and output format."
_INCOMPLETE = "The model stopped before completing its answer. Shorten the request or raise the output limit."
_REFUSAL = "The model declined the request. Review the selected material before trying again."
_TIMEOUT = "The provider timed out. Check usage before retrying, as the request may have completed."


@dataclass(frozen=True, slots=True)
class Provider:
    kind: str
    base_url: str
    key: str = field(repr=False)
    model: str


class ProviderError(Exception):
    """A fixed safe diagnostic suitable for the local API."""

    def __init__(self, message: str, status: int):
        super().__init__(message)
        self.status = status


def _valid_url(url: str) -> bool:
    # Limit custom endpoints to the configured origin plus plain path segments.
    if not _ENDPOINT.fullmatch(url):
        return False
    try:
        parsed = urlsplit(url)
        if not parsed.hostname or parsed.port == 0:
            return False
        if parsed.scheme == "http" and parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
            return False
        return not set(parsed.path.split("/")).intersection({".", ".."})
    except ValueError:
        return False


def validate_provider(config: Provider, *, require_key: bool = True) -> None:
    if config.kind not in ("openai", "compatible"):
        raise ProviderError("Select a supported model provider.", 422)
    url = config.base_url
    if not isinstance(url, str) or len(url) > 512 or not _valid_url(url):
        raise ProviderError("Use an HTTPS provider URL or an HTTP loopback endpoint "
                            "without credentials or query parameters.", 422)
    if config.kind == "openai" and url.rstrip("/") != OPENAI_BASE:
        raise ProviderError("OpenAI requires the official Responses API endpoint.", 422)
    if not isinstance(config.model, str) or not _MODEL.fullmatch(config.model):
        raise ProviderError("Enter a valid model identifier of up to 200 characters.", 422)
    if not isinstance(config.key, str) or not re.fullmatch(r"[!-~]{0,4096}", config.key):
        raise ProviderError("The provider key contains invalid characters.", 422)
    if require_key and config.kind == "openai" and not config.key:
        raise ProviderError("Configure an OpenAI API key before running a request.", 401)


def _status_error(code: int) -> ProviderError:
    if code in (401, 403):
        return ProviderError("The provider denied access. Check the API key and model permissions.", code)
    if code in (408, 504):
        return ProviderError(_TIMEOUT, 504)
    if code == 429:
        return ProviderError("Provider rate or quota limit reached. Check usage and billing before retrying.", 429)
    if code in (400, 404, 413, 422):
        return ProviderError("The provider rejected the request. Check the endpoint, model, context limit and JSON schema support.", 422)
    if 300 <= code < 400:
        return ProviderError("Provider redirects are blocked. Configure the final endpoint directly.", 502)
    return ProviderError("The provider could not complete the request. Check service availability.", 502)


def _post(url: str, key: str, payload: dict, transport: httpx.BaseTransport | None) -> bytes:
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    if key:
        headers["Authorization"] = "Bearer " + key
    timeout = httpx.Timeout(connect=10, read=90, write=20, pool=5)
    deadline = monotonic() + MAX_SECONDS
    try:
        with httpx.Client(transport=transport, timeout=timeout, trust_env=False, follow_redirects=False) as client:
            with client.stream("POST", url, headers=headers, json=payload) as response:
                if response.status_code != 200:
                    raise _status_error(response.status_code)
                if response.headers.get("content-encoding", "identity").lower() != "identity":
                    raise ProviderError("Use an uncompressed JSON response from the provider.", 502)
                data = bytearray()
                for chunk in response.iter_bytes():
                    if monotonic() > deadline:
                        raise ProviderError(_TIMEOUT, 504)
                    if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                        raise ProviderError("The model response exceeded the 2 MiB limit. Request less output.", 502)
                    data.extend(chunk)
                return bytes(data)
    except httpx.TimeoutException:
        raise ProviderError(_TIMEOUT, 504) from None
    except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError, TypeError, RecursionError):
        raise ProviderError("Could not reach the configured provider. Check the endpoint and network.", 502) from None


def _object(pairs: list[tuple[str, object]]) -> dict:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def _decode(text: str) -> dict:
    value = json.loads(text, object_pairs_hook=_object)
    if not isinstance(value, dict):
        raise ValueError
    return value


def _response_text(reply: dict) -> str:
    if reply.get("status") == "incomplete":
        if (reply.get("incomplete_details") or {}).get("reason") == "content_filter":
            raise ProviderError(_REFUSAL, 422)
        raise ProviderError(_INCOMPLETE, 422)
    if reply.get("status") != "completed" or reply.get("error"):
        raise ProviderError("The Responses API did not return a completed result.", 502)
    messages = [item for item in reply["output"] if item["type"] != "reasoning"]
    if len(messages) != 1 or messages[0]["type"] != "message":
        raise ValueError
    message = messages[0]
    if message.get("role", "assistant") != "assistant" or message.get("status", "completed") != "completed":
        raise ValueError
    parts = message["content"]
    if any(part["type"] == "refusal" for part in parts):
        raise ProviderError(_REFUSAL, 422)
    if any(part["type"] != "output_text" for part in parts):
        raise ValueError
    return "".join(part["text"] for part in parts)


def _chat_text(reply: dict) -> str:
    if reply.get("error") or len(reply["choices"]) != 1:
        raise ValueError
    choice = reply["choices"][0]
    message = choice["message"]
    if choice.get("finish_reason") == "content_filter" or message.get("refusal"):
        raise ProviderError(_REFUSAL, 422)
    if choice.get("finish_reason") == "length":
        raise ProviderError(_INCOMPLETE, 422)
    if (choice.get("finish_reason") != "stop" or message.get("role", "assistant") != "assistant"
            or message.get("tool_calls") or message.get("function_call")):
        raise ValueError
    return message["content"]


def _tokens(value: object) -> int | None:
    return value if type(value) is int and 0 <= value <= 2**31 - 1 else None


def complete(config: Provider, system: str, content: str | dict, schema: dict, max_tokens: int, *,
             transport: httpx.BaseTransport | None = None) -> dict:
    """Make exactly one provider request and return a parsed JSON object plus usage."""
    validate_provider(config)
    if type(max_tokens) is not int or not 1 <= max_tokens <= 32768:
        raise ProviderError("The output limit must be between 1 and 32768 tokens.", 422)
    fmt = {"name": "studio_result", "strict": True, "schema": schema}
    official = config.kind == "openai"
    if official:
        url = OPENAI_BASE + "/responses"
        payload = {
            "model": config.model, "instructions": system,
            "input": content if isinstance(content, str) else [{"role": "user", "content": user_content(content)}],
            "max_output_tokens": max_tokens, "store": False,
            "text": {"format": {"type": "json_schema", **fmt}},
        }
    else:
        url = config.base_url.rstrip("/") + "/chat/completions"
        payload = {
            "model": config.model, "max_tokens": max_tokens,
            "messages": [{"role": "system", "content": system},
                         {"role": "user", "content": user_content(content, chat=True)}],
            "response_format": {"type": "json_schema", "json_schema": fmt},
        }
    raw = _post(url, config.key, payload, transport)
    try:
        reply = _decode(raw.decode("utf-8"))
        model = reply.get("model", config.model)
        if not _MODEL.fullmatch(model):
            raise ValueError
        value = _decode(_response_text(reply) if official else _chat_text(reply))
        usage = reply.get("usage") or {}
        result = {
            "value": value,
            "inputTokens": _tokens(usage.get("input_tokens" if official else "prompt_tokens")),
            "outputTokens": _tokens(usage.get("output_tokens" if official else "completion_tokens")),
            "model": model,
        }
        # Never persist a key echoed by a misconfigured endpoint. Validate the
        # returned JSON for non-finite numbers and unpaired Unicode surrogates.
        serialized = json.dumps(value, ensure_ascii=False, allow_nan=False)
        serialized.encode("utf-8")
        if config.key and (config.key in model or json.dumps(config.key)[1:-1] in serialized):
            raise ValueError
        return result
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
        raise ProviderError(_INVALID, 502) from None
