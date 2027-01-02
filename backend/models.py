"""Validation at the local workspace boundary.

Empty strings are valid during authoring. Release validation belongs to the
editor. Extra fields are preserved to permit additive changes to the UI.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import json
from math import isclose
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator

from .extract import MAX_PAGES, MAX_TEXT
from .score_task import _validate as validate_score_input
from .scoring_policy import MAX_WEIGHT, V2_REVISION, V2_VERSION

Identifier = Annotated[str, Field(min_length=1, max_length=512)]
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Nonnegative = Annotated[int, Field(ge=0)]
Text = Annotated[str, Field(max_length=16_000, pattern=r"\S")]


class Model(BaseModel):
    model_config = ConfigDict(strict=True, extra="allow", allow_inf_nan=False)


class Row(Model):
    id: Identifier


class Project(Row):
    name: str
    description: str
    trialIds: list[Identifier]


class Section(Row):
    section: str
    title: str
    page: str
    text: str


class Trial(Row):
    name: str
    title: str
    phase: str
    indication: str
    doi: str
    sourceUrl: str
    sourceName: str
    sections: list[Section]


class WorkflowProtocol(Model):
    name: str = Field(pattern=r"\S")
    hash: Digest
    url: str
    pdfSha256: Digest | None = None
    sections: list[Section] = Field(min_length=1, max_length=MAX_PAGES)

    @model_validator(mode="after")
    def check_pages(self):
        if self.url and not re.fullmatch(
            r"https://cdn\.clinicaltrials\.gov/large-docs/\d{2}/NCT\d{8}/[\w.-]+\.pdf",
            self.url, re.I | re.ASCII,
        ):
            raise ValueError("Unsupported protocol PDF link")
        pages = [s.text for s in self.sections]
        if sum(map(len, pages)) > MAX_TEXT or not any(p.strip() for p in pages):
            raise ValueError("A protocol needs selectable text within the extraction limit")
        # Same UTF-8 encoding and page boundaries as JSON.stringify(pages).
        raw = json.dumps(pages, ensure_ascii=False, separators=(",", ":")).encode()
        if sha256(raw).hexdigest() != self.hash:
            raise ValueError("Protocol text does not match the pinned version")
        for n, section in enumerate(self.sections, 1):
            if section.page != str(n) or section.id != f"protocol:{self.hash}:p{n}":
                raise ValueError("Invalid protocol page identifier or page number")
        return self


def _protocol_pages(trial: Trial) -> dict[str, str]:
    # Keep the additive field out of legacy exports and snapshots.
    if "workflowProtocol" not in trial.model_fields_set:
        return {}
    doc = WorkflowProtocol.model_validate(trial.workflowProtocol)
    sources = (trial.model_extra or {}).get("sourceDocuments", [])
    if isinstance(sources, list):
        matches_sap = False
        matches_protocol = False
        for source in sources:
            if not isinstance(source, dict) or not source.get("sha256"):
                continue
            label = str(source.get("name", "")).lower()
            if label == "sap" and source["sha256"] == doc.pdfSha256:
                matches_sap = True
            if label == "protocol":
                count = source.get("pages")
                if source["sha256"] != doc.pdfSha256 or type(count) is not int or count != len(doc.sections):
                    raise ValueError("Use the matching edition of the bundled protocol")
                matches_protocol = True
        # Some registries file one complete PDF under both document types.
        if matches_sap and not matches_protocol:
            raise ValueError("Cannot use the SAP as the protocol")
    return {s.id: s.text for s in doc.sections}


class Criterion(Row):
    text: str
    importance: Literal["High", "Medium", "Low"]
    dimension: str
    scoring: Literal["Add", "Deduct"]


class Source(Row):
    model_config = ConfigDict(extra="forbid")
    time: Identifier
    model: Identifier


class QuestionSource(Source):
    evidenceIndex: Nonnegative | None


class DecisionLink(Row):
    revision: int = Field(ge=1)
    title: str
    rule: str
    scope: str
    exceptions: str


class Placement(Model):
    kind: Literal["new", "existing", "extend", "multiple"]
    source: Literal["manual", "local", "ai"]
    reason: str
    model: str | None = None


decision_links = TypeAdapter(list[DecisionLink])


class Question(Row):
    kind: Literal["extraction_only", "derivation_required"]
    element: str
    prompt: str
    criteria: list[Criterion]
    label: str

    @model_validator(mode="after")
    def source(self):
        if "aiSource" in self.model_fields_set:
            QuestionSource.model_validate(self.aiSource)
        if "placement" in self.model_fields_set:
            Placement.model_validate(self.placement)
        return self


class Evidence(Model):
    sectionId: str
    quote: str

    @model_validator(mode="after")
    def source(self):
        if "aiSource" in self.model_fields_set:
            Source.model_validate(self.aiSource)
        return self


def _check_protocol_refs(pages: dict[str, str], evidence: list[Evidence]):
    if not any(e.sectionId.startswith("protocol:") for e in evidence):
        return  # An existing SAP/notes snapshot retains its own source.
    for e in evidence:
        if not e.quote.strip() or e.quote not in pages.get(e.sectionId, ""):
            raise ValueError("Use an exact quote from the indicated page of this trial's pinned protocol")


class GuidedContent(Model):
    evidence: list[Evidence]


class GuidedSession(Model):
    trialId: Identifier
    draft: GuidedContent
    base: GuidedContent | None = None
    original: GuidedContent | None = None
    candidate: GuidedContent | None = None


guided_sessions = TypeAdapter(list[GuidedSession])


class Content(Model):
    title: str
    scope: str
    rule: str
    exceptions: str
    evidence: list[Evidence]
    questions: list[Question]
    category: str

    def check_ai_evidence(self):
        for q in self.questions:
            if "aiSource" in q.model_fields_set:
                i = q.aiSource["evidenceIndex"]
                if i is None or i >= len(self.evidence) or not self.evidence[i].quote.strip():
                    raise ValueError("Link each AI question to supporting evidence before submitting")


class Revision(Model):
    revision: int
    content: Content
    author: str
    submitted: str


class Decision(Content):
    id: Identifier
    projectId: Identifier
    trialId: Identifier
    status: Literal["draft", "review", "changes", "approved"]
    revision: int
    author: str
    updated: str
    history: list[Revision]

    def check_secondary_links(self, decisions: dict[str, "Decision"]):
        # A linked snapshot remains fixed when a later edit changes the referenced rule.
        for content in [self, *(h.content for h in self.history)]:
            for q in content.questions:
                if "linkedDecisions" not in q.model_fields_set:
                    continue
                links = decision_links.validate_python(q.linkedDecisions, strict=True)
                seen = {self.id}
                for link in links:
                    target = decisions.get(link.id)
                    if link.id in seen:
                        raise ValueError("Each secondary decision must be distinct from the primary and other links")
                    if not target or target.projectId != self.projectId or target.trialId != self.trialId:
                        raise ValueError("Linked decisions must belong to the same project and trial")
                    seen.add(link.id)


class Review(Row):
    decisionId: Identifier
    revision: int
    reviewer: str
    action: Literal["comment", "changes", "approved"]
    note: str
    target: str
    time: str


class ScoreRow(Row):
    score: float = Field(ge=0, le=1)
    earned: float = Field(ge=0)
    possible: float = Field(gt=0)


class Scores(Model):
    version: str
    mean: float = Field(ge=0, le=1)
    questions: list[ScoreRow]
    dimensions: dict[str, float]

    @model_validator(mode="after")
    def legacy_shape(self):
        # Preserve additive legacy fields, but never accept a relabeled v2 payload.
        if (self.version == "2"
                or self.model_fields_set & {"schemaVersion", "packageVersion", "revision", "weights", "rubricPenalty"}
                or any(q.model_fields_set & {"penalty", "counts"} for q in self.questions)):
            raise ValueError("Check the version and required v2 scorecard fields")
        return self


class ScoreRowV2(ScoreRow):
    model_config = ConfigDict(extra="forbid")
    penalty: float = Field(ge=0)
    counts: dict[Literal["pass", "fail", "unclear", "error"], Nonnegative] = Field(min_length=4)


class ScoresV2(Model):
    model_config = ConfigDict(extra="forbid")
    version: Literal["2"]
    schemaVersion: Literal["2"]
    packageVersion: str
    revision: str
    weights: dict[Literal["High", "Medium", "Low"], Annotated[
        float, Field(gt=0, le=MAX_WEIGHT)
    ]] = Field(min_length=3)
    rubricPenalty: float = Field(ge=0, le=1)
    mean: float = Field(ge=0, le=1)
    questions: list[ScoreRowV2] = Field(min_length=1)
    dimensions: dict[str, Annotated[float, Field(ge=0, le=1)]] = Field(min_length=1)

    @model_validator(mode="after")
    def check_policy(self):
        if (self.packageVersion, self.revision) != (V2_VERSION, V2_REVISION):
            raise ValueError("Unsupported scoring v2 provenance")
        if len({q.id for q in self.questions}) != len(self.questions):
            raise ValueError("Duplicate scored question")
        if not isclose(self.mean, sum(q.score for q in self.questions) / len(self.questions), rel_tol=1e-12):
            raise ValueError("Scoring v2 mean does not match the saved question scores")
        return self


class ScoredCriterion(Row):
    question: Identifier
    dimension: str
    text: str
    importance: Literal["High", "Medium", "Low"]
    criterionId: Identifier


class MappingRow(Model):
    question: Identifier
    questionId: Identifier
    decisionId: Identifier
    decision: str
    revision: int
    prompt: str
    evidence: list[Evidence]
    criteria: list[ScoredCriterion]


def _check_scoring_kinds(links: list[MappingRow]):
    # Historical Add-only mappings did not record polarity. Never fill a gap
    # in a new mapping where even one omitted Deduct could change the score.
    criteria = [c for q in links for c in q.criteria]
    if any("scoring" in c.model_fields_set for c in criteria):
        if any((c.model_extra or {}).get("scoring") not in ("Add", "Deduct") for c in criteria):
            raise ValueError("An explicit rubric needs Add or Deduct on every criterion")


class Receipt(Source):
    billing: Literal["chatgpt", "openai", "compatible"] | None = None
    operation: Literal["answer", "judge"]
    requestedModel: Identifier
    host: Identifier
    requestHash: Digest
    elapsedMs: Nonnegative
    status: Literal["completed"]
    inputTokens: Nonnegative | None
    outputTokens: Nonnegative | None


class AIRecord(Row):
    model_config = ConfigDict(extra="forbid")
    projectId: Identifier
    trialId: Identifier
    instructionHash: Digest
    rubricHash: Digest
    receipt: Receipt


class AnswerItem(Row):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^P-[0-9]{3}$")
    prompt: Text
    answer: Text
    code: str = Field(max_length=16_000)


class Attempt(AIRecord):
    taskId: Identifier
    items: list[AnswerItem] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def answer_call(self):
        ids = {item.id for item in self.items}
        if self.receipt.operation != "answer" or "P-000" in ids or len(ids) != len(self.items):
            raise ValueError("An AI attempt needs an answer receipt and unique question IDs")
        return self


class Mark(Row):
    model_config = ConfigDict(extra="forbid")
    verdict: Literal["pass", "fail", "unclear"]
    rationale: str = Field(max_length=1200, pattern=r"\S")


class Grade(AIRecord):
    attemptId: Identifier
    marks: list[Mark] = Field(min_length=1, max_length=80)
    links: list[MappingRow] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def judged_criteria(self):
        _check_scoring_kinds(self.links)
        criteria = [c.id for q in self.links for c in q.criteria]
        marks = {m.id for m in self.marks}
        if (self.receipt.operation != "judge" or len(marks) != len(self.marks)
                or len(criteria) != len(marks) or set(criteria) != marks):
            raise ValueError("An AI grade needs a judge receipt and one mark per distinct criterion")
        for q in self.links:
            if not q.criteria or any(c.question != q.question for c in q.criteria):
                raise ValueError("Each question needs matching AI grading criteria")
        return self


class Scorecard(Row):
    projectId: Identifier
    trialId: Identifier
    reviewer: str
    time: str
    mode: Literal["manual", "simulation", "ai"]
    taskId: Identifier
    instructionHash: Digest
    rubricHash: Digest
    links: list[MappingRow] = Field(min_length=1, max_length=100)
    scores: ScoresV2 | Scores
    answers: dict[str, str]
    verdicts: dict[str, Literal["pass", "fail", "unclear", "error"]]

    @model_validator(mode="after")
    def aligned_scores(self):
        if "gradeId" in self.model_fields_set and self.mode != "ai":
            raise ValueError("Only AI scorecards can reference a grade")
        if "attemptId" in self.model_fields_set and self.mode != "manual":
            raise ValueError("Only manual scorecards can reference an attempt directly")
        if [x.question for x in self.links] != [x.id for x in self.scores.questions]:
            raise ValueError("Scorecard questions must match the reviewed rubric")
        if {c.id for q in self.links for c in q.criteria} != set(self.verdicts):
            raise ValueError("Each criterion needs a verdict")
        if isinstance(self.scores, ScoresV2):
            self._check_v2_card(self.scores)
        return self

    def _check_v2_card(self, scores: ScoresV2):
        """Validate frozen v2 arithmetic using only this card's mapping and weights."""
        _check_scoring_kinds(self.links)
        validate_score_input({"criteria": [
            dict(id=c.id, question=c.question, importance=c.importance, dimension=c.dimension,
                 verdict=self.verdicts[c.id])
            for q in self.links for c in q.criteria
        ]})
        if len({(q.decisionId, q.questionId) for q in self.links}) != len(self.links):
            raise ValueError("Saved v2 scorecards require distinct questions")
        net, possible = Counter(), Counter()
        loss = 0.0
        for q, row in zip(self.links, scores.questions, strict=True):
            if not q.criteria or len({c.criterionId for c in q.criteria}) != len(q.criteria):
                raise ValueError("Invalid v2 question mapping")
            counts = dict.fromkeys(row.counts, 0)
            credit = total = penalty = 0.0
            earned, available, deductions = Counter(), Counter(), Counter()
            for c in q.criteria:
                if c.question != q.question:
                    raise ValueError("Scorecard criterion belongs to a different question")
                dimension = c.dimension or "extraction"
                vote = self.verdicts[c.id]
                counts[vote] += 1
                weight = scores.weights[c.importance]
                if (c.model_extra or {}).get("scoring") == "Deduct":
                    if vote == "fail":
                        penalty += weight
                        deductions[dimension] += weight
                    continue
                total += weight
                available[dimension] += weight
                if vote == "pass":
                    credit += weight
                    earned[dimension] += weight
            if available.keys() != {c.dimension or "extraction" for c in q.criteria}:
                raise ValueError("Each scored dimension needs an Add criterion")
            score = max(0.0, credit - penalty) / total
            loss += credit / total - score
            # Clamp within each question and dimension before pooling questions.
            for dimension, weight in available.items():
                net[dimension] += max(0.0, earned[dimension] - deductions[dimension])
                possible[dimension] += weight
            if (counts != row.counts or row.earned > row.possible or not isclose(row.earned, credit, rel_tol=1e-12)
                    or not isclose(row.possible, total, rel_tol=1e-12)
                    or not isclose(row.penalty, penalty, rel_tol=1e-12)
                    or not isclose(row.score, score, rel_tol=1e-12)):
                raise ValueError("Stored points or counts do not match the v2 rubric and verdicts")
        if not isclose(scores.rubricPenalty, loss / len(self.links), rel_tol=1e-12):
            raise ValueError("Stored v2 penalty does not match the mean loss after the zero floor")
        if possible.keys() != scores.dimensions.keys() or any(
            not isclose(scores.dimensions[d], net[d] / n, rel_tol=1e-12) for d, n in possible.items()
        ):
            raise ValueError("The v2 dimension scores do not match the saved criteria")


