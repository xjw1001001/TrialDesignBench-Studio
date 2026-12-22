"""Synchronous, human-approved calls and explicit handoffs between authoring steps."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import json
from typing import Literal

from .contracts import prepare, validate_result


@dataclass(frozen=True, slots=True)
class Preview:
    """Immutable outbound messages. Avoid printing private data in repr or logs."""

    operation: str
    system: str = field(repr=False)
    content: str = field(repr=False)
    schema_json: str = field(repr=False)


Complete = Callable[[Preview], dict]


def invoke(operation: str, payload: dict, *, approve: Callable[[Preview], bool], complete: Complete) -> dict:
    """Prepare a single step, get explicit consent, call the provider and validate its reply."""
    system, content, schema = prepare(operation, payload)
    preview = Preview(operation, system, content, json.dumps(schema, ensure_ascii=False))
    if approve(preview) is not True:
        raise PermissionError("The request was not approved.")
    try:
        reply = complete(preview)
    except Exception:
        # Provider errors can contain credentials, user data or raw model replies.
        raise RuntimeError("The model request failed. Check usage before retrying.") from None
    # The original payload might have changed while the host waited for approval.
    return validate_result(operation, json.loads(content), reply)


def _unique_object(pairs: list[tuple[str, object]]) -> dict:
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate key in provider output.")
    return obj


def chat_completions(create: Callable, *, model: str, max_tokens: int = 4096) -> Complete:
    """Adapt a caller-provided chat.completions.create method. The host configures the client."""
    if not callable(create) or not isinstance(model, str) or not model.strip():
        raise ValueError("Specify a chat completion method and model.")
    if type(max_tokens) is not int or max_tokens < 1:
        raise ValueError("Set a positive token limit.")

    def complete(preview: Preview) -> dict:
        reply = create(
            model=model,
            max_tokens=max_tokens,
            messages=[
                {"role": "system", "content": preview.system},
                {"role": "user", "content": preview.content},
            ],
            response_format={
                "type": "json_schema",
                "json_schema": {"name": preview.operation, "strict": True, "schema": json.loads(preview.schema_json)},
            },
        )
        choice, = reply.choices
        message = choice.message
        if (choice.finish_reason != "stop" or message.role != "assistant"
                or getattr(message, "refusal", None) or getattr(message, "tool_calls", None)
                or getattr(message, "function_call", None) or not isinstance(message.content, str)):
            raise ValueError("Expected one complete assistant response.")
        return json.loads(message.content, object_pairs_hook=_unique_object)

    return complete


def compose_input(search: dict, selection: dict, *, text: str, mode: Literal["idea", "paste"] = "idea") -> dict:
    """Turn a human-selected subset of verified quotations into a new compose request."""
    selected = validate_result("evidence", search, selection)["citations"]
    if not selected:
        raise ValueError("Select protocol support before drafting.")
    payload = {"text": text, "mode": mode, "evidence": [c["quote"] for c in selected]}
    payload["difficulty"] = "standard" if mode == "paste" else search.get("difficulty", "hard")
    prepare("compose", payload)
    return payload


def critic_input(composition: dict, draft: dict) -> dict:
    """Hand off an approved draft to the critic with only the fields required for review."""
    items = validate_result("compose", composition, draft)["drafts"]
    if not items:
        raise ValueError("Resolve missing evidence before requesting critique.")
    item = items[0]
    question = item["question"]
    payload = {
        "difficulty": composition.get("difficulty", "standard" if composition["mode"] == "paste" else "hard"),
        "prompt": question["prompt"],
        "kind": question["kind"],
        "rule": item["rule"],
        "criteria": [{**criterion, "scoring": "Add"} for criterion in question["criteria"]],
        "evidence": [c["quote"] for c in item["quotes"]],
    }
    prepare("critic", payload)
    return payload
