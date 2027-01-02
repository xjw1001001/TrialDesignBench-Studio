"""Shared v2 arithmetic for server-owned grading rows. No public input parsing."""
from __future__ import annotations

from .score_task import _score, _validate
from .scoring_policy import resolve


def score_rows(rows, *, config=None):
    """Score complete ordered rows assembled from a validated private source."""
    native, policy = resolve(config)
    if policy["scoringVersion"] != "2":
        raise ValueError("Explicit criterion polarity requires scoring v2.")
    criteria, kinds, questions, credit = [], {}, set(), set()
    for row in rows:
        item = dict(row)
        kind = item.pop("scoring", None)
        if kind not in ("Add", "Deduct"):
            raise ValueError("Each grading row needs an explicit Add or Deduct kind.")
        criteria.append(item)
        key, question = item.get("id"), item.get("question")
        if not isinstance(key, str) or not isinstance(question, str):
            raise ValueError("Every grading row needs a criterion ID and a question ID.")
        kinds[key] = kind
        questions.add(question)
        if kind == "Add":
            credit.add(question)
    if credit != questions:
        raise ValueError("Every scored question requires at least one Add criterion.")
    return _score(_validate({"criteria": criteria}), kinds, native, policy)
