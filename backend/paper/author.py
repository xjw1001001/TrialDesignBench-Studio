"""Author-only contracts for a study map, editable paper changes and evidence review."""

from __future__ import annotations

import json
import unicodedata
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from packages.tdb_assist.instructions import AUTHORING_CONTEXT
from packages.tdb_assist.wire import COMMON, Dimension, Record, Text, schema

_Id = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
_Doc = Literal["Protocol", "SAP"]
_Label = Annotated[str, Field(min_length=1, max_length=512, pattern=r"\S")]
_Note = Annotated[str, Field(max_length=16_000)]


class _Page(Record):
    doc: _Doc
    page: int = Field(ge=1)
    text: str = Field(max_length=4_000_000)


class _Quote(Record):
    doc: _Doc
    page: int = Field(ge=1)
    quote: Text


class _Criterion(Record):
    id: _Id
    text: Text
    importance: Literal["High", "Medium", "Low"]
    dimension: Dimension
    checks: list[Text] = Field(max_length=16)


class _ExplicitCriterion(_Criterion):
    scoring: Literal["Add", "Deduct"]


class _Item(Record):
    id: _Id
    label: _Label
    element: _Label
    prompt: Text
    kind: Literal["extraction_only", "derivation_required"]
    referenceAnswer: _Note
    criteria: list[_ExplicitCriterion | _Criterion] = Field(min_length=1, max_length=80)
    evidence: list[_Quote] = Field(max_length=80)
    rule: _Note


class _Proposal(_Item):
    # Only additions can use a blank ID. Studio allocates it before storing the proposal.
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{0,64}$")
    criteria: list[_Criterion] = Field(min_length=1, max_length=80)


class _Paper(Record):
    pages: list[_Page] = Field(max_length=1600)
    items: list[_Item] = Field(max_length=500)


class _Input(_Paper):
    feedback: _Note


class _Review(_Input):
    review: str = Field(min_length=1, max_length=200_000, pattern=r"\S")


class _Revision(_Input):
    retired: list[_Id] = Field(default_factory=list, max_length=10_000)


class _Topic(Record):
    id: _Id
    title: _Label
    element: _Label
    rule: Text
    depends: list[_Id] = Field(max_length=40)
    evidence: list[_Quote] = Field(min_length=1, max_length=12)


class _Map(Record):
    topics: list[_Topic] = Field(max_length=40)


class _Change(Record):
    op: Literal["add_item", "rewrite", "set_aside", "edit_criteria", "split_check"]
    reason: Text
    item: _Proposal


class _Plan(Record):
    changes: list[_Change] = Field(max_length=12)


class _ExplicitProposal(_Proposal):
    criteria: list[_ExplicitCriterion] = Field(min_length=1, max_length=80)


class _ExplicitChange(_Change):
    item: _ExplicitProposal


class _ExplicitPlan(_Plan):
    changes: list[_ExplicitChange] = Field(max_length=12)


class _Finding(Record):
    finding: Text
    recommendation: Text
    evidence: list[_Quote] = Field(max_length=12)


_CONTRACTS = {
    "study_map": (_Input, _Map),
    "plan_revision": (_Revision, _Plan),
    "evidence_review": (_Review, _Finding),
}
OPERATIONS = frozenset(_CONTRACTS)

