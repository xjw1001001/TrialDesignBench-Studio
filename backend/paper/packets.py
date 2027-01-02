"""Build disjoint, role-specific inputs from pinned records; never accept client-authored packets."""
from __future__ import annotations

from copy import deepcopy
import re
import unicodedata

from ..score_task import score_task
from ..scoring_policy import resolve
from .store import check, digest

MIXED_ADAPTER = "paper.mixed.v2"

ELEMENTS = ("Hypotheses/Endpoints", "Multiplicity control", "Interim analyses",
            "Sample size and power", "Others")


def _require_source_adds(qid, source):
    criteria = source.get("criteria") if isinstance(source, dict) else None
    check(isinstance(criteria, list) and criteria
          and all(isinstance(c, dict) and c.get("scoring") == "Add" for c in criteria),
          f"{qid} has Deduct or unsupported criteria. Paper testing requires an Add-only rubric. "
          "Keep the complete original for review.", 409)


def _require_item_adds(item):
    # Working items have implicit Add criteria. Reject explicit alternative kinds.
    check(all(c.get("scoring", "Add") == "Add" for c in item["criteria"]),
          f"{item['id']} requires an Add-only paper rubric.", 409)


def require_add_only(v):
    """Pre-PR4 imports could omit Deduct rows. Never grade their partial rubric again."""
    for item in v["items"]:
        key = item["id"]
        original = v.get("origins", {}).get(key, {}).get("original")
        if original is not None:
            _require_source_adds(key, original)
        _require_item_adds(item)


def explicit(item):
    return any("scoring" in c for c in item["criteria"])


def _check_kinds(criteria):
    check(all(c.get("scoring") in ("Add", "Deduct") for c in criteria)
          and any(c["scoring"] == "Add" for c in criteria)
          and not any(c["scoring"] == "Deduct" and c.get("checks") for c in criteria),
          "Use explicit scoring kinds, at least one Add and no split Deduct checks.", 409)


def require_rubric(v):
    # Never infer a mixed contract from an old, possibly lossy Add projection.
    if "scoreAdapter" not in v:
        require_add_only(v)
        check(not any(explicit(item) for item in v["items"]),
              "Explicit criteria require a versioned paper contract.", 409)
        return
    check(v["scoreAdapter"] == MIXED_ADAPTER and v.get("scoreChannel") == "2"
          and any(explicit(item) for item in v["items"]),
          "Unsupported paper scoring contract.", 409)
    for item in v["items"]:
        origin = v.get("origins", {}).get(item["id"])
        if explicit(item):
            _check_kinds(item["criteria"])
            if origin:
                ids = [c["id"] for c in origin["original"]["criteria"]]
                check(ids == origin["criterionIds"] and len(set(ids)) == len(ids),
                      "The original paper criterion mapping is incomplete.", 409)
        elif origin:
            _require_source_adds(item["id"], origin["original"])


def import_items(snapshot, project, trial, baseline, selected, *, mixed=False):
    """Intake versions must never be mixed just because they have the same prompt number."""
    items, origins = [], {}
    sections = {s["id"]: (i, s["text"]) for i, s in enumerate(trial["workflowProtocol"]["sections"], 1)}
    for decision in snapshot["decisions"]:
        if decision["projectId"] != project or decision["trialId"] != trial["id"]:
            continue
        origin = decision.get("intake") or {}
        if origin.get("hash", "") != baseline:
            continue
        for q in decision["questions"]:
            ref = [decision["id"], q["id"]]
            if ref not in selected:
                continue
            qid = origin.get("promptId") or f"L-{len(items)+1:03d}"
            check(qid not in origins and bool(re.fullmatch(r"[A-Za-z0-9_-]{1,64}", qid)), "Duplicate or invalid question ID.")
            signed = mixed and any(c.get("scoring") == "Deduct" for c in q["criteria"])
            if signed:
                check(resolve()[1]["scoringVersion"] == "2", "Mixed paper intake requires scoring v2.", 409)
                _check_kinds(q["criteria"])
                check(len({c["id"] for c in q["criteria"]}) == len(q["criteria"]),
                      "Use unique original criterion IDs.", 409)
            else:
                _require_source_adds(qid, q)
            criteria = [{"id": f"C{i+1:03d}", "text": c["text"], "dimension": c["dimension"],
                         "importance": c["importance"], "checks": [],
                         **({"scoring": c["scoring"]} if signed else {})}
                        for i, c in enumerate(q["criteria"])]
            evidence = []
            for e in decision["evidence"]:
                found = sections.get(e["sectionId"])
                if found and e["quote"].strip() and e["quote"] in found[1]:
                    evidence.append({"doc": "Protocol", "page": found[0], "quote": e["quote"]})
            item = dict(id=qid, label=q["label"].strip() or decision["title"] or qid,
                        prompt=q["prompt"], kind=q["kind"], element=q["element"],
                        referenceAnswer=q.get("referenceAnswer", ""), rule=decision["rule"],
                        evidence=evidence, criteria=criteria)
            items.append(item)
            origins[qid] = dict(decisionId=ref[0], questionId=ref[1], revision=decision["revision"],
                                digest=digest(item), original=deepcopy(q), criterionIds=[c["id"] for c in q["criteria"]])
    check(len(items) == len(selected), "Questions changed or are from another submission. Save the study and reload.", 409)
    return sorted(items, key=lambda x: x["id"]), origins


