"""Frozen, single-question review editions. No dependency on Studio's scorer."""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import unicodedata
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$")
]
Kind = Literal["Add", "Deduct"]
Verdict = Literal["pass", "fail", "clarify"]
FIELDS = ("inputs_used", "method", "calculated_value")
DIMENSIONS = ("Inputs used", "Method", "Calculated value")


def now():
    return datetime.now(UTC).isoformat()


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


def template(prompt):
    text = unicodedata.normalize("NFKC", prompt).casefold()
    return re.sub(r"[\W_]+", "", re.sub(r"\d+(?:\.\d+)?", "#", text))


def check(condition, message):
    if not condition:
        raise ValueError(message)


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Criterion(Model):
    id: Name
    dimension: Literal["Inputs used", "Method", "Calculated value", ""]
    scoring: Kind
    importance: Literal["High", "Medium", "Low"]
    text: Text
    evidence: Text
    basis: Literal[
        "Explicit", "Derivable", "Assumption-dependent", "Underdetermined", "External knowledge"
    ]


class Variant(Model):
    description: Text
    field: Literal["extracted_value", "inputs_used", "method", "calculated_value", "code"]
    replacement: Text
    # Private author hypotheses. Never used to initialize votes or determine consensus.
    rationale: Text
    expected: dict[str, Literal["pass", "fail"]] = {}
    target: Name | None = None
    provenance: Text | None = None


class Origin(Model):
    project: Text
    decision: Text
    question: Text
    revision: int
    stamp: Text
    criterionIds: list[Text]
    approval: Text


class Family(Model):
    origin: Origin | None = None
    family: Name
    split: Literal["dev", "holdout"]
    trial: Text
    revision: Text
    sourceVersion: Text
    source: Text
    prompt: Text
    element: Text
    kind: Literal["extraction_only", "derivation_required"]
    criteria: list[Criterion] = Field(min_length=1, max_length=20)
    baseline: dict[str, Text]
    variants: list[Variant] = Field(min_length=1, max_length=19)

    @model_validator(mode="after")
    def validate_family(self):
        ids = {c.id for c in self.criteria}
        check(len(ids) == len(self.criteria), "Duplicate criterion ID.")
        check(any(c.scoring == "Add" for c in self.criteria), "At least one Add is required.")
        derivation = self.kind == "derivation_required"
        fields = {*FIELDS, "code"} if derivation else {"extracted_value"}
        check(set(self.baseline) == fields, "Check baseline fields, including R for derivations.")
        check(
            all(bool(c.dimension) == derivation for c in self.criteria),
            "Check dimensions against question type.",
        )
        seen = set()
        for v in self.variants:
            check(v.target is None or v.target in ids, "Unknown target criterion.")
            check(
                v.field in fields and self.baseline[v.field] != v.replacement,
                "Each variant must replace one existing field with a different value.",
            )
            check((v.field, v.replacement) not in seen, "Duplicate variant.")
            check(v.expected.keys() <= ids, "Unknown criterion in author hypothesis.")
            seen.add((v.field, v.replacement))
        check(bool(template(self.prompt)), "Provide a descriptive prompt.")
        return self

    def answers(self):
        return [self.baseline] + [
            dict(self.baseline, **{v.field: v.replacement}) for v in self.variants
        ]


class Assignment(Model):
    author: Name
    reviewers: list[Name] = Field(min_length=2, max_length=2)
    verified: bool
    item: Family

    @model_validator(mode="after")
    def independent(self):
        check(self.verified, "Verify reviewer independence before freezing.")
        check(
            len({x.casefold() for x in [self.author, *self.reviewers]}) == 3,
            "Assign two different reviewers, separate from the author.",
        )
        return self


class Mark(Model):
    verdict: Verdict | None = None
    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ""


class Ballot(Model):
    case: Name
    marks: dict[str, Mark]


class Resolution(Model):
    index: int
    criterion: Name
    verdict: Literal["pass", "fail"]
    reason: Text


def new_round(assignment, parent=None):
    n = len(assignment.item.variants) + 1
    panels = []
    for _ in range(2):
        order = list(range(n))
        secrets.SystemRandom().shuffle(order)
        if panels and order == panels[0]["order"]:
            order.reverse()
        panels.append(
            {
                "order": order,
                "aliases": [secrets.token_hex(6).upper() for _ in order],
                "locked": [],
                "draft": {},
                "signed": None,
            }
        )
    data = assignment.model_dump()
    return {
        "releaseFormat": 2,
        "data": data,
        "created": now(),
        "parent": parent,
        "version": digest(data),
        "panels": panels,
        "decisions": {},
        "returned": None,
    }


def complete(record):
    return all(len(p["locked"]) == len(p["order"]) for p in record["panels"])


def ballot(record, slot, submission, lock):
    p = record["panels"][slot]
    i = len(p["locked"])
    check(
        not record["returned"] and i < len(p["order"]) and p["aliases"][i] == submission.case,
        "This case is no longer open. Refresh the assignment.",
    )
    ids = {c["id"] for c in record["data"]["item"]["criteria"]}
    check(submission.marks.keys() <= ids, "Unknown criterion.")
    if lock:
        check(
            submission.marks.keys() == ids
            and all(m.verdict and m.reason for m in submission.marks.values()),
            "Rate every criterion with a reason.",
        )
        p["locked"].append({"marks": submission.model_dump()["marks"], "time": now()})
        p["draft"] = {}
    else:
        p["draft"] = submission.model_dump()["marks"]
    if complete(record) and any(
        m["verdict"] == "clarify"
        for panel in record["panels"]
        for b in panel["locked"]
        for m in b["marks"].values()
    ):
        record["returned"] = {
            "reason": "A reviewer requested clarification. Recheck evidence and rubric.",
            "time": now(),
        }