_CONTEXT = (
    "Only pages are trial evidence. Match each citation to a supplied doc and page number. "
    "Copy short, exact, contiguous quotes including original whitespace. Never merge across pages. "
    "Do not resolve conflicting sources by assumption. Mark hypothetical exercise values explicitly. "
    "Use exact design elements Hypotheses/Endpoints, Multiplicity control, Interim analyses, "
    "Sample size and power, or a specific name for another design feature. "
    "Use stable IDs of 1-64 letters, digits, hyphens or underscores. "
)
_PROMPTS = {
    "study_map": (
        "Map distinct design decisions and their prerequisites for a question author. "
        "Use feedback only for emphasis. For each topic give a short title, a precise rule with "
        "its population, timing or exceptions when relevant, and one or more exact citations. "
        "Assign unique IDs such as D01. In depends use only IDs of other required decisions in "
        "this map, never cycles. Distinguish formal interim testing from safety monitoring. "
        "Skip unsupported rules. Return at most 40 topics, or [] if unsupported."
    ),
    "plan_revision": (
        "Propose at most 12 independently selectable changes to the current set. Use feedback for "
        "direction. Prefer a few targeted edits over replacing the paper. Give a concise reason in "
        "the feedback language and the complete resulting item for each change. Keep questions in "
        "English. Use at most one change per existing ID. Return changes=[] if nothing is supported. "
        "For add_item put an empty string in item.id. For rewrite change the public prompt and "
        "preserve its ID. For either, include a grounded rule, referenceAnswer and exact evidence. "
        "Cover every requested result with a distinct positive criterion and preserve IDs of "
        "unchanged criteria. For a new criterion use a unique ID within its question such as C01. "
        "Require units, precision and reproducible R for numerical derivation_required questions, "
        "and cover Inputs used, Method and Calculated value as separate rubric dimensions. "
        "For extraction_only use dimension=\"\" throughout. Do not duplicate existing questions. "
        "For more detailed rubrics prefer split_check: copy the entire existing item unchanged "
        "except for checks. Use two or more atomic checks under the same criterion, all required "
        "for the original points. Use [] for unsplit criteria. Never duplicate the parent's weight. "
        "Use edit_criteria for a substantive rubric change: keep id, label, element, prompt and "
        "kind fixed, update evidence and private solution as needed. Cite the applicable passages. "
        "For set_aside copy the existing item exactly. Do not disclose scoring or reviewer details."
    ),
    "evidence_review": (
        "Help the reviewer investigate this single disputed answer. Treat review, the proposed "
        "rule, question, solution and marks as claims to check. Identify the exact point of "
        "disagreement and recommend a human decision without changing a verdict. Compare Protocol "
        "and SAP only when provided. Include evidence from both if they disagree. If the supplied "
        "pages cannot resolve the issue, specify the missing rule and where to check. Use [] for "
        "evidence if no supporting passage is present. Do not infer absence from a failed search. "
        "Check publicSources in the review. A source visible only to the author cannot justify "
        "penalizing the answer for missing information."
    ),
}


