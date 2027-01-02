"""Read saved decisions only. No dependency on compiled tasks, grades or model providers."""

import hashlib
import json
import re

from ..models import WorkflowProtocol
from .model import DIMENSIONS, Family, Model, Text, check, digest


class Selection(Model):
    project: Text
    decision: Text
    question: Text
    revision: int


def catalog(data):
    projects = {p["id"]: p for p in data["projects"]}
    studies = {t["id"]: t["name"] for t in data["trials"]}
    return [
        {
            "project": d["projectId"],
            "decision": d["id"],
            "revision": d["revision"],
            "question": q["id"],
            "label": " · ".join(
                [
                    projects[d["projectId"]]["name"],
                    studies[d["trialId"]],
                    q["label"] or q["prompt"][:90],
                    f"v{d['revision']}",
                ]
            ),
        }
        for d in data["decisions"]
        if d["status"] == "approved"
        for q in d["questions"]
    ]


def one(rows, key):
    matches = [row for row in rows if row["id"] == key]
    check(len(matches) == 1, "The selected Studio record is unavailable. Reopen the question.")
    return matches[0]


def source_for(t, evidence, root):
    protocol = any(e["sectionId"].startswith("protocol:") for e in evidence)
    if not protocol:
        # A separately pinned Guided protocol is not the source of a notes/PDF question.
        t = dict(t, workflowProtocol=None)
    if protocol:
        doc = t.get("workflowProtocol")
        check(doc, "The pinned protocol is missing.")
        WorkflowProtocol.model_validate(doc)
        t = dict(
            t,
            sourceName=doc["name"],
            sourceUrl="",
            localPdfSha256=doc.get("pdfSha256"),
            sections=doc["sections"],
        )
    elif any(e["sectionId"].startswith("page-") for e in evidence) and t.get("sourceUrl"):
        file = root / "data" / "fulltext.json"
        check(file.is_file(), "Original PDF pages are unavailable. Restore the indexed source.")
        pages = json.loads(file.read_text(encoding="utf-8-sig")).get(t["id"], [])
        t = dict(
            t,
            sections=[
                {"id": f"page-{i}", "page": str(i), "title": f"PDF page {i}", "text": p}
                for i, p in enumerate(pages, 1)
            ],
        )
    passages = []
    for e in evidence:
        section = one(t["sections"], e["sectionId"])
        quote = e["quote"]
        check(
            quote.strip() and quote in section["text"],
            "Evidence changed. Recheck the exact quotation in Studio.",
        )
        page = section.get("page")
        title = section["title"] or section["id"]
        passages.append({"label": f"{title} · p. {page}" if page else title, "quote": quote.strip()})
    check(passages, "Link exact source evidence and have the question reviewed before calibration.")
    return t, passages


