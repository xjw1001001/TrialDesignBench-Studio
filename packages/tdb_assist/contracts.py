"""Evidence, authoring and reviewer contracts independent of UI, storage and provider."""
from __future__ import annotations

import json
import unicodedata
from typing import Annotated, Literal, get_args

from pydantic import Field, ValidationError

from .instructions import AUTHORING_CONTEXT, instructions
from .wire import COMMON, Dimension, Record, Text, schema

Difficulty = Literal["hard", "standard"]
_Passage = Annotated[str, Field(min_length=1, max_length=40_000, pattern=r"\S")]
_Short = Annotated[str, Field(min_length=1, max_length=512, pattern=r"\S")]
_Category = Literal[
    "Endpoints", "Safety", "Analysis populations", "Interim analyses",
    "Multiplicity", "Sample size", "Other",
]
_Quote = Annotated[str, Field(min_length=1, max_length=4000, pattern=r"\S")]


class _Selection(Record):
    passage: _Passage


class _Rule(Record):
    title: _Short
    rule: Text
    scope: Text
    exceptions: str = Field(max_length=16_000)


class _Decision(_Rule):
    category: _Category
    quote: _Quote


class _Authoring(_Rule):
    difficulty: Difficulty = "hard"
    evidence: list[_Passage] = Field(min_length=1, max_length=80)
    count: int = Field(ge=1, le=3)


class _Criterion(Record):
    text: Text
    importance: Literal["High", "Medium", "Low"]
    dimension: Dimension


class _Draft(Record):
    label: _Short
    prompt: Text
    kind: Literal["extraction_only", "derivation_required"]
    element: _Short
    evidenceIndex: int = Field(ge=0)
    criteria: list[_Criterion] = Field(min_length=1, max_length=8)


class _Drafts(Record):
    questions: list[_Draft] = Field(max_length=3)


class _Composition(Record):
    difficulty: Difficulty = "hard"
    mode: Literal["idea", "paste"]
    text: Text
    evidence: list[_Passage] = Field(min_length=1, max_length=80)


class _Citation(Record):
    sourceIndex: int = Field(ge=0)
    quote: _Quote


class _Evidence(Record):
    difficulty: Difficulty = "hard"
    query: _Quote
    evidence: list[_Passage] = Field(min_length=1, max_length=80)


class _EvidenceResult(Record):
    citations: list[_Citation] = Field(max_length=12)
    missing: str = Field(max_length=1200)


class _Consult(Record):
    difficulty: Difficulty = "hard"
    topic: _Short
    message: _Quote
    evidence: list[_Passage] = Field(max_length=12)
    history: list[_Quote] = Field(max_length=10)
    existing: list[Annotated[str, Field(min_length=1, max_length=1200, pattern=r"\S")]] = Field(max_length=8)


class _Advice(Record):
    reply: _Quote
    question: _Short
    choices: list[_Short] = Field(min_length=2, max_length=4)
    recommended: int = Field(ge=0)
    citations: list[_Citation] = Field(max_length=3)


class _Item(_Rule):
    category: _Category
    quotes: list[_Citation] = Field(min_length=1, max_length=80)
    referenceAnswer: str = Field(min_length=1, max_length=4000, pattern=r"\S")
    question: _Draft


class _Composed(Record):
    missing: str = Field(max_length=1200)
    drafts: list[_Item] = Field(max_length=1)


_Topic = Literal[
    "Hypotheses/Endpoints", "Multiplicity control", "Interim analyses", "Sample size and power", "Others",
]


class _Quota(Record):
    element: _Topic
    count: int = Field(ge=1, le=6)


class _StudyFocus(Record):
    title: _Short
    element: _Short
    sourceIndices: list[Annotated[int, Field(ge=0)]] = Field(min_length=1, max_length=12)


class _StudySet(Record):
    difficulty: Difficulty = "hard"
    evidence: list[_Passage] = Field(min_length=1, max_length=800)
    quotas: list[_Quota] = Field(min_length=1, max_length=5)
    focus: list[_StudyFocus] = Field(default_factory=list, max_length=40)
    existing: list[Annotated[str, Field(min_length=1, max_length=1200, pattern=r"\S")]] = Field(max_length=100)


