"""Adapter for the portable browser solver, using only public fields and fixed instructions."""

import json
import re
from pathlib import Path

_PACKAGE = Path(__file__).resolve().parents[1] / "packages/tdb-solver"
RECIPE = json.loads((_PACKAGE / "stages.json").read_text(encoding="utf-8"))
LEGACY = json.loads((_PACKAGE / "stages-v1.json").read_text(encoding="utf-8"))
RECIPES = {recipe["version"]: recipe for recipe in (LEGACY, RECIPE)}
STEPS = {step["stage"]: step for step in RECIPE["steps"]}


class SolverReplyError(ValueError):
    """Safe validation detail, containing only fixed field names and reason codes."""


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
        and set(payload) in ({"stage", "content"}, {"stage", "content", "version"})
        and isinstance(payload.get("version", RECIPE["version"]), str)
        and payload.get("version", RECIPE["version"]) in RECIPES
        and isinstance(payload["stage"], str)
        and (payload["stage"] in STEPS or payload["stage"] == "single")
        and text(payload["content"], 800000 if payload["stage"] == "single" else 160000)
    )
    try:
        data = json.loads(payload["content"])
    except (ValueError, RecursionError):
        raise ValueError("Malformed solver request.") from None
    single = payload["stage"] == "single"
    recipe = RECIPES[payload.get("version", RECIPE["version"])]
    require(not single or recipe is RECIPE)
    name = "final" if single else payload["stage"]
    step = next(s for s in recipe["steps"] if s["stage"] == name)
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
    if recipe is RECIPE:
        for field, spec in schema["properties"].items():
            spec["description"] = recipe["descriptions"][field]
    if single:
        system = "\n".join([recipe["system"], recipe["single"]])
    else:
        system = "\n".join(
            [recipe["system"], step["prompt"]] + ([] if step["fields"] else [recipe["solution"]])
        )
    return system, json.dumps(data, ensure_ascii=False, separators=(",", ":")), schema


# Match JavaScript String.trim and the question-only fallback in index.js.
_SPACE = "\t\n\v\f\r \u00a0\u1680\u2028\u2029\u202f\u205f\u3000\ufeff" + "".join(
    chr(i) for i in range(0x2000, 0x200B)
)
_SEPARATOR = re.compile("[" + re.escape(_SPACE + ".,;:!?()[]{}<>/，。；：！？、（）") + "]+")
# Reject a known silent placeholder. Only the isolated verifier can check real output.
_SILENT_LINE = re.compile(r"\s*(?:invisible\s*\(\s*NULL\s*\)\s*;?\s*)?(?:#.*)?")


def _fallback(stage, field, question):
    if stage == "plan":
        prompt = question["question"].strip(_SPACE)
        if field == "requirements":
            return prompt[:1000].strip(_SPACE)
        words = dict.fromkeys(word[:64] for word in _SEPARATOR.split(prompt) if word)
        return ", ".join(list(words)[:12])
    if stage == "method" and field == "formulas" and question["question_type"] == "extraction_only":
        return RECIPE["extractionFormula"]
    return ""


def validate_solver(payload, value):
    _, _, schema = prepare_solver(payload)
    stage = payload["stage"]
    modern = payload.get("version", RECIPE["version"]) == RECIPE["version"]
    question = None if stage == "single" else json.loads(payload["content"])["question"]
    names = schema["required"]
    if not isinstance(value, dict) or set(value) != set(names):
        raise SolverReplyError(f"{stage} requires exactly {', '.join(names)}.")
    checked = {}
    for field in names:
        part = value[field]
        label = f"{stage}.{field}"
        limit = 16_000 if field == "code" else 5_000
        if not isinstance(part, str):
            raise SolverReplyError(f"{label} must be a string.")
        if "\0" in part:
            raise SolverReplyError(f"{label} contains an invalid character.")
        if len(part) > limit:
            raise SolverReplyError(f"{label} exceeds {limit:,} characters.")
        if not part.strip(_SPACE):
            part = _fallback(stage, field, question) if modern else ""
            if not part:
                raise SolverReplyError(f"{label} is blank.")
        if modern and field == "code":
            script = part.strip(_SPACE)
            if (script.lower() in {"none", "n/a", "not applicable", "null", "output.r", "/app/output.r"}
                    or script.startswith("```")
                    or all(_SILENT_LINE.fullmatch(line) for line in script.splitlines())):
                raise SolverReplyError(f"{label} must contain plain R statements.")
        checked[field] = part
    return checked
