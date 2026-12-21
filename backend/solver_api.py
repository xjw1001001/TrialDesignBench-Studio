"""Adapter for the portable browser solver, using only public fields and fixed instructions."""

import json
import re
from pathlib import Path

RECIPE = json.loads(
    (Path(__file__).resolve().parents[1] / "packages/tdb-solver/stages.json").read_text(encoding="utf-8")
)
STEPS = {step["stage"]: step for step in RECIPE["steps"]}


def require(ok):
    if not ok:
        raise ValueError("Check the fixed workflow stage, public fields and response format.")


def text(value, limit=5000):
    return isinstance(value, str) and 0 < len(value) <= limit and value.strip() and "\0" not in value


def fields(step, kind):
    return step["fields"] or RECIPE["extraction" if kind == "extraction_only" else "derivation"]


def validate_fields(name, kind, value):
    require(
        isinstance(value, dict)
        and set(value) == set(fields(STEPS[name], kind))
        and all(text(v, 16000 if k == "code" else 5000) for k, v in value.items())
    )
    return value


def public_question(data):
    q = data["question"]
    require(
        isinstance(q, dict)
        and set(q) == {"id", "design_element", "question", "question_type", "output"}
        and text(q["id"], 5)
        and re.fullmatch("P-[0-9]{3}", q["id"])
        and q["id"] != "P-000"
        and text(q["question"], 16000)
        and text(q["design_element"], 200)
    )
    kind = q["question_type"]
    require(kind in ("derivation_required", "extraction_only"))
    empty = (
        {"extracted_value": None}
        if kind == "extraction_only"
        else {"dimensions": {"inputs_used": None, "method": None, "calculated_value": None}}
    )
    require(q["output"] == empty)
    return kind


def single_question(data):
    """Read the empty public skeleton from a Harbor packet, without any grading context."""
    require(isinstance(data, dict) and set(data) in ({"instruction"}, {"instruction", "skillText"}))
    require(text(data["instruction"], 600000) and ("skillText" not in data or text(data["skillText"], 100000)))
    _, marker, rest = data["instruction"].partition("## Evaluation question\n")
    require(marker and "## Input document\n" in rest)
    try:
        form, end = json.JSONDecoder().raw_decode(rest.lstrip())
    except (ValueError, RecursionError):
        raise ValueError("Malformed public question.") from None
    output, _, document = rest.lstrip()[end:].partition("\n\n## Input document\n")
    require(output.startswith(("\n\n## Required output files\n", "\n\n## Output\n")) and document.strip())
    require(isinstance(form, dict) and set(form) == {"prompt"} and isinstance(form["prompt"], list)
            and len(form["prompt"]) == 1)
    return public_question({"question": form["prompt"][0]})


def prepare_solver(payload):
    require(
        isinstance(payload, dict)
        and set(payload) == {"stage", "content"}
        and isinstance(payload["stage"], str)
        and (payload["stage"] in STEPS or payload["stage"] == "single")
        and text(payload["content"], 800000 if payload["stage"] == "single" else 160000)
    )
    try:
        data = json.loads(payload["content"])
    except (ValueError, RecursionError):
        raise ValueError("Malformed solver request.") from None
    single = payload["stage"] == "single"
    step = STEPS["final" if single else payload["stage"]]
    if single:
        kind = single_question(data)
    else:
        require(isinstance(data, dict) and set(data) == set(step["input"]))
        kind = public_question(data)
    for key, value in (() if single else data.items()):
        if key == "source":
            require(
                isinstance(value, list)
                and 1 <= len(value) <= 45
                and all(
                    isinstance(p, dict)
                    and set(p) == {"page", "text"}
                    and text(p["text"], 6400)
                    and type(p["page"]) is int
                    and 1 <= p["page"] <= 800
                    for p in value
                )
            )
        elif key != "question":
            validate_fields(key, kind, value)
    names = fields(step, kind)
    schema = {
        "type": "object",
        "properties": {k: {"type": "string"} for k in names},
        "required": names,
        "additionalProperties": False,
    }
    system = "\n".join(
        [RECIPE["system"], step["prompt"]] + ([] if step["fields"] else [RECIPE["solution"]])
    )
    if single:
        system = (RECIPE["system"] + " Solve the public task in instruction. Apply skillText if present. "
                  "Return only the answer fields in the schema, including the complete base R script "
                  "in code. The client supplies the request hash and wraps the fields for external delivery.")
    return system, json.dumps(data, ensure_ascii=False, separators=(",", ":")), schema


def validate_solver(payload, value):
    prepare_solver(payload)
    if payload["stage"] == "single":
        return validate_fields("final", single_question(json.loads(payload["content"])), value)
    return validate_fields(
        payload["stage"], json.loads(payload["content"])["question"]["question_type"], value
    )
