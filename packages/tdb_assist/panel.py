"""Case-level independent reviews. A lead verifies findings and the author controls edits."""
from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from hashlib import sha256
import json
from typing import Annotated, Literal

from pydantic import ConfigDict, Field, ValidationError

from .api import Complete, Preview
from .wire import COMMON, Dimension, Record, Text, schema

FIRST = ("AF", "B", "C", "D", "E")
REVIEW_AGAIN = ("AF", "BE", "CD")
LEVELS = ("Highly", "Moderate", "Low")
_LENSES = {
    "A": "Check each factual statement against the supplied protocol text. Look for amendments, "
         "table errors, population changes and unsupported claims. Flag missing figures for manual review.",
    "B": "Map prompt clauses to criteria in both directions. Remove hints about where to find "
         "the answer or which method to use, preserving the design version and requested scale.",
    "C": "Trace each hypothesis path, gate and edge, checking total alpha at every branch. "
         "Do not assume any redistribution rule when graph or weights are absent.",
    "D": "Compare each numerical requirement with its independent R check. Examine the source "
         "inputs, method, unit and tolerance. Flag missing checks, differences and plausible "
         "wrong methods that would pass. A report alone cannot establish correct inputs.",
    "E": "Decide whether an evaluator could judge each row in isolation. Check conflicts, "
         "ambiguous pass conditions, duplicate credit, importance, scoring signs and schema.",
    "F": "Inventory the design features visible in the evidence. Compare hypotheses, endpoints, "
         "testing rules, interim triggers, sample size, power and design amendments to the full "
         "set of questions. Propose distinct, grounded gaps, including a likely wrong answer.",
}
_BRIEF = (
    "Read the entire private case independently as a read-only reviewer. Supply findings only. "
    "Check every prompt for faithful protocol support, bidirectional prompt/rubric alignment, "
    "leaks, testable grading, unique coverage, numerical tolerances, conditional testing, "
    "sequential IDs and rubric dimensions. For extraction use one empty dimension. Numerical "
    "derivations need Inputs used, Calculated value and Method in that order. Look for a high "
    "importance method criterion and test whether a characteristic mistake triggers a Deduct "
    "row. An Add rewards a required result. A Deduct describes the specific error to penalize. "
    "Distinguish missing excerpts from a protocol explicitly ruling something out. "
    "Do not suggest changing the design. Preserve previous decisions unless new evidence "
    "directly warrants reconsideration. For findings give prompt ID, exact location in where, "
    "a verbatim span of the question or rubric in before (empty only for missing content), "
    "one summary and the precise proposed_fix. For protocol claims copy an exact contiguous "
    "quote and its zero-based evidence sourceIndex. Otherwise use null and an empty quote. "
    "Cite a checkId only from the supplied R checks or use null. Report a new question gap "
    "only with exact protocol evidence, a complete draft rubric and a likely wrong answer. "
    "Use empty lists if nothing is supported. Give particular attention to these responsibilities. "
)
_Short = Annotated[str, Field(min_length=1, max_length=512, pattern=r"\S")]


class _Input(Record):
    # Project the official case shape. Omit wrapper identity and non-standard annotations.
    model_config = ConfigDict(extra="ignore")


class _Criterion(_Input):
    criterion: Text
    importance: _Short
    scoring: _Short


class _Block(_Input):
    artifact: _Short
    dimension: str = Field(max_length=512)
    criteria: list[_Criterion] = Field(max_length=100)


class _Prompt(_Input):
    id: _Short
    question: Text
    question_type: _Short
    design_element: _Short
    design_element_other: str = Field(default="", max_length=512)
    rubrics: list[_Block] = Field(max_length=12)


class _Case(_Input):
    trial_id: _Short
    prompts: list[_Prompt] = Field(min_length=1, max_length=100)


class _Packet(Record):
    prompts: list[_Prompt]
    evidence: list[Text] = Field(min_length=1, max_length=800)


class _Support(Record):
    sourceIndex: int | None = Field(ge=0)
    quote: str = Field(max_length=4000)
    checkId: _Short | None
    confidence: Literal["low", "medium", "high"]


class _Finding(_Support):
    prompt: _Short
    where: _Short
    severity: Literal["error", "inconsistency", "unverifiable", "leak", "hint", "unasked",
                      "closed-book", "schema", "redundancy", "style"]
    summary: Text
    before: str = Field(max_length=16000)
    proposed_fix: Text


class _DraftCriterion(Record):
    dimension: Dimension
    criterion: Text
    importance: Literal["High", "Medium", "Low"]
    scoring: Literal["Add", "Deduct"]


class _Gap(_Support):
    feature: _Short
    design_element: Literal["Hypotheses/Endpoints", "Multiplicity control", "Interim analyses",
                            "Sample size and power", "Others"]
    design_element_other: str = Field(max_length=512)
    question_type: Literal["extraction_only", "derivation_required"]
    question: Text
    rubric: list[_DraftCriterion] = Field(min_length=1, max_length=40)
    likely_wrong_answer: Text


