"""Optional, private difficulty diagnostics for one immutable paper question.

Only the paper ID and the screen's own event and job IDs bind the comparison.
Neither the chosen outcomes nor the solver labels are included in a model input.
"""
from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from packages.tdb_assist.screen import screen_models
from .packets import answer_packet, document_for, explicit, grade_summary, judge_packet, reduced_marks
from .store import check

_Id = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]


class _Action(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)
    owner: str = Field(min_length=1, max_length=512, pattern=r"\S")
    itemId: _Id


class ScreenPlan(_Action):
    models: list[str] = Field(min_length=2, max_length=2)
    keys: list[_Id] = Field(min_length=1, max_length=2)
    screenId: _Id | None = None


class ScreenDecision(_Action):
    screenId: _Id
    note: str = Field(min_length=1, max_length=16_000, pattern=r"\S")


def _item(v, item_id):
    item = next((q for q in v["items"] if q["id"] == item_id), None)
    check(item, "Select a question in this version.")
    return item


def _key(plan, slot, answer=None):
    key = f"{plan['itemId']}:{plan['id']}:{slot}"
    return key if answer is None else key + ":" + answer["receipt"]["id"]


def _comparison(item, plan, jobs, *, legacy, config=None):
    entries, attempts = [], []
    unclear = False
    for slot, model in enumerate(plan["models"]):
        entry = dict(model=model)
        entries.append(entry)
        kept = plan["kept"][slot]
        answer = jobs.get(("screen_answer", kept.get("answer") or _key(plan, slot)))
        if not answer:
            continue
        receipt = answer["receipt"]
        check(receipt["model"] == receipt["requestedModel"] == model,
              "The recorded answer does not match its locked model.", 409)
        entry["answer"] = answer
        grade = jobs.get(("screen_judge", kept.get("grade") or _key(plan, slot, answer)))
        if not grade:
            continue
        entry["grade"] = grade
        if legacy:
            continue
        marks = reduced_marks(item, grade["value"])
        entry["marks"] = marks
        # The conclusion tests only positive outcomes. Deductions affect net
        # scores and the 90% decision, never which conclusions were solved.
        rows = [dict(c, verdict=marks[c["id"]]["verdict"]) for c in item["criteria"]
                if c.get("scoring", "Add") == "Add"]
        attempts.append(dict(model=model, requestedModel=receipt["requestedModel"], criteria=rows))
        # A split criterion can have both a failing and an unresolved check.
        unclear |= any(row["verdict"] == "unclear" for row in grade["value"]["verdicts"])

    view = dict(id=plan["id"], at=plan["at"], owner=plan["owner"], itemId=item["id"],
                models=plan["models"], keys=plan["keys"], entries=entries)
    if legacy:
        # The original grades exist, but the historical score and conclusion were never stored.
        return dict(view, status="legacy")
    diagnostic = screen_models(plan["models"], attempts, plan["keys"])
    for entry in entries:
        result = diagnostic["models"].get(entry["model"])
        if result:
            entry.update(score=result["score"], conclusion=result["conclusion"])
            if explicit(item):
                summary = grade_summary([item], {item["id"]: entry}, config=config)
                check(summary.get("version") == "2", "Scoring v2 is required for this screen.", 409)
    status = "check_judging" if unclear and len(attempts) == 2 else diagnostic["status"]
    if explicit(item) and status in ("revise", "check_partial"):
        status = "revise" if all(e["score"] >= 0.9 for e in entries) else "check_partial"
    return dict(view, status=status)


def screens(v, events, current, *, legacy=False, config=None):
    """Project only this edition's screen jobs. Never use carried or ordinary results."""
    plans = {e["itemId"]: e for e in events if e["type"] == "screen"}
    if not plans:
        return {}
    notes = {e["screenId"]: e for e in events if e["type"] == "screen_decision"}
    jobs = {}
    for r in current:  # completed jobs, in insertion order
        if r["stage"] in ("screen_answer", "screen_judge"):
            jobs.setdefault((r["stage"], r["key"]), r)
    result = {}
    for item in v["items"]:
        plan = plans.get(item["id"])
        if not plan:
            continue
        view = _comparison(item, plan, jobs, legacy=legacy, config=config)
        note = notes.get(plan["id"])
        if note:
            view["decision"] = {k: note[k] for k in ("owner", "note", "at")}
        result[item["id"]] = view
    return result


def _active(wb, v, body):
    wb.open(v)
    wb.idle(v)
    current = screens(v, wb.db.events(v["id"]), wb.jobs.results(v["id"])).get(body.itemId)
    check((current and current["id"]) == body.screenId,
          "This screen has changed. Reopen the question.", 409)
    return current


def lock(wb, v, body):
    """Called under the workbench lock. A replacement may only fix unanswered slots."""
    item = _item(v, body.itemId)
    prior = _active(wb, v, body)
    document_for(v, wb.documents(v), item)
    high = {c["id"] for c in item["criteria"]
            if c["importance"] == "High" and c.get("scoring", "Add") == "Add"}
    check(len(set(body.keys)) == len(body.keys) and set(body.keys) <= high,
          "Choose one or two distinct High Add criteria for this question.")
    check(all(wb.service._valid_model(m) for m in body.models)
          and body.models[0].casefold() != body.models[1].casefold(),
          "Choose two distinct model IDs.")
    kept = [{}, {}]
    for slot, model in enumerate(body.models):
        old = prior and prior["entries"][slot]
        if old and "answer" in old:
            check(model == old["model"] and prior["keys"] == body.keys,
                  "Keep the locked criteria and every completed answer for this version.", 409)
            kept[slot] = {k: old[k]["key"] for k in ("answer", "grade") if k in old}
        elif wb.service.plan.current:
            check(model in {m["slug"] for m in wb.service.plan.models},
                  "Choose models available on this ChatGPT connection.")
    check(not prior or prior["models"] != body.models or prior["keys"] != body.keys,
          "This screen is already locked.", 409)
    wb.db.record(v["id"], dict(type="screen", **body.model_dump(), kept=kept))
    return {"ok": True}


def decide(wb, v, body):
    screen = _active(wb, v, body)
    check(screen and screen["status"] != "pending", "Grade both screen answers first.", 409)
    wb.db.record(v["id"], dict(type="screen_decision", **body.model_dump()))
    return {"ok": True}


def request(v, docs, views, body):
    """Build one ordinary role request, with a screen-only key and server-selected model."""
    check(body.stage in ("screen_answer", "screen_judge") and len(body.ids) == 1
          and type(body.slot) is int and body.slot in (0, 1)
          and not body.fresh and not body.feedback and not body.counts,
          "Choose one screen question and model slot.")
    item = _item(v, body.ids[0])
    screen = views.get(item["id"])
    check(screen and body.screenId == screen["id"], "Reopen the current screen for this version.", 409)
    entry = screen["entries"][body.slot]
    document = document_for(v, docs, item)
    answer = entry.get("answer")
    if body.stage == "screen_answer":
        check(not answer, "This model already answered the question.", 409)
        return _key(screen, body.slot), "answer", answer_packet(document, item), entry["model"]
    check(answer and "grade" not in entry, "Select an ungraded screen answer.", 409)
    judge = next((e["grade"]["receipt"]["requestedModel"] for e in screen["entries"] if "grade" in e), None)
    payload = judge_packet(item, answer["value"]["answers"][0])
    return _key(screen, body.slot, answer), "judge", payload, judge