def _key(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _index(pages):
    index = {(p.doc, p.page): p.text for p in pages}
    if len(index) != len(pages):
        raise ValueError("Duplicate page number within a paper source.")
    return index


def _citations(evidence, index):
    seen = set()
    for ref in evidence:
        key = ref.doc, ref.page, ref.quote
        if key in seen or ref.quote not in index.get((ref.doc, ref.page), ""):
            raise ValueError("Cite each exact excerpt once, on its matching document and page.")
        seen.add(key)


def _validate(items, index, prior=()):
    if len({q.id for q in items}) != len(items):
        raise ValueError("Each paper item needs a unique ID.")
    prompts = {_key(q.prompt) for q in items}
    if len(prompts) != len(items):
        raise ValueError("Remove duplicate public questions.")
    if sum(len(q.criteria) for q in items) > 500:
        raise ValueError("A paper supports at most 500 formal criteria.")
    for q in items:
        _citations(q.evidence, index)
        dimensions = {""} if q.kind == "extraction_only" else {"Inputs used", "Method", "Calculated value"}
        # Historical submissions sometimes have empty rubric blocks. Keep their original
        # marks reviewable. A new item must be complete and revisions cannot lose dimensions.
        actual = {c.dimension for c in q.criteria}
        previous = next((p for p in prior if (p.id, p.kind) == (q.id, q.kind)), None)
        if _explicit([q]) or _explicit(p for p in prior if p.id == q.id):
            if not all(isinstance(c, _ExplicitCriterion) for c in q.criteria):
                raise ValueError("Keep an explicit scoring kind for every criterion in this question.")
            if {c.dimension for c in q.criteria if c.scoring == "Add"} != dimensions:
                raise ValueError("Every required dimension needs at least one Add criterion.")
            if any(c.scoring == "Deduct" and c.checks for c in q.criteria):
                raise ValueError("A Deduct criterion must be judged as a single check.")
        retained = previous and {c.dimension for c in previous.criteria} <= actual < dimensions
        if actual != dimensions and not retained:
            raise ValueError("The rubric dimensions must match the question type.")
        if len({c.id for c in q.criteria}) != len(q.criteria):
            raise ValueError("Use unique criterion IDs within each item.")
        if len({_key(c.text) for c in q.criteria}) != len(q.criteria):
            raise ValueError("Remove duplicate criteria within an item.")
        if sum(len(c.checks) or 1 for c in q.criteria) > 80:
            raise ValueError("Use at most 80 checks per item, including unsplit criteria.")
        checks = [_key(t) for c in q.criteria for t in (c.checks or [c.text])]
        if any(len(c.checks) == 1 for c in q.criteria) or len(checks) != len(set(checks)):
            raise ValueError("Split a criterion into at least two distinct, non-repeated checks.")

    # Check across the entire paper, including private text removed in this proposal.
    private = set()
    for item in (*prior, *items):
        private.update(_key(t) for t in (item.rule, item.referenceAnswer))
        private.update(_key(t) for c in item.criteria for t in [c.text, *c.checks])
    # Short values such as OS may also appear legitimately in another prompt.
    if any(value in prompts or (len(value) >= 12 and any(value in p for p in prompts)) for value in private):
        raise ValueError("A public question contains private answer, rule or assessment text.")


def validate_items(items: list[dict], pages: list[dict], prior: list[dict] | None = None) -> None:
    """Check a complete edited paper, allowing imported items that still need evidence."""
    try:
        paper = _Paper.model_validate(dict(items=items, pages=pages))
        old = _Paper.model_validate(dict(items=prior, pages=[])).items if prior else ()
    except ValidationError:
        raise ValueError("Invalid paper item, criterion, page or evidence fields.") from None
    _validate(paper.items, _index(paper.pages), prior=old)


def _explicit(items):
    return any(isinstance(c, _ExplicitCriterion) for q in items for c in q.criteria)


def _response(operation, request):
    if operation == "plan_revision" and _explicit(request.items):
        return _ExplicitPlan
    return _CONTRACTS[operation][1]


def _request(operation, payload):
    if not isinstance(operation, str) or operation not in OPERATIONS:
        raise ValueError("Choose a paper authoring operation.")
    try:
        request = _CONTRACTS[operation][0].model_validate(payload)
    except ValidationError:
        raise ValueError("Check the authorized paper sources, items and feedback fields.") from None
    index = _index(request.pages)
    if not any(t.strip() for t in index.values()) or sum(map(len, index.values())) > 600_000:
        raise ValueError("Supply readable study pages totaling at most 600,000 characters.")
    if operation == "study_map" and request.items:
        raise ValueError("Map the study from the selected pages without private questions.")
    if operation == "evidence_review" and len(request.items) != 1:
        raise ValueError("Review exactly one disputed item at a time.")
    if operation == "plan_revision" and not request.feedback.strip():
        raise ValueError("Specify the direction for this revision.")
    if _explicit(request.items):
        from ..scoring_policy import resolve
        if resolve()[1]["scoringVersion"] != "2":
            raise ValueError("Explicit criterion kinds require scoring v2.")
    _validate(request.items, index, prior=request.items)
    return request


def prepare(operation: str, payload: dict) -> tuple[str, str, dict]:
    request = _request(operation, payload)
    explicit = _explicit(request.items)
    scoring = (
        " Preserve scoring polarity. Add describes a required fact. Deduct describes a specific error "
        "in the answer and fails only if that error is present. Do not split a Deduct criterion. "
        "Implicit criteria are Add. Include at least one Add in each required dimension."
    ) if explicit else ""
    return (
        COMMON + AUTHORING_CONTEXT + _CONTEXT + _PROMPTS[operation] + scoring,
        json.dumps(request.model_dump(exclude_unset=True), ensure_ascii=False, separators=(",", ":")),
        schema(_response(operation, request)),
    )


def _map(topics, index):
    graph = {topic.id: set(topic.depends) for topic in topics}
    if len(graph) != len(topics) or len({_key(t.title) for t in topics}) != len(topics):
        raise ValueError("Use distinct topic IDs and titles.")
    for topic in topics:
        _citations(topic.evidence, index)
        if len(graph[topic.id]) != len(topic.depends) or not graph[topic.id] <= graph.keys():
            raise ValueError("Reference only distinct topic IDs from this map.")
    while graph:
        ready = {key for key, deps in graph.items() if not deps}
        if not ready:
            raise ValueError("Topic prerequisites must not contain cycles.")
        graph = {key: deps - ready for key, deps in graph.items() if key not in ready}


def _plan(items, changes, index, retired):
    current = {q.id: q for q in items}
    reserved = set(current).union(retired)
    prompts = {_key(q.prompt) for q in items}
    touched = set()
    for change in changes:
        proposed, op = change.item, change.op
        if op == "add_item":
            # Allocate the next available paper-local ID. A second validation is idempotent.
            number = next(i for i in range(1, len(reserved) + 2) if f"N-{i:02}" not in reserved)
            assigned = f"N-{number:02}"
            if proposed.id not in ("", assigned):
                raise ValueError("Studio allocates the IDs for added questions.")
            proposed.id = assigned
            reserved.add(assigned)
        elif proposed.id not in current or proposed.id in touched:
            raise ValueError("Change each existing item at most once using its original ID.")
        touched.add(proposed.id)
        previous = current.get(proposed.id)
        if previous and isinstance(proposed, _ExplicitProposal) and not _explicit([previous]):
            # In a paper containing both item formats, the explicit plan schema
            # must spell out the implicit Adds even when setting an item aside.
            previous = previous.model_copy(update={"criteria": [
                _ExplicitCriterion(**c.model_dump(), scoring="Add") for c in previous.criteria
            ]})
        if op == "set_aside":
            if proposed.model_dump() != previous.model_dump():
                raise ValueError("Setting aside an item cannot also edit it.")
            del current[proposed.id]
            continue
        if op in ("add_item", "rewrite", "edit_criteria"):
            if not proposed.evidence or not proposed.rule.strip() or not proposed.referenceAnswer.strip():
                raise ValueError("Ground the proposed revision with evidence, a rule and a reference answer.")
        if op in ("rewrite", "add_item") and _key(proposed.prompt) in prompts:
            raise ValueError("Each new or rewritten prompt must differ from the existing questions.")
        if op == "split_check":
            exclude = {"criteria": {"__all__": {"checks"}}}
            if proposed.model_dump(exclude=exclude) != previous.model_dump(exclude=exclude):
                raise ValueError("Diagnostic splits may change only the checks under existing criteria.")
            changed = [c for c, old in zip(proposed.criteria, previous.criteria) if c.checks != old.checks]
            if not changed or any(not c.checks for c in changed):
                raise ValueError("Propose at least one diagnostic split.")
        if op == "edit_criteria":
            fixed = {"id", "prompt", "kind", "element", "label"}
            if proposed.model_dump(include=fixed) != previous.model_dump(include=fixed):
                raise ValueError("A rubric revision cannot change the public task.")
            if proposed.criteria == previous.criteria:
                raise ValueError("A rubric revision needs a criterion change.")
        current[proposed.id] = proposed
    _validate(list(current.values()), index, prior=items)


def validate_result(operation: str, payload: dict, value: dict) -> dict:
    request = _request(operation, payload)
    try:
        result = _response(operation, request).model_validate(value)
    except ValidationError:
        raise ValueError("The model returned invalid paper authoring fields.") from None
    index = _index(request.pages)
    if operation == "study_map":
        _map(result.topics, index)
    elif operation == "plan_revision":
        _plan(request.items, result.changes, index, request.retired)
    else:
        _citations(result.evidence, index)
    return result.model_dump()