def _iso_time(value: str) -> datetime:
    # Earlier scorecards can have just an ISO date or no timezone.
    try:
        stamp = datetime.fromisoformat(value)
    except ValueError:
        raise ValueError("Feedback and linked retests need valid ISO timestamps") from None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


class FeedbackEvent(Row):
    model_config = ConfigDict(extra="forbid")
    reportId: Identifier
    criterionId: Identifier
    questionId: Identifier
    author: str = Field(max_length=512, pattern=r"\S")
    time: str = Field(max_length=64, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}")
    kind: Literal["note", "revision", "resolve", "reopen"]
    cause: Literal["answer", "rubric", "evidence", "question", "other"]
    note: Text
    before: str | None = Field(default=None, max_length=16_000)
    after: str | None = Field(default=None, max_length=16_000)
    agent: str | None = None
    retestId: Identifier | None = None

    @model_validator(mode="after")
    def event_fields(self):
        _iso_time(self.time)
        if any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Omit unused feedback fields instead of sending null")
        if self.agent is not None and (
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,199}", self.agent)
            or "://" in self.agent or self.agent.lower().startswith(("sk-", "sk_", "bearer"))
        ):
            raise ValueError("Feedback agent must be a model name only")
        return self


scorecards = TypeAdapter(list[Scorecard])
attempts = TypeAdapter(list[Attempt])
grades = TypeAdapter(list[Grade])
feedback = TypeAdapter(list[FeedbackEvent])