def pages_for(documents, include_sap=True):
    return [dict(doc=doc, page=i, text=text) for doc, body in documents.items()
            if doc == "Protocol" or include_sap for i, text in enumerate(body["pages"], 1) if text.strip()]


def public_text(documents, include_sap):
    return "\n\n".join(f"{p['doc']} · p. {p['page']}\n{p['text']}" for p in pages_for(documents, include_sap))


def _normal(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def check_prompt(item, items):
    """Defense in depth for literal author copy/paste; the actual wire preview is still required."""
    prompt = _normal(item["prompt"])
    for other in items:
        private = [other["referenceAnswer"], other["rule"]]
        for c in other["criteria"]:
            private.extend([c["text"], *c["checks"]])
        for value in private:
            needle = _normal(value)
            check(len(needle) < 12 or needle not in prompt, "A public question contains private scoring or author text.")


def document_for(version, documents, item):
    visible = item["id"] in version["sapIds"]
    original = version.get("origins", {}).get(item["id"], {}).get("original", {})
    check(item["evidence"] or original.get("prompt") == item["prompt"],
          f"{item['id']} needs a linked source passage before testing a new or rewritten question.")
    check(not visible or "SAP" in documents, "Attach an SAP before sharing it.")
    if not visible:
        check(not any(e["doc"] == "SAP" for e in item["evidence"]),
              f"{item['id']} cites an unavailable SAP. Review its source scope or revise the evidence.")
    check_prompt(item, version["items"])
    text = public_text(documents, visible)
    check(len(text) <= 600_000, "Public materials exceed 600,000 characters. Pin a shorter source.")
    return text


def public_key(item, docs, visible):
    # No private author data participates in the public identity.
    return digest([item["prompt"], docs["Protocol"], docs.get("SAP") if visible else None, "paper.single.v1"])


def mark_key(item, answer, origin=None):
    key = [answer["receipt"]["id"], judge_packet(item, answer["value"]["answers"][0])]
    if explicit(item):
        # A position in a judge packet is not a stable criterion identity.
        key.extend([MIXED_ADAPTER, item["kind"], item["criteria"], (origin or {}).get("criterionIds")])
    return digest(key)


def answer_packet(document, item):
    # Local ID is deliberately constant. No numbering from another item or revision enters a request.
    return {"instruction": document, "questions": [{"id": "P-001", "prompt": item["prompt"]}]}


def check_rows(item):
    rows = []
    signed = explicit(item)
    if signed:
        _check_kinds(item["criteria"])
    for i, c in enumerate(item["criteria"], 1):
        for j, text in enumerate(c["checks"] or [c["text"]], 1):
            row = dict(id=f"P-001/C{i:03d}/S{j:02d}", text=text, dimension=c["dimension"])
            if signed:
                row["scoring"] = c["scoring"]
            rows.append((c["id"], row))
    check(0 < len(rows) <= 80, "A single question must have between 1 and 80 checks.")
    return rows


def judge_packet(item, answer):
    if explicit(item):
        check(resolve()[1]["scoringVersion"] == "2", "Explicit paper judging requires scoring v2.", 409)
    return _judge_payload(item, answer)


def _judge_payload(item, answer):
    """Canonical fields for an active request or read-only archived receipt verification."""
    return {"questions": [{"id": "P-001", "prompt": item["prompt"], "answer": answer["answer"],
                           "code": answer["code"], "criteria": [row for _, row in check_rows(item)]}]}


def reduced_marks(item, value):
    verdicts = {entry["id"]: entry for entry in value["verdicts"]}
    grouped = {}
    checks = check_rows(item)
    check(len(verdicts) == len(value["verdicts"])
          and set(verdicts) == {row["id"] for _, row in checks}
          and all(v["verdict"] in ("pass", "fail", "unclear") for v in verdicts.values()),
          "The grading reply does not match the paper checks.", 409)
    for cid, row in checks:
        grouped.setdefault(cid, []).append(verdicts[row["id"]])
    return {cid: {"verdict": next(name for name in ("fail", "unclear", "pass")
                                   if any(m["verdict"] == name for m in marks)), "checks": marks}
            for cid, marks in grouped.items()}


def grade_summary(items, reviews, *, config=None, details=None):
    rows, keys = [], []
    mixed = any(explicit(q) for q in items)
    for item in items:
        info = reviews[item["id"]]
        if "marks" not in info:
            continue
        keys.append(item["id"])
        qid = f"P-{len(keys):03d}"
        if explicit(item):
            _check_kinds(item["criteria"])
        for i, c in enumerate(item["criteria"], 1):
            rows.append(dict(id=f"{qid}/C{i:03d}", question=qid, dimension=c["dimension"],
                             importance=c["importance"], verdict=info["marks"][c["id"]]["verdict"],
                             **({"scoring": c.get("scoring", "Add")} if mixed else {})))
    if not rows:
        return None
    try:
        if mixed:
            from ..scoring_contract import score_rows
            score = score_rows(rows, config=config)
        else:
            score = score_task({"criteria": rows}, config=config)
    except RuntimeError:
        return {"unavailable": True}
    if details is not None:
        details.update(score)
    for k, result in zip(keys, score["questions"], strict=True):
        reviews[k]["score"] = result["score"]
        if mixed:
            reviews[k].update({field: result[field] for field in ("earned", "possible", "penalty", "counts")})
    return dict(version=score["version"], graded=len(keys),
                mean=score["mean"] if len(keys) == len(items) else None)


def study_payload(pages, counts, items, topics):
    # Prioritise pages cited by mapped topics without modifying the quoted page text.
    refs = {(e["doc"], e["page"]) for t in topics for e in t["evidence"]}
    ordered = sorted(pages, key=lambda p: (p["doc"], p["page"]) not in refs)
    indices = {(p["doc"], p["page"]): i for i, p in enumerate(ordered)}
    focus = []
    for topic in topics:
        refs = {(e["doc"], e["page"]) for e in topic["evidence"]}
        if refs and refs <= indices.keys():
            focus.append(dict(title=topic["title"], element=topic["element"],
                              sourceIndices=sorted(indices[ref] for ref in refs)))
    payload = {"evidence": [p["text"] for p in ordered], "difficulty": "hard",
            "quotas": [dict(element=e, count=n) for e, n in zip(ELEMENTS, counts) if n],
            "existing": [item["prompt"][:1200] for item in items][:100]}
    if focus:
        payload["focus"] = focus
    return payload, ordered


def draft_changes(drafts, pages, prior):
    taken = set(prior)
    changes = []
    for entry in drafts:
        i = 1
        while f"N-{i:02d}" in taken:
            i += 1
        qid = f"N-{i:02d}"
        taken.add(qid)
        q = entry["question"]
        evidence = [dict(doc=pages[e["sourceIndex"]]["doc"], page=pages[e["sourceIndex"]]["page"],
                         quote=e["quote"]) for e in entry["quotes"]]
        item = dict(id=qid, label=q["label"], element=q["element"], kind=q["kind"], prompt=q["prompt"],
                    rule=entry["rule"], referenceAnswer=entry["referenceAnswer"], evidence=evidence,
                    criteria=[dict(c, id=f"C{j:03d}", checks=[]) for j, c in enumerate(q["criteria"], 1)])
        changes.append(dict(op="add_item", item=item, reason=entry["title"]))
    return changes