class _Gap(Record):
    element: _Topic
    reason: Annotated[str, Field(min_length=1, max_length=1200, pattern=r"\S")]


class _StudyDrafts(Record):
    drafts: list[_Item] = Field(max_length=6)
    missing: list[_Gap] = Field(max_length=5)


_Note = Annotated[str, Field(max_length=16_000)]
_Index = Annotated[int, Field(ge=0)]


class _CriticCriterion(Record):
    text: Text
    importance: Literal["High", "Medium", "Low"]
    # Accept unknown dimensions so the critic can flag incompatible imported rubrics.
    dimension: str = Field(max_length=512)
    scoring: Literal["Add", "Deduct"]


class _Critic(Record):
    difficulty: Difficulty = "standard"
    prompt: Text
    kind: Literal["extraction_only", "derivation_required"]
    rule: _Note
    evidence: list[_Passage] = Field(max_length=12)
    criteria: list[_CriticCriterion] = Field(min_length=1, max_length=80)


class _Finding(Record):
    category: Literal["coverage", "grounding", "ambiguity", "leakage", "redundancy", "scoring"]
    severity: Literal["high", "medium", "low"]
    issue: str = Field(min_length=1, max_length=1200, pattern=r"\S")
    suggestion: str = Field(min_length=1, max_length=1200, pattern=r"\S")
    criterionIndex: _Index | None
    sourceIndex: _Index | None
    quote: str = Field(max_length=4000)


class _Challenge(Record):
    kind: Literal["correct", "alternative", "omission", "mistake"]
    answer: _Quote
    reason: str = Field(min_length=1, max_length=1200, pattern=r"\S")
    expected: Literal["accept", "reject"]
    criterionIndex: _Index | None


class _Critique(Record):
    findings: list[_Finding] = Field(max_length=8)
    challenges: list[_Challenge] = Field(max_length=4)


class _MatchRule(Record):
    title: _Note
    rule: _Note
    scope: _Note
    exceptions: _Note
    evidence: list[Annotated[str, Field(max_length=40_000)]] = Field(max_length=80)


class _MatchDraft(_MatchRule):
    prompt: Text


class _Candidate(_MatchRule):
    prompts: list[_Note] = Field(max_length=20)


class _Comparison(Record):
    draft: _MatchDraft
    candidates: list[_Candidate] = Field(min_length=1, max_length=6)


class _Duplicate(Record):
    candidateIndex: _Index
    promptIndex: _Index
    reason: _Short


class _Match(Record):
    kind: Literal["existing", "new", "extend", "multiple"]
    confidence: Literal["strong", "possible", "low"]
    indices: list[_Index] = Field(max_length=6)
    reason: _Short
    duplicates: list[_Duplicate] = Field(max_length=6)


_CONTRACTS = {
    "evidence": (_Evidence, _EvidenceResult),
    "critic": (_Critic, _Critique),
    "consult": (_Consult, _Advice),
    "match": (_Comparison, _Match),
    "compose": (_Composition, _Composed),
    "study_set": (_StudySet, _StudyDrafts),
    "decision": (_Selection, _Decision),
    "questions": (_Authoring, _Drafts),
}
OPERATIONS = frozenset(_CONTRACTS)