def _check_feedback(extra: dict, cards: list[Scorecard]) -> None:
    events = feedback.validate_python(extra.get("feedback", []), strict=True)
    if not events:
        return
    if len({e.id for e in events}) != len(events):
        raise ValueError("Duplicate feedback event IDs")

    # Report snapshots survive edits to the current decision. Public P-001 and
    # criterion positions can change when the next task is compiled.
    reports = {c.id: c for c in cards if c.mode != "simulation"}
    indexed = {}
    snapshots = {}
    for card in reports.values():
        for q in card.links:
            for c in q.criteria:
                key = (card.id, q.questionId, c.criterionId)
                scope = (card.projectId, card.trialId, q.decisionId)
                indexed[key] = scope if key not in indexed and c.question == q.question else None
                snapshots[key] = (q.revision, c.text.strip())

    closed = set()
    revised = {}
    for event in events:
        key = (event.reportId, event.questionId, event.criterionId)
        target = indexed.get(key)
        if not target:
            raise ValueError("Feedback needs a unique question and criterion on a non-simulation scorecard")
        if (key in closed) != (event.kind == "reopen"):
            raise ValueError("Feedback is append-only. Reopen a resolved finding before adding notes.")
        if event.kind == "reopen":
            closed.remove(key)
        if event.kind == "revision":
            if (event.before != snapshots[key][1] or not event.after or not event.after.strip()
                    or event.before == event.after.strip()):
                raise ValueError("A revision must identify the original and changed wording")
            revised[key] = _iso_time(event.time)
        elif event.before is not None or event.after is not None or event.agent is not None:
            raise ValueError("Only a revision can contain changed wording or an authoring model")
        if event.kind == "resolve":
            if key in revised and not event.retestId:
                raise ValueError("A revision requires a follow-up scorecard before resolution")
            closed.add(key)
        elif event.retestId:
            raise ValueError("Link a follow-up when resolving a finding")
        if event.retestId is None:
            continue
        followup = (event.retestId, event.questionId, event.criterionId)
        if indexed.get(followup) != target:
            raise ValueError("Retest must match the original project, trial, decision, question and criterion")
        scored = _iso_time(reports[event.retestId].time)
        if scored <= _iso_time(reports[event.reportId].time):
            raise ValueError("A retest must be scored later than the original scorecard")
        version, text = snapshots[followup]
        base_version, original = snapshots[key]
        if version < base_version or (key in revised and (
                scored <= revised[key] or version == base_version or text == original)):
            raise ValueError("Retest the revised wording on a later version before resolution")


