"""Private, content-addressed v2 compiler outputs. Never read them to display a saved card."""
from __future__ import annotations

from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import sqlite3

from .compile_task import compile_private_bytes
from .score_task import score_rubric
from .scoring_policy import resolve

_KEYS = ("taskId", "instructionHash", "rubricHash")
_REBUILD = "The private grading contract is unavailable or has changed. Rebuild this local task."


def _identity(obj):
    identity = tuple(obj.get(k) for k in _KEYS)
    if not all(isinstance(s, str) and s for s in identity):
        raise ValueError(_REBUILD)
    return identity


def _policy():
    _, policy = resolve()
    if policy["scoringVersion"] != "2":
        raise ValueError("Compiled grading requires the matching v2 environment.")
    return json.dumps(dict(policy, adapter="compiled.v2"), sort_keys=True, allow_nan=False)


def _binding(identity, policy):
    return sha256(json.dumps([*identity, policy], ensure_ascii=False).encode()).hexdigest()


def _file(folder):
    return Path(folder) / "compiled-rubrics.sqlite3"


def compile_local(folder, payload):
    policy = _policy()
    task, _, raw = compile_private_bytes(payload)
    identity = _identity(task)
    binding = _binding(identity, policy)
    path = _file(folder)
    path.parent.mkdir(exist_ok=True, parents=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS rubrics (
            task TEXT, instruction TEXT, rubric TEXT, policy TEXT NOT NULL,
            binding TEXT NOT NULL, raw BLOB NOT NULL, PRIMARY KEY(task,instruction,rubric))""")
        db.execute("INSERT OR IGNORE INTO rubrics VALUES (?,?,?,?,?,?)", (*identity, policy, binding, raw))
        if _fetch(db, identity) != (policy, binding, raw):
            raise ValueError(_REBUILD)
    return task


def _fetch(db, identity):
    return db.execute("SELECT policy,binding,raw FROM rubrics WHERE task=? AND instruction=? AND rubric=?",
                      identity).fetchone()


def _load(folder, identity, *, optional=False):
    path = _file(folder)
    record = None
    if path.is_file():
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            record = _fetch(db, identity)
    if not record:
        if optional:
            return None
        raise ValueError(_REBUILD)
    policy, binding, raw = record
    if (policy != _policy() or binding != _binding(identity, policy)
            or not isinstance(raw, bytes) or sha256(raw).hexdigest() != identity[2]):
        raise ValueError(_REBUILD)
    from trialdesignbench.schema import RubricSet
    rubric = RubricSet.model_validate_json(raw)
    if rubric.task_id != identity[0]:
        raise ValueError(_REBUILD)
    return rubric


def score_compiled(folder, body):
    if set(body) != {*_KEYS, "verdicts"}:
        raise ValueError("Supply the compiled task identity and exactly one verdict per ID.")
    rubric = _load(folder, _identity(body))
    return score_rubric(rubric, body["verdicts"])


def verify_proposed_card(folder, card):
    """Validate new linked cards only. Earlier Add-only previews had no compiler registry."""
    links = card["links"]
    explicit = any("scoring" in c for link in links for c in link["criteria"])
    rubric = _load(folder, _identity(card), optional=not explicit)
    if rubric is None:
        return
    for q, link in zip(rubric.questions, links, strict=True):
        if (link["question"], link["prompt"]) != (q.question.id, q.question.question):
            raise ValueError(_REBUILD)
        expected = [(c.criterion_id, c.criterion, c.importance, r.dimension, c.scoring)
                    for r in q.rubrics for c in r.criteria]
        actual = [(c["id"], c["text"], c["importance"], c["dimension"], c.get("scoring", "Add"))
                  for c in link["criteria"]]
        if expected != actual:
            raise ValueError(_REBUILD)
    if score_rubric(rubric, card["verdicts"]) != card["scores"]:
        raise ValueError("The proposed score differs from its private rubric and verdicts.")


def score_guided(body):
    """A draft diagnostic. Never create an official card or persist client-provided rubrics."""
    from .models import Question
    from .scoring_contract import score_rows
    from packages.tdb_assist.screen import conclusion
    if set(body) - {"question", "verdicts", "keyIds"} or not isinstance(body.get("verdicts"), dict):
        raise ValueError("Supply a draft question, verdicts and optional key conclusions.")
    try:
        question = Question.model_validate(body.get("question"))
    except ValueError as exc:
        raise ValueError("Check the draft question and its criteria.") from exc
    criteria, marks = question.criteria, body["verdicts"]
    if not 1 <= len(criteria) <= 80 or len(criteria) != len(marks) or {c.id for c in criteria} != marks.keys():
        raise ValueError("Supply one verdict per distinct draft criterion.")
    if any(not c.text.strip() or (not c.dimension) != (question.kind == "extraction_only") for c in criteria):
        raise ValueError("Check the criterion text and dimensions.")
    rows = [dict(id=f"P-001/C-{i:03d}", question="P-001", dimension=c.dimension, importance=c.importance,
                 scoring=c.scoring, verdict=marks[c.id]) for i, c in enumerate(criteria, 1)]
    result = score_rows(rows)
    if "keyIds" in body:
        keys = [dict(row, id=c.id) for row, c in zip(rows, criteria, strict=True) if c.scoring == "Add"]
        result["conclusion"] = conclusion(keys, body["keyIds"])
    return result