class _Review(Record):
    findings: list[_Finding] = Field(max_length=80)
    gaps: list[_Gap] = Field(max_length=10)


def _digest(*parts):
    return sha256(json.dumps(parts, sort_keys=True, ensure_ascii=False, allow_nan=False).encode()).hexdigest()


def _norm(value):
    return " ".join(value.casefold().split())


def _run(call):
    role, preview, complete = call
    try:
        reply = complete(preview)
    except Exception:
        raise RuntimeError(f"Reviewer {role} failed. Check provider usage before retrying.") from None
    try:
        return role, _Review.model_validate(reply)
    except ValidationError:
        raise ValueError(f"Invalid structured reply from reviewer {role}.") from None


def _validate(item, prompts, evidence, checks):
    idx = item.sourceIndex
    if idx is None:
        if item.quote or isinstance(item, _Gap):
            raise ValueError("A quote or gap requires an exact source index.")
    elif idx >= len(evidence) or not item.quote.strip() or item.quote not in evidence[idx]:
        raise ValueError("A quote does not match its indexed excerpt.")
    if isinstance(item, _Finding):
        p = prompts.get(item.prompt)
        if p is None:
            raise ValueError("Unknown prompt ID in reviewer output.")
        spans = [p.question, p.design_element, p.design_element_other, p.question_type, p.id]
        for block in p.rubrics:
            spans.extend((block.artifact, block.dimension))
            for row in block.criteria:
                spans.extend((row.criterion, row.importance, row.scoring))
        if item.before and not any(item.before in s for s in spans):
            raise ValueError("The reported original wording is absent from this prompt.")
        if item.severity == "error" and idx is None and not item.checkId:
            raise ValueError("A factual error must have a source or numerical check.")
        target = item.prompt
    else:
        target = "NEW"
        if item.design_element == "Others" and not item.design_element_other.strip():
            raise ValueError("Name the proposed design element.")
        dims = {""} if item.question_type == "extraction_only" else {"Inputs used", "Method", "Calculated value"}
        if ({c.dimension for c in item.rubric} != dims or
                {c.dimension for c in item.rubric if c.scoring == "Add"} != dims):
            raise ValueError("Gap rubric must cover all dimensions with positive criteria.")
        if any(_norm(item.question) == _norm(p.question) for p in prompts.values()):
            raise ValueError("A proposed question repeats a case prompt.")
    if item.checkId is not None and (item.checkId not in checks or not item.checkId.startswith(target + ":")):
        raise ValueError("The reviewer cited an unknown or unrelated R check.")


def _merge(reviews, trial, prompts, evidence, checks, history):
    groups = {}
    for role, response in reviews:
        for item in [*response.findings, *response.gaps]:
            _validate(item, prompts, evidence, checks)
            if isinstance(item, _Gap):
                prompt, where, severity, summary = "NEW", item.design_element, "gap", item.feature
                span = item.question
            else:
                prompt, where, severity, summary = item.prompt, item.where, item.severity, item.summary
                span = item.before
            # Multiple distinct defects can affect the same words. A prior decline
            # only settles that particular issue, never every edit at its location.
            key = _digest(trial, prompt, _norm(where), severity, _norm(span), _norm(summary))
            row = groups.setdefault(key, dict(
                id=key, trial=trial, prompt=prompt, where=where, severity=severity, summary=summary,
                reviewers=[], reports=[], support=[], level="Low", verification="pending",
                reason="Awaiting independent verification", reopened=False, needs_r=False,
            ))
            if role not in row["reviewers"]:
                row["reviewers"].append(role)
            row["reports"].append({"reviewer": role, **item.model_dump()})
            support = []
            if item.quote:
                support.append(_digest("quote", _norm(item.quote)))
            if item.checkId:
                support.append(_digest("check", checks[item.checkId]))
            if isinstance(item, _Gap) and item.question_type == "derivation_required":
                if not item.checkId or not checks[item.checkId]["passed"]:
                    row["needs_r"] = True
            row["support"].extend(x for x in support if x not in row["support"])
    findings, suppressed = [], []
    for key, row in groups.items():
        prior = [r for r in history if r["id"] == key]
        if prior:
            seen = {h for earlier in prior for h in earlier["support"]}
            if not set(row["support"]).difference(seen):
                suppressed.append(row)
                continue
            row["reopened"] = True
        findings.append(row)
    return findings, suppressed