def _check_ai(extra: dict, projects: dict, cards: list[Scorecard], protocols: dict[str, dict[str, str]]) -> None:
    def indexed(key, adapter):
        rows = adapter.validate_python(extra.get(key, []), strict=True)
        index = {r.id: r for r in rows}
        if len(index) != len(rows) or any(r.trialId not in projects.get(r.projectId, ()) for r in rows):
            raise ValueError(f"Duplicate IDs or unknown project trial in {key}")
        return index

    def context(row):
        return row.projectId, row.trialId, row.instructionHash

    def matches_attempt(row, run):
        # A revised private rubric may be applied to the same public instructions.
        return (run is not None and context(row) == context(run)
                and [(q.question, q.prompt) for q in row.links] == [(i.id, i.prompt) for i in run.items])

    runs = indexed("aiAttempts", attempts)
    judgments = indexed("aiGrades", grades)
    for record in [*judgments.values(), *cards]:
        for link in record.links:
            _check_protocol_refs(protocols.get(record.trialId, {}), link.evidence)
    for grade in judgments.values():
        if not matches_attempt(grade, runs.get(grade.attemptId)):
            raise ValueError("An AI grade must match its original attempt, question order and prompts")
    for card in cards:
        fields = card.model_extra or {}
        if card.mode == "ai":
            key = fields.get("gradeId")
            grade = judgments.get(key) if isinstance(key, str) else None
            if (not grade or context(card) != context(grade) or card.rubricHash != grade.rubricHash
                    or card.links != grade.links or card.verdicts != {m.id: m.verdict for m in grade.marks}):
                raise ValueError("An AI scorecard must preserve its linked grade, rubric and marks")
            run = runs[grade.attemptId]
        elif "attemptId" in fields:
            key = fields["attemptId"]
            run = runs.get(key) if isinstance(key, str) else None
            if not matches_attempt(card, run):
                raise ValueError("A manual review must match its linked attempt, question order and prompts")
        else:
            continue
        if card.taskId != run.taskId or card.answers != {i.id: i.answer for i in run.items}:
            raise ValueError("A linked scorecard must preserve its original task and answers")