def critic_keys(t, d, q):
    # Match the two ordered JSON arrays used by reviewKeys in src/critic.ts.
    def key(parts):
        return hashlib.sha256(
            json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest()

    task = key(
        [
            t["id"],
            t["name"],
            t["title"],
            t["sourceName"],
            t.get("localPdfSha256"),
            t["sourceUrl"],
            [[s["id"], s["title"], s["text"]] for s in t["sections"]],
            q["id"],
            q["prompt"],
            q["kind"],
        ]
    )
    item = key(
        [
            task,
            d["id"],
            d["revision"],
            d["category"],
            d["rule"],
            d["scope"],
            d["exceptions"],
            [[e["sectionId"], e["quote"]] for e in d["evidence"]],
            q["element"],
            q.get("linkedDecisions"),
            q.get("referenceAnswer"),
            (q.get("aiSource") or {}).get("evidenceIndex"),
            [
                [c["id"], c["text"], c["dimension"], c["importance"], c["scoring"]]
                for c in q["criteria"]
            ],
        ]
    )
    return task, item


def guided_cases(session, protocol, d, q):
    stress = session.get("stress")
    if not isinstance(stress, dict) or not isinstance(stress.get("locked"), dict) or not stress["locked"]:
        return
    rounds = stress.get("rounds")
    cases = stress.get("cases")
    retired = stress.get("retired", {})
    if not (isinstance(rounds, list) and rounds and isinstance(rounds[0], dict)
            and isinstance(cases, list) and isinstance(retired, dict)):
        return
    # A retest can reuse fixed synthetic answers, even after editing the rubric.
    # The public question and protocol must still be the ones they were written for.
    first = rounds[0]
    original = first.get("item")
    if (not isinstance(original, dict) or first.get("protocol") != protocol
            or first.get("scoringVersion", "1") not in ("1", "2")
            or any(original.get(k) != q[k] for k in ("id", "prompt", "kind", "element"))):
        return
    item = {k: q[k] for k in ("id", "prompt", "kind", "element", "criteria")}
    if not any(
        isinstance(r, dict) and r.get("protocol") == protocol
        and type(r.get("revision")) is int and r["revision"] == d["revision"]
        and r.get("item") == item and r.get("scoringVersion", "1") in ("1", "2")
        for r in rounds
    ):
        return
    # The index belongs to the original full rubric, not the Add-only mark list
    # or the position of a row in the retest. A changed rule loses its target.
    old = original.get("criteria")
    for i, case in enumerate(cases):
        if not isinstance(case, dict) or str(i) in retired:
            continue
        index = case.get("criterionIndex")
        target = None
        if (type(index) is int and isinstance(old, list) and 0 <= index < len(old)
                and isinstance(old[index], dict)):
            row = old[index]
            if sum(isinstance(c, dict) and c.get("id") == row.get("id") for c in old) == 1:
                target = next((j for j, c in enumerate(q["criteria"]) if c == row), None)
        yield dict(case, criterionIndex=target)


def probe_sources(project, t, d, q, keys):
    reports = project.get("criticReports")
    passages = {s["id"]: s["text"] for s in t["sections"]}
    for report in reports if isinstance(reports, list) else []:
        if not isinstance(report, dict) or (
            report.get("trialId"),
            report.get("decisionId"),
            report.get("questionId"),
            report.get("revision"),
            report.get("taskKey"),
            report.get("itemKey"),
        ) != (t["id"], d["id"], q["id"], d["revision"], *keys):
            continue
        # Check the saved snapshot as well as its keys. Older reports may omit
        # these copies. The selection of optional Critic passages can differ.
        evidence = report.get("evidence", [])
        if (type(report.get("revision")) is not int
                or report.get("prompt", q["prompt"]) != q["prompt"]
                or report.get("criteria", q["criteria"]) != q["criteria"]
                or report.get("rule", d["rule"]) != d["rule"]
                or not isinstance(evidence, list)
                or not all(
                    isinstance(e, dict) and isinstance(e.get("sectionId"), str)
                    and isinstance(e.get("quote"), str) and e["quote"].strip()
                    and e["quote"] in passages.get(e["sectionId"], "")
                    for e in evidence
                )):
            continue
        if isinstance(report.get("probes"), list):
            yield report.get("id"), report["probes"], False
    # Guided stress tests are reusable only after a matching locked round.
    protocol = (t.get("workflowProtocol") or {}).get("hash")
    if not protocol:
        return
    for session in project.get("guided", []):
        if not isinstance(session, dict) or session.get("questionId") != q["id"]:
            continue
        if (session.get("trialId", t["id"]) != t["id"]
                or session.get("decisionId", d["id"]) != d["id"]
                or session.get("revision", d["revision"]) != d["revision"]
                or session.get("evidenceHash", protocol) != protocol):
            continue
        # "Keep original" saves a separate Guided review without changing the
        # decision's guidedId. Require its own exact approved source and revision.
        if session.get("id") != d.get("guidedId") and not (
            session.get("outcome") == "kept" and session.get("decisionId") == d["id"]
            and session.get("trialId") == t["id"] and session.get("revision") == d["revision"]
            and session.get("baseRevision") == d["revision"]
            and session.get("baseStatus") == "approved"
            and session.get("base") == next(
                (h["content"] for h in d["history"] if h["revision"] == d["revision"]), None
            )
        ):
            continue
        yield session.get("id"), guided_cases(session, protocol, d, q), True


def saved_probes(project, t, d, q, keys):
    """Select only answers, never marks, review notes, model receipts or expected labels."""
    probes = []
    for origin, candidates, guided in probe_sources(project, t, d, q, keys):
        if not isinstance(origin, str) or not origin.strip():
            continue
        for p in candidates:
            if not isinstance(p, dict) or not isinstance(p.get("answer"), str):
                continue
            if p.get("kind") not in ("correct", "alternative", "omission", "mistake", "manual"):
                continue
            index = p.get("criterionIndex")
            if type(index) is not int or not 0 <= index < len(q["criteria"]):
                index = None
            if not 0 < len(p["answer"].strip()) <= 16000 or any(
                x["answer"] == p["answer"] for x in probes
            ):
                continue
            probes.append(
                {
                    "kind": p["kind"],
                    "answer": p["answer"],
                    "criterionIndex": index,
                    "origin": origin[:128],
                    **({"source": "Guided"} if guided else {}),
                }
            )
            if len(probes) >= 32:
                return probes
    return probes


def develop(data, selected, root):
    ref = Selection.model_validate(selected)
    project = one(data["projects"], ref.project)
    d = one(data["decisions"], ref.decision)
    check(
        d["projectId"] == project["id"]
        and d["trialId"] in project["trialIds"]
        and d["revision"] == ref.revision
        and d["status"] == "approved",
        "Only the current approved revision can enter calibration. Reopen it after saving.",
    )
    q = one(d["questions"], ref.question)
    history = [row for row in d["history"] if row["revision"] == ref.revision]
    check(
        len(history) == 1
        and all(
            history[0]["content"].get(k) == d[k]
            for k in ("questions", "rule", "scope", "exceptions", "evidence", "category", "title")
        ),
        "The current content differs from its submitted revision. Request a new review.",
    )
    intake = d.get("intake") or {}
    check(isinstance(intake, dict), "Recheck the approved source submission.")
    approvals = [
        r
        for r in data["reviews"]
        if r["decisionId"] == d["id"]
        and r["revision"] == ref.revision
        and r["action"] == "approved"
        and r.get("questionId") in (None, q["id"])
        and ("submissionHash" not in r or r["submissionHash"] == intake.get("hash"))
        and ("guidedId" not in r or r["guidedId"] == d.get("guidedId"))
        and ("criterionId" not in r or any(c["id"] == r["criterionId"] for c in q["criteria"]))
        and r["reviewer"].strip()
        and r["reviewer"].strip().casefold()
        not in {a.strip().casefold() for a in (d["author"], history[0]["author"])}
    ]
    check(approvals, "An independent approval for this question revision is required.")
    for link in q.get("linkedDecisions", []):
        other = one(data["decisions"], link["id"])
        check(
            other["status"] == "approved" and other["id"] != d["id"]
            and other["trialId"] == d["trialId"] and other["projectId"] == d["projectId"]
            and all(
                link[k] == other[k] for k in ("revision", "rule", "scope", "exceptions", "title")
            ),
            "A linked decision needs a fresh review.",
        )
    t, passages = source_for(one(data["trials"], d["trialId"]), d["evidence"], root)
    reference = q.get("referenceAnswer") or ""
    check(isinstance(reference, str), "Recheck the saved reference answer.")
    check(
        q["prompt"].strip()
        and d["rule"].strip()
        and 1 <= len(q["criteria"]) <= 20
        and any(c["scoring"] == "Add" for c in q["criteria"]),
        "Check the question, decision rule and 1–20 criteria including an Add.",
    )
    keys = critic_keys(t, d, q)
    source = "\n\n".join(f"[{i}] {p['label']}\n{p['quote']}" for i, p in enumerate(passages, 1))
    check(len(source) <= 16000, "Use shorter verified passages in the approved question.")
    ids = [c["id"] for c in q["criteria"]]
    check(len(set(ids)) == len(ids) and all(cid and cid == cid.strip() for cid in ids),
          "Duplicate or ambiguous criterion IDs. Recheck the rubric.")
    criteria = []
    for c in q["criteria"]:
        check(
            c["text"].strip()
            and c["scoring"] in ("Add", "Deduct")
            and c["importance"] in ("High", "Medium", "Low")
            and c["dimension"] in (DIMENSIONS if q["kind"] == "derivation_required" else ("",)),
            "Review the criterion text, polarity, weight and dimensions in Studio.",
        )
        cid = (
            c["id"]
            if re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{1,47}", c["id"])
            else "c-" + digest(c["id"])[:20]
        )
        criteria.append(
            {
                "id": cid,
                "dimension": c["dimension"],
                "text": c["text"].strip(),
                "importance": c["importance"],
                "scoring": c["scoring"],
            }
        )
    check(len({c["id"] for c in criteria}) == len(ids),
          "Criterion IDs collide after conversion. Recheck the rubric.")
    protocol = t.get("workflowProtocol") or {}
    stamp = digest([
        keys, approvals[0], source, ids, d.get("intake"), d.get("guidedId"),
        history[0], d["author"], protocol.get("url"),
    ])
    source_name = t["sourceName"] or t["name"]
    version = t.get("localPdfSha256") or protocol.get("hash") or keys[0]
    pinned = {
        "origin": {
            **ref.model_dump(),
            "stamp": stamp,
            "criterionIds": ids,
            "approval": approvals[0]["id"],
        },
        "family": "studio-" + digest([d["trialId"], d["id"]])[:16],
        "trial": t["name"].strip(),
        "prompt": q["prompt"].strip(),
        "kind": q["kind"],
        "element": (q["element"] or d["category"] or "Others").strip(),
        "source": source,
        "sourceVersion": f"{source_name} · {version}",
        "criteria": criteria,
    }
    return {
        "pinned": pinned,
        "passages": passages,
        "rule": d["rule"],
        "reference": reference.strip(),
        "probes": saved_probes(project, t, d, q, keys),
    }


def check_origin(store, root, item: Family):
    if item.origin is None:
        return
    origin = item.origin.model_dump()
    selection = {k: origin[k] for k in Selection.model_fields}
    current = develop(store.read()["data"], selection, root)["pinned"]
    criteria = current.pop("criteria")
    saved = item.model_dump()
    check(
        all(saved[k] == v for k, v in current.items())
        and [{k: c[k] for k in criteria[0]} for c in saved["criteria"]] == criteria,
        "Source or rubric no longer matches the approved question. Start again from Studio.",
    )