def review_panel(case: dict, evidence: list[str], *, approve: Callable[[Preview], bool],
                 complete: Complete | Mapping[str, Complete], prior: Sequence[dict] = (),
                 rereview: bool = False, reviewers: int | None = None, r_reports: Sequence[dict] = (),
                 r_checks: list[dict] | None = None) -> dict:
    """Preview every request, then run independent calls in parallel. Never edit a case."""
    comparison = _Case.model_validate(case["comparison"])
    if comparison.trial_id != case.get("trial_id"):
        raise ValueError("The trial IDs in the case must agree.")
    packet = _Packet(prompts=comparison.prompts, evidence=evidence)
    prompts = {p.id: p for p in packet.prompts}
    if len(prompts) != len(packet.prompts):
        raise ValueError("Resolve duplicate prompt IDs before linking findings.")
    trial = _digest(comparison.trial_id)
    memory = deepcopy(list(prior))
    if any(r["trial"] != trial for r in memory):
        raise ValueError("Prior review decisions belong to another case.")
    # A full record can contain personal reasons, draft edits and reviewer names.
    settled = [{k: r[k] for k in ("prompt", "where", "severity", "summary", "decision")} for r in memory]
    reports = []
    if r_checks is not None or r_reports:
        from .r_verify import verify_r, validate_report
        for saved in r_reports:
            # A self-consistent report can still contain a fabricated result.
            # Recompute from the original input fields with the local R script.
            previous = validate_report(saved)["checks"]
            keys = ("id", "method", "inputs", "source", "expected", "tolerance", "unit")
            fresh = verify_r([{k: row[k] for k in keys} for row in previous])
            if fresh["checks"] != previous:
                raise ValueError("Saved R results differ from a fresh run. Review the inputs and versions.")
            reports.append(fresh)
        if r_checks is not None:
            reports.append(verify_r(r_checks))
    checks = {}
    for report in reports:
        for check in report["checks"]:
            key = check["id"]
            if key in checks or key.partition(":")[0] not in {*prompts, "NEW"} or not key.partition(":")[2]:
                raise ValueError("Use unique R check IDs of the form P-001:metric or NEW:metric.")
            checks[key] = check
    content = json.dumps(dict(**packet.model_dump(), settled=settled, checks=list(checks.values())),
                         ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    if len(content) > 800_000:
        raise ValueError("Select a smaller protocol excerpt set before review.")
    roles = REVIEW_AGAIN if rereview or memory else FIRST
    if reviewers is not None:
        layouts = {4: ("AF", "BE", "C", "D"), 5: FIRST, 6: tuple("ABCDEF")}
        if reviewers not in layouts:
            raise ValueError("Use the default panel or select four, five or six reviewers.")
        roles = layouts[reviewers]
    spec = json.dumps(schema(_Review))
    calls = []
    for role in roles:
        provider = complete[role] if isinstance(complete, Mapping) else complete
        if not callable(provider):
            raise ValueError(f"Select a model adapter for {role}.")
        system = COMMON + _BRIEF + " ".join(_LENSES[lens] for lens in role)
        calls.append((role, Preview("review_" + role, system, content, spec), provider))
    for role, preview, _ in calls:
        if approve(preview) is not True:
            raise PermissionError(f"Review {role} was declined. No requests were sent.")
    with ThreadPoolExecutor(max_workers=len(roles)) as pool:
        reviews = list(pool.map(_run, calls))
    findings, suppressed = _merge(reviews, trial, prompts, packet.evidence, checks, memory)
    missing = [p.id for p in prompts.values() if p.question_type == "derivation_required"
               and not any(key.startswith(p.id + ":") for key in checks)]
    return dict(reviewers=list(roles), findings=findings, suppressed=suppressed,
                missing_checks=missing, failed_checks=[key for key, c in checks.items() if not c["passed"]],
                r_reports=reports)


def adjudicate(finding: dict, *, verdict: str, reason: str, level: str = "Low",
               verified_by: str = "") -> dict:
    """Record the lead's independent check. Recommendation never establishes author consent."""
    if finding["verification"] != "pending" or verdict not in ("confirmed", "not confirmed", "unverified"):
        raise ValueError("Give a pending item an explicit verification decision.")
    if level not in LEVELS or not reason.strip():
        raise ValueError("Supply a recommendation level and its reason.")
    if verdict == "confirmed" and not verified_by.strip():
        raise ValueError("Identify the protocol or R result that verifies this finding.")
    if finding["needs_r"] and verdict == "confirmed":
        raise ValueError("A proposed derivation needs a passing R check before confirmation.")
    if verdict != "confirmed":
        level = "Low"
    elif finding["reopened"] and level == "Highly":
        level = "Moderate"
    return dict(deepcopy(finding), verification=verdict, level=level, reason=reason, verified_by=verified_by)


def ranked(findings: Sequence[dict]) -> list[dict]:
    """Order proposals by the lead's recommendation, excluding discarded claims."""
    return sorted((r for r in findings if r["verification"] != "not confirmed"),
                  key=lambda r: (LEVELS.index(r["level"]), r["prompt"], r["where"]))


def remember(finding: dict, *, decision: str, reason: str) -> dict:
    """Return a new local memory entry after a human decision. No application or publication."""
    if not reason.strip() or finding["verification"] == "pending":
        raise ValueError("Verify the proposal and record a reason first.")
    if decision not in ("applied", "declined", "skipped", "not confirmed"):
        raise ValueError("Choose a settled decision.")
    if decision == "applied" and finding["verification"] != "confirmed":
        raise ValueError("Independently verify the proposal before recording it as applied.")
    if (decision == "not confirmed") != (finding["verification"] == "not confirmed"):
        raise ValueError("Record the lead's rejected finding as not confirmed.")
    return dict(deepcopy(finding), decision=decision, decision_reason=reason)