def _request(operation: str, payload: dict):
    if not isinstance(operation, str) or operation not in _CONTRACTS:
        raise ValueError("Select a supported authoring operation.")
    try:
        request = _CONTRACTS[operation][0].model_validate(payload)
    except ValidationError:
        # Validation paths may themselves contain unknown, sensitive keys.
        raise ValueError({
            "evidence": "Supply a query of up to 4,000 characters and 1 to 80 protocol excerpts.",
            "critic": "Supply a question, type, rule, up to 12 excerpts and 1 to 80 scoring criteria.",
            "consult": "Supply a topic, a message of up to 4,000 characters, at most 12 excerpts, 10 turns and 8 prompts.",
            "match": "Supply a question and 1 to 6 decisions, each with up to 20 prompts and 80 excerpts.",
            "compose": "Provide an idea or a pasted item of up to 16,000 characters and 1 to 80 source excerpts.",
            "study_set": "Select 1 to 800 readable protocol pages, 1 to 6 questions by element and up to 100 prior prompts.",
            "decision": "Select a passage of 1 to 40,000 readable characters.",
            "questions": "Supply a title, rule, scope, exceptions, linked evidence and a count of 1 to 3.",
        }[operation]) from None
    if isinstance(request, _Critic):
        if sum(map(len, request.evidence)) > 30_000:
            raise ValueError("Shorten critic evidence to at most 30,000 characters in total.")
        if sum(len(c.text) for c in request.criteria) > 80_000:
            raise ValueError("Shorten criterion text to at most 80,000 characters in total.")
    if isinstance(request, _Consult) and sum(map(len, request.evidence)) > 30_000:
        raise ValueError("Shorten discussion evidence to at most 30,000 characters in total.")
    if isinstance(request, (_Authoring, _Composition, _Evidence)) and sum(map(len, request.evidence)) > 40_000:
        raise ValueError("Shorten the linked evidence to at most 40,000 characters in total.")
    if isinstance(request, _StudySet):
        if any(i >= len(request.evidence) for topic in request.focus for i in topic.sourceIndices):
            raise ValueError("A mapped decision references a missing evidence page.")
        if len({q.element for q in request.quotas}) != len(request.quotas):
            raise ValueError("Set each design element's quota only once.")
        if sum(q.count for q in request.quotas) > 6:
            raise ValueError("Request at most six questions per call across all quotas.")
        if sum(map(len, request.evidence)) > 600_000:
            raise ValueError("Select protocol pages totaling at most 600,000 characters.")
    if isinstance(request, _Comparison):
        total = sum(
            len(text)
            for row in (request.draft, *request.candidates)
            for field in row.model_dump().values()
            for text in (field if isinstance(field, list) else [field])
        )
        if total > 120_000:
            raise ValueError("Shorten the draft and comparison material to at most 120,000 characters in total.")
    return request


def _hard(request: Record) -> bool:
    if isinstance(request, _Composition) and request.mode == "paste" and "difficulty" not in request.model_fields_set:
        return False
    return getattr(request, "difficulty", None) == "hard"


def prepare(operation: str, payload: dict) -> tuple[str, str, dict]:
    """Return system instructions, serialized allowed input and the response schema."""
    request = _request(operation, payload)
    content = json.dumps(request.model_dump(exclude_unset=True), ensure_ascii=False, separators=(",", ":"))
    context = AUTHORING_CONTEXT if operation != "match" else ""
    output = schema(_CONTRACTS[operation][1])
    if isinstance(request, _StudySet):
        if request.focus:
            context += (
                " Use focus as the proposed study design map. Prioritize distinct mapped decisions within "
                "each requested quota. Check each topic against its zero-based sourceIndices in evidence. "
                "Only evidence can support a draft or a quotation. Report missing support as a gap. "
            )
        selected = [q.element for q in request.quotas]
        props = output["properties"]
        props["missing"]["items"]["properties"]["element"]["enum"] = selected
        if "Others" not in selected:
            item = props["drafts"]["items"]["properties"]
            item["question"]["properties"]["element"]["enum"] = selected
    return COMMON + context + instructions(operation, _hard(request)), content, output