def agreement_reason(record, criterion, a, b):
    if "releaseFormat" not in record:
        # Reproduce the private prototype's original fingerprint for local reads only.
        return a["reason"] if a["reason"] == b["reason"] else a["reason"] + " / " + b["reason"]
    # Reviewers see this separate release text before either can sign. Never concatenate
    # private ballot comments into an exported label, even if the two comments match.
    passed = a["verdict"] == "pass"
    if criterion.scoring == "Add":
        outcome = "Requirement met" if passed else "Requirement not met"
    else:
        outcome = "Specified error absent" if passed else "Specified error present"
    return f"{outcome}. {criterion.evidence}"


def reconciliation(record):
    """No shared comparison until both reviewers have locked every case."""
    check(complete(record), "Both independent reviews must be locked.")
    item = Family.model_validate(record["data"]["item"])
    rows = []
    for i, answer in enumerate(item.answers()):
        votes = [p["locked"][p["order"].index(i)]["marks"] for p in record["panels"]]
        results = {}
        for c in item.criteria:
            pair = [vote[c.id] for vote in votes]
            a, b = pair
            final = record["decisions"].get(f"{i}/{c.id}")
            if a["verdict"] == b["verdict"] != "clarify":
                final = {
                    "verdict": a["verdict"],
                    "reason": agreement_reason(record, c, a, b),
                }
            results[c.id] = {"pair": pair, "final": final}
        rows.append({"answer": answer, "results": results})
    return rows


def resolve(record, choice):
    check(not record["returned"], "This edition is closed.")
    rows = reconciliation(record)
    check(0 <= choice.index < len(rows), "Unknown answer.")
    result = rows[choice.index]["results"].get(choice.criterion)
    check(result and not result["final"], "Only outstanding disagreements can be resolved.")
    record["decisions"][f"{choice.index}/{choice.criterion}"] = {
        "verdict": choice.verdict,
        "reason": choice.reason,
        "time": now(),
    }


def pending(record, rows):
    if any(not v["final"] for row in rows for v in row["results"].values()):
        return "Resolve outstanding disagreements or return the rubric."
    criteria = record["data"]["item"]["criteria"]
    vectors = {c["id"]: [r["results"][c["id"]]["final"]["verdict"] for r in rows] for c in criteria}
    adds = [vectors[c["id"]] for c in criteria if c["scoring"] == "Add"]
    for c in criteria:
        if c["scoring"] == "Deduct":
            vector = vectors[c["id"]]
            if len(set(vector)) < 2 or vector in adds:
                return "Revise cases to distinguish the penalty from omissions and cover both outcomes."
    return ""


def bundle(record):
    rows = reconciliation(record)
    return digest([record["version"], record["created"], rows]), rows


def require_current_release(record):
    check(record.get("releaseFormat") == 2, "Start a fresh review before releasing a prototype round.")


def verify_record(record, *, require_signed=False):
    """Check the frozen content and any existing confirmations before resuming a round."""
    check(record["version"] == digest(record["data"]), "The frozen assignment changed.")
    assignment = Assignment.model_validate(record["data"])
    check(len(record["panels"]) == 2, "Two reviews required.")
    signatures = [p.get("signed") for p in record["panels"]]
    if require_signed or any(s is not None for s in signatures):
        fingerprint, rows = bundle(record)
        if require_signed:
            require_current_release(record)
            check(not record["returned"] and not pending(record, rows), "Release blocked.")
        for slot, signature in enumerate(signatures):
            if signature is None and not require_signed:
                continue
            check(
                isinstance(signature, dict)
                and signature.get("digest") == fingerprint
                and signature.get("name") == assignment.reviewers[slot],
                "Two signatures required.",
            )
        return assignment.item, rows


def sign(record, slot, fingerprint):
    require_current_release(record)
    fingerprint_now, rows = bundle(record)
    check(not record["returned"] and not pending(record, rows), "Not ready for signature.")
    panel = record["panels"][slot]
    check(
        not panel["signed"] and fingerprint == fingerprint_now, "Already signed or stale release."
    )
    panel["signed"] = {
        "digest": fingerprint,
        "time": now(),
        "name": record["data"]["reviewers"][slot],
    }


def view(record, role):
    assignment = record["data"]
    item = Family.model_validate(assignment["item"])
    admin = role == "owner"
    out = {
        "role": role,
        "prototype": record.get("releaseFormat") != 2,
        "total": len(item.variants) + 1,
        "returned": record["returned"],
        "prompt": item.prompt,
        "source": item.source,
        "sourceVersion": item.sourceVersion,
        "criteria": [c.model_dump() for c in item.criteria],
    }
    if admin:
        out.update(
            assignment=assignment,
            version=record["version"],
            parent=record["parent"],
            returnNote=record.get("returnNote"),
            counts=[len(p["locked"]) for p in record["panels"]],
        )
    else:
        slot = int(role)
        p = record["panels"][slot]
        i = len(p["locked"])
        out.update(reviewer=assignment["reviewers"][slot], count=i)
        if i < out["total"] and not record["returned"] and not out["prototype"]:
            out.update(case=p["aliases"][i], answer=item.answers()[p["order"][i]], draft=p["draft"])
    if complete(record):
        fingerprint, rows = bundle(record)
        out.update(
            rows=rows,
            fingerprint=fingerprint,
            blocked=pending(record, rows),
            signatures=[p["signed"] for p in record["panels"]],
        )
    return out