class Studio(Model):
    projects: list[Project]
    trials: list[Trial]
    decisions: list[Decision]
    reviews: list[Review]

    @model_validator(mode="after")
    def check_links(self):
        if not self.projects or any(not p.name.strip() for p in self.projects):
            raise ValueError("At least one named project is required")
        if any(not t.sections for t in self.trials):
            raise ValueError("Each trial needs a source document")
        if any(t.sourceUrl and not re.match(r"^https?://", t.sourceUrl, re.I) for t in self.trials):
            raise ValueError("Only HTTP and HTTPS reference links are supported")
        for name in ("projects", "trials", "decisions", "reviews"):
            rows = getattr(self, name)
            if len({r.id for r in rows}) != len(rows):
                raise ValueError(f"Duplicate identifiers in {name}")
        sections = {t.id: {s.id for s in t.sections} for t in self.trials}
        protocols = {t.id: _protocol_pages(t) for t in self.trials}
        projects = {p.id: set(p.trialIds) for p in self.projects}
        for project in self.projects:
            sessions = guided_sessions.validate_python((project.model_extra or {}).get("guided", []), strict=True)
            for session in sessions:
                if session.trialId not in projects[project.id] or session.trialId not in protocols:
                    raise ValueError("Guided work needs a trial in this project")
                for draft in (session.draft, session.base, session.original, session.candidate):
                    if draft:
                        _check_protocol_refs(protocols[session.trialId], draft.evidence)
        # Earlier workspace snapshots omit this field. Preserve that format on restore.
        cards = scorecards.validate_python((self.model_extra or {}).get("calibrations", []), strict=True)
        if len({c.id for c in cards}) != len(cards):
            raise ValueError("Duplicate scorecard IDs")
        if any(r.trialId not in projects.get(r.projectId, set()) for r in cards):
            raise ValueError("A scorecard refers to an unknown trial")
        _check_ai(self.model_extra or {}, projects, cards, protocols)
        _check_feedback(self.model_extra or {}, cards)
        for ids in projects.values():
            if ids.difference(sections):
                raise ValueError("A project refers to a missing trial")
        decisions = {d.id: d for d in self.decisions}
        for d in self.decisions:
            if d.trialId not in projects.get(d.projectId, set()):
                raise ValueError("Decision must reference a trial in its project")
            d.check_secondary_links(decisions)
            _check_protocol_refs(protocols[d.trialId], d.evidence)
            for record in d.history:
                _check_protocol_refs(protocols[d.trialId], record.content.evidence)
                record.content.check_ai_evidence()
            if d.status != "draft":
                if not d.history or d.history[-1].revision != d.revision or d.history[-1].author != d.author:
                    raise ValueError("A submission must have a matching revision")
                if any(getattr(d, k) != getattr(d.history[-1].content, k) for k in Content.model_fields):
                    raise ValueError("Start a new draft before editing a locked revision")
            if d.status in {"approved", "changes"} and not any(
                r.action == d.status and r.revision == d.revision and r.decisionId == d.id
                and r.reviewer.strip() and r.reviewer.strip().casefold() != d.author.strip().casefold()
                for r in self.reviews
            ):
                raise ValueError("A review decision requires a second local display name")
            for evidence in d.evidence:
                ref = evidence.sectionId
                # Full text is served page by page separately from the notes.
                if (not ref or ref in sections[d.trialId] or ref in protocols[d.trialId]
                        or re.fullmatch(r"page-[1-9][0-9]*", ref)):
                    continue
                raise ValueError("Evidence refers to a missing source section")
        if any(r.decisionId not in decisions for r in self.reviews):
            raise ValueError("Review refers to a missing decision")
        return self


class Snapshot(Model):
    version: int = Field(ge=1, lt=2**63-1)
    data: Studio