def _key(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _validate_drafts(questions: list[_Draft], count: int, private_text: list[str], evidence_count: int) -> None:
    prompts = [_key(q.prompt) for q in questions]
    if len(set(prompts)) != count or len(prompts) != count:
        raise ValueError("The model must return exactly the requested number of distinct questions.")
    private = {_key(c.text) for q in questions for c in q.criteria}
    # Check across every item while avoiding substring matches for short labels such as "OS".
    private.update(text for text in map(_key, private_text) if len(text) >= 12)
    for draft in questions:
        if draft.evidenceIndex >= evidence_count:
            raise ValueError("The model cited evidence outside the supplied list.")
        expected = {""} if draft.kind == "extraction_only" else {"Inputs used", "Method", "Calculated value"}
        if {c.dimension for c in draft.criteria} != expected:
            raise ValueError("A question's rubric dimensions do not match its question type.")
        if len({_key(c.text) for c in draft.criteria}) != len(draft.criteria):
            raise ValueError("A generated question repeats a criterion.")
        public = _key(draft.prompt)
        if any(text in public for text in private):
            raise ValueError("A generated prompt exposes private scoring text, a private reference answer or a decision rule.")


def _validate_citations(evidence: list[str], citations: list[_Citation]) -> None:
    seen = set()
    for citation in citations:
        index, quote = citation.sourceIndex, citation.quote
        if index >= len(evidence) or quote not in evidence[index]:
            raise ValueError("A supporting quote does not match its source exactly.")
        if (index, quote) in seen:
            raise ValueError("The response repeats a supporting quote.")
        seen.add((index, quote))


def _validate_advice(request: _Consult, result: _Advice) -> None:
    if len({_key(choice) for choice in result.choices}) != len(result.choices):
        raise ValueError("Each suggested direction must be distinct.")
    if result.recommended >= len(result.choices):
        raise ValueError("The recommendation must identify one of the supplied choices.")
    if request.evidence and not result.citations:
        raise ValueError("Discussion of supplied evidence requires a supporting quote.")
    _validate_citations(request.evidence, result.citations)


def _validate_critique(request: _Critic, result: _Critique) -> None:
    for row in [*result.findings, *result.challenges]:
        if row.criterionIndex is not None and row.criterionIndex >= len(request.criteria):
            raise ValueError("The critique refers to an unknown criterion.")
    for finding in result.findings:
        index, quote = finding.sourceIndex, finding.quote
        if index is None:
            if quote:
                raise ValueError("A supporting quote requires an evidence index.")
        elif index >= len(request.evidence) or not quote.strip() or quote not in request.evidence[index]:
            raise ValueError("A critic quote does not match the selected evidence.")
    if not request.evidence:
        if result.challenges:
            raise ValueError("Challenge answers require supporting evidence.")
        return
    expected = {"correct": "accept", "alternative": "accept", "omission": "reject", "mistake": "reject"}
    if {c.kind: c.expected for c in result.challenges} != expected:
        raise ValueError("Provide one challenge per kind with its intended outcome.")
    answers = {_key(c.answer) for c in result.challenges}
    if len(answers) != len(expected) or _key(request.prompt) in answers:
        raise ValueError("Challenge answers must differ from one another and the prompt.")


def _validate_quotes(evidence: list[str], item: _Item) -> None:
    _validate_citations(evidence, item.quotes)
    if sum(len(q.quote) for q in item.quotes) > 40_000:
        raise ValueError("The draft exceeds the combined evidence limit.")


def _validate_composition(request: _Composition, result: _Composed) -> None:
    if not result.drafts:
        if not result.missing.strip():
            raise ValueError("An incomplete draft must identify what is missing.")
        return
    if result.missing:
        raise ValueError("A draft cannot include an unresolved evidence gap.")
    item = result.drafts[0]
    _validate_quotes(request.evidence, item)
    _validate_drafts([item.question], 1, [item.rule, item.referenceAnswer], len(item.quotes))


def _quota_for(element: str) -> str:
    # A custom design element keeps its specific label on the question. Only its count
    # and gap report use "Others". Never let a standard label consume that quota.
    if element in get_args(_Topic) and element != "Others":
        return element
    if _key(element) in {_key(name) for name in (*get_args(_Topic), "Other")}:
        raise ValueError("Use an exact standard element or a specific name for another design feature.")
    return "Others"


def _validate_study_set(request: _StudySet, result: _StudyDrafts) -> None:
    remaining = {q.element: q.count for q in request.quotas}
    existing = {_key(prompt) for prompt in request.existing}
    for item in result.drafts:
        if _key(item.question.prompt) in existing:
            raise ValueError("A generated question repeats an existing prompt.")
        element = _quota_for(item.question.element)
        if not remaining.get(element):
            raise ValueError("The response exceeds a design element's quota or includes an unrequested element.")
        remaining[element] -= 1
        _validate_quotes(request.evidence, item)
        # A study set keeps the input page index until Studio attaches each item's own quotes.
        if not any(c.sourceIndex == item.question.evidenceIndex for c in item.quotes):
            raise ValueError("The primary evidence page needs an exact supporting quote.")
    gaps = {name for name, count in remaining.items() if count}
    if len(result.missing) != len(gaps) or {g.element for g in result.missing} != gaps:
        raise ValueError("Explain every underfilled design element exactly once and omit completed elements.")
    private = [text for item in result.drafts for text in (item.rule, item.referenceAnswer)]
    _validate_drafts([item.question for item in result.drafts], len(result.drafts), private, len(request.evidence))


def _validate_match(request: _Comparison, result: _Match) -> None:
    count = len(result.indices)
    allowed = {"new": count == 0, "existing": count == 1, "extend": count == 1, "multiple": count >= 2}
    if (not allowed[result.kind] or count != len(set(result.indices))
            or any(i >= len(request.candidates) for i in result.indices)):
        raise ValueError("The suggested match must identify the correct number of distinct supplied decisions.")
    seen = set()
    for duplicate in result.duplicates:
        i, j = duplicate.candidateIndex, duplicate.promptIndex
        if (i >= len(request.candidates) or j >= len(request.candidates[i].prompts)
                or not request.candidates[i].prompts[j].strip() or (i, j) in seen):
            raise ValueError("Each duplicate must identify a distinct supplied question.")
        seen.add((i, j))


def validate_result(operation: str, payload: dict, value: dict) -> dict:
    """Check model output against the original operation and the supplied passages."""
    request = _request(operation, payload)
    try:
        result = _CONTRACTS[operation][1].model_validate(value)
    except ValidationError:
        raise ValueError({
            "evidence": "The model returned invalid protocol citations.",
            "critic": "The model returned invalid findings or challenge answers. Check the item and retry.",
            "consult": "The model returned invalid discussion choices or citations. Check the evidence and retry.",
            "match": "The model returned an invalid decision match. Review the local suggestions or retry.",
            "compose": "The model returned an invalid benchmark draft. Check the excerpts and try one item at a time.",
            "study_set": "The model returned an invalid question set. Check the selected protocol pages and topics.",
            "decision": "The model returned no valid decision with a supporting quote. Select a more precise passage.",
            "questions": "The model returned no usable question set. Check the evidence and scoring criteria.",
        }[operation]) from None
    if operation == "evidence":
        if result.citations and result.missing:
            raise ValueError("Resolve the missing evidence before returning citations.")
        if not result.citations and not result.missing.strip():
            raise ValueError("Identify what is missing when no passage supports the query.")
        _validate_citations(request.evidence, result.citations)
    if operation == "critic":
        _validate_critique(request, result)
    if operation == "consult":
        _validate_advice(request, result)
    if operation == "match":
        _validate_match(request, result)
    if operation == "compose":
        _validate_composition(request, result)
    if operation == "study_set":
        _validate_study_set(request, result)
    if operation == "decision" and result.quote not in request.passage:
        raise ValueError("The supporting quote must match a contiguous part of the source exactly.")
    if operation == "questions":
        count = request.count
        if _hard(request) and len(result.questions) < count:
            count = len(result.questions)
        _validate_drafts(result.questions, count, [request.rule], len(request.evidence))
    if _hard(request) and operation in {"questions", "compose", "study_set"}:
        drafts = result.questions if operation == "questions" else [item.question for item in result.drafts]
        for q in drafts:
            if len(q.criteria) < 2 or not any(c.importance == "High" for c in q.criteria):
                raise ValueError("Hard questions need separate checks for linked steps and a High criterion.")
    return result.model_dump()
