"""Local paper endpoints. Model requests are materialized only from server-owned editions."""
from __future__ import annotations

from functools import partial
from hashlib import sha256
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from ..extract import MAX_PDF_BYTES, extract_document
from . import provenance, screen
from .author import validate_items
from .jobs import PaperJobs
from .execution import PaperExecution, solver_payload
from .packets import (answer_packet, document_for, draft_changes, grade_summary, import_items,
                      judge_packet, mark_key, pages_for, public_key, reduced_marks, require_rubric, study_payload,
                      explicit, MIXED_ADAPTER)
from .store import Papers, check, digest, encode

Key = Annotated[str, Field(min_length=1, max_length=512, pattern=r"\S")]
Note = Annotated[str, Field(min_length=1, max_length=16000, pattern=r"\S")]


class Body(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", hide_input_in_errors=True)


class Create(Body):
    project: Key
    trial: Key
    owner: Key
    protocolHash: Key
    selected: list[list[Key]] = Field(max_length=500)
    baseline: str = Field(max_length=512, default="")
    sap: str = Field(max_length=64, default="")
    shareSap: bool = False


class Revision(Body):
    owner: Key
    note: Note
    items: list[dict] = Field(max_length=500)
    sapIds: list[Key] = Field(max_length=500)
    proposal: str = Field(max_length=64, default="")
    sap: str | None = Field(default=None, max_length=64)
    defaultSap: bool | None = None


class Stage(Body):
    stage: Literal["answer", "judge", "solver", "study_map", "plan_revision", "study_set", "evidence_review",
                   "screen_answer", "screen_judge"]
    screenId: Key | None = None
    slot: Annotated[int, Field(ge=0, le=1)] | None = None
    ids: list[Key] = Field(default_factory=list, max_length=100)
    feedback: str = Field(default="", max_length=16000)
    counts: list[Annotated[int, Field(ge=0, le=10)]] = Field(default_factory=list, max_length=5)
    fresh: bool = False


class Start(Stage):
    ticket: Key
    confirm: bool


class Choice(Body):
    owner: Key
    itemId: Key
    gradeId: Key
    findingId: Key | None = None
    note: Note
    criterion: str = Field(default="", max_length=64)


class Seal(Body):
    owner: Key
    confirm: bool


class Recompute(Seal):
    sourceHash: str = Field(pattern=r"^[a-f0-9]{64}$")


class Replay(Body):
    itemId: Key
    runId: Key
    confirm: bool


class Rating(Body):
    reply: dict
    confirm: bool


def study(store, project, trial):
    data = store.read()["data"]
    check(any(p["id"] == project and trial in p["trialIds"] for p in data["projects"]),
          "Choose a study in this project.", 404)
    t = next(t for t in data["trials"] if t["id"] == trial)
    check(t.get("workflowProtocol"), "Pin the protocol first and wait for the local workspace to finish saving.", 409)
    return data, t


def pick(v, ids):
    by_id = {q["id"]: q for q in v["items"]}
    check(len(ids) == len(set(ids)) and set(ids) <= by_id.keys(), "Select valid, distinct questions.")
    return [by_id[k] for k in ids]


def brief(info):
    return {k: info[k] for k in ("value", "receipt", "runId")}


def next_batch(counts):
    room = 6
    batch = []
    for count in counts:
        take = min(count, room)
        batch.append(take)
        room -= take
    return batch


class Workbench:
    def __init__(self, workspace, service, directory):
        self.workspace = workspace
        self.service = service
        self.db = Papers(workspace.path)
        self.jobs = PaperJobs(workspace.path, service)
        self.harbor = PaperExecution(directory)

    def documents(self, v):
        return {role: self.db.source(key, v["project"], v["trial"], role)
                for role, key in v["sources"].items()}

    def create(self, body):
        data, trial = study(self.workspace, body.project, body.trial)
        doc = trial["workflowProtocol"]
        check(doc["hash"] == body.protocolHash, "The pinned protocol changed. Reload and try again.", 409)
        sources = {"Protocol": self.db.document(body.project, body.trial, "Protocol",
                   dict(hash=doc["hash"], pdf=doc.get("pdfSha256"), pages=[p["text"] for p in doc["sections"]]))}
        if body.sap:
            self.db.source(body.sap, body.project, body.trial, "SAP")
            sources["SAP"] = body.sap
        check(not body.shareSap or body.sap, "Upload an SAP before sharing it.")
        candidate = provenance.channel() == "2"
        items, origins = import_items(data, body.project, trial, body.baseline, body.selected, mixed=candidate)
        contents = dict(sources=sources, protocolHash=doc["hash"], items=items, origins=origins, baseline=body.baseline,
                        sapIds=[q["id"] for q in items] if body.shareSap else [],
                        defaultSap=body.shareSap, carried=[], topics=[], retired=[])
        if candidate:
            provenance.policy()
            contents["scoreChannel"] = "2"
            if any(explicit(item) for item in items):
                contents["scoreAdapter"] = MIXED_ADAPTER
        validate_items(items, pages_for(self.documents(dict(contents, project=body.project, trial=body.trial))),
                       prior=items)
        v = self.db.append(body.project, body.trial, body.owner,
                           "Imported questions" if items else "New paper", contents)
        return {"id": v["id"]}

    def request_signature(self, stage, payload):
        """Reuse requires the exact instructions, schema, content, model and output budget."""
        with self.service.lock:
            return self.service._prepare({"operation": stage, "payload": payload})[-1]

    def evaluate(self, v, results):
        reviews = {}
        for item in v["items"]:
            k = item["id"]
            pub = public_key(item, v["sources"], k in v["sapIds"])
            row = reviews[k] = {}
            for r in results:
                if r["stage"] == "answer" and r["key"].startswith(f"{k}:{pub}:"):
                    row.clear()
                    row["answer"] = r
                elif r["stage"] == "judge" and "answer" in row:
                    origin = v.get("origins", {}).get(k)
                    if r["key"].startswith(f"{k}:" + mark_key(item, row["answer"], origin) + ":"):
                        row["grade"] = r
                        row.pop("finding", None)
                        row.pop("findingId", None)
                        row["marks"] = reduced_marks(item, r["value"])
                elif r["stage"] == "evidence_review" and "grade" in row:
                    if r["key"].startswith(k + ":" + row["grade"]["receipt"]["id"] + ":"):
                        row["finding"] = r["value"]
                        row["findingId"] = r["receipt"]["id"]
        return reviews

    def view(self, v, current=None, *, config=None, details=None):
        documents = self.documents(v)
        source_info = [
            dict(doc=doc, pages=len(body["pages"]), pdf=body.get("pdf"),
                 omitted=[i for i, text in enumerate(body["pages"], 1) if not text.strip()])
            for doc, body in documents.items()
        ]
        events, records = self.db.archive(v["id"])
        frozen = any(e["type"] == "freeze" for e in events)
        if frozen or records:
            history, current = self.jobs.archived(v["id"])
            reviews, score, screens, archive = provenance.restore(v, events, current, records)
        else:
            require_rubric(v)
            provenance.require_channel(v)
            archive = None
            history = self.jobs.history(v["id"])
            if current is None:
                current = self.jobs.results(v["id"])
            reviews = self.evaluate(v, v["carried"] + current)
            score = grade_summary(v["items"], reviews, config=config, details=details)
            screens = screen.screens(v, events, current, config=config)
        requests = {e["runId"]: e for e in events if e["type"] == "request"}
        topics = v["topics"]
        proposals = []
        for r in current:
            if r["stage"] == "study_map":
                topics = r["value"]["topics"]
            elif r["stage"] in ("study_set", "plan_revision"):
                event = requests.get(r["runId"], {})
                result = r["value"]
                if r["stage"] == "study_set":
                    pages = pages_for(documents)
                    order = event.get("pageOrder", list(range(len(pages))))
                    prior = [q["id"] for q in v["items"]] + v["retired"]
                    changes = draft_changes(result["drafts"], [pages[i] for i in order], prior)
                else:
                    changes = result["changes"]
                counts = event.get("counts", []) if r["stage"] == "study_set" else []
                remaining = [n - sent for n, sent in zip(counts, next_batch(counts))]
                proposals.append(dict(id=r["runId"], feedback=event.get("feedback", ""), changes=changes,
                                      remaining=remaining, missing=result.get("missing", [])))
            elif r["stage"] == "solver":
                reviews[r["key"].split(":")[0]]["solver"] = brief(r)
        for event in v.get("carriedDecisions", []) + events:
            if event["type"] == "decision":
                row = reviews[event["itemId"]]
                if (row.get("grade", {}).get("receipt", {}).get("id") == event["gradeId"]
                        and row.get("findingId") == event.get("findingId")):
                    row["decision"] = event
        return dict(edition={k: value for k, value in v.items() if k not in {"carried", "carriedDecisions", "topics"}},
                    sourceInfo=source_info, topics=topics, reviews=reviews, score=score, proposals=proposals[::-1], history=history,
                    screens=screens, events=events, frozen=frozen,
                    **({"scoreHistory": archive} if archive else {}))

    def revise(self, v, body):
        require_rubric(v)
        provenance.require_channel(v)
        self.idle(v)
        current = self.jobs.results(v["id"])
        info = self.view(v, current)
        sources = v["sources"].copy()
        if body.sap is not None:
            if body.sap:
                sources["SAP"] = body.sap
            else:
                sources.pop("SAP", None)
        docs = self.documents(dict(v, sources=sources))
        validate_items(body.items, pages_for(docs), prior=v["items"])
        mixed = any(explicit(item) for item in body.items)
        if mixed:
            check(v.get("scoreChannel") == "2", "Explicit paper criteria require a v2 edition.", 409)
            provenance.policy()
        ids = {q["id"] for q in body.items}
        check(len(body.sapIds) == len(set(body.sapIds)) and set(body.sapIds) <= ids
              and (not body.sapIds or "SAP" in sources), "Check the SAP access list.")
        default_sap = body.defaultSap
        if default_sap is None:
            default_sap = bool(v["defaultSap"] and body.sap is None and not set(v["sapIds"]).intersection(ids).difference(body.sapIds))
        check(not default_sap or "SAP" in sources, "Select an SAP before granting future access.")
        check(not ids.intersection(v["retired"]), "A retired ID cannot be assigned to a new item.")
        check(not body.proposal or any(p["id"] == body.proposal for p in info["proposals"]),
              "Choose a proposal from this version.")
        check(body.items != v["items"] or set(v["sapIds"]) != set(body.sapIds) or sources != v["sources"]
              or v["defaultSap"] != default_sap,
              "No changes to save.")
        # Snapshot explicitly eligible receipts at fork time. Later work on the parent cannot change this version.
        eligible = []
        decisions = []
        previous = {q["id"]: q for q in v["items"]}
        findings = {r["receipt"]["id"]: r for r in v["carried"] + current if r["stage"] == "evidence_review"}
        candidate = dict(items=body.items, sapIds=body.sapIds, origins=v["origins"])
        for item in body.items:
            k = item["id"]
            row = info["reviews"].get(k, {})
            answer = row.get("answer")
            pub = public_key(item, sources, k in body.sapIds)
            if not answer or not answer["key"].startswith(f"{k}:{pub}:"):
                continue
            if k not in body.sapIds and any(e["doc"] == "SAP" for e in item["evidence"]):
                continue
            if not item["evidence"] and v["origins"].get(k, {}).get("original", {}).get("prompt") != item["prompt"]:
                continue
            payload = answer_packet(document_for(candidate, docs, item), item)
            if answer["receipt"]["requestHash"] != self.request_signature("answer", payload):
                continue
            eligible.append(answer)
            grade = row.get("grade")
            origin = v["origins"].get(k)
            if not grade or not grade["key"].startswith(f"{k}:{mark_key(item, answer, origin)}:"):
                continue
            rubric = judge_packet(item, answer["value"]["answers"][0])
            if grade["receipt"]["requestHash"] != self.request_signature("judge", rubric):
                continue
            eligible.append(grade)
            # Reviewers see the entire item and source set, including private material.
            if item != previous[k] or sources != v["sources"]:
                continue
            if "findingId" in row:
                eligible.append(findings[row["findingId"]])
            if "decision" in row:
                decisions.append({"sourceVersion": v["id"], **row["decision"]})
        proposal = next((p for p in info["proposals"] if p["id"] == body.proposal), None)
        pending = (proposal or {}).get("remaining") or v.get("pendingDraft", [])
        gaps = v.get("draftGaps", []) + (proposal or {}).get("missing", [])
        contents = dict(items=body.items, protocolHash=v["protocolHash"], origins=v["origins"], baseline=v["baseline"], sources=sources,
                        pendingDraft=pending, draftGaps=gaps[-50:],
                        sapIds=body.sapIds, defaultSap=default_sap,
                        carried=eligible, carriedDecisions=decisions, topics=info["topics"] if sources == v["sources"] else [],
                        proposal=body.proposal, retired=v["retired"] + [q["id"] for q in v["items"] if q["id"] not in ids])
        if "scoreChannel" in v:
            contents["scoreChannel"] = v["scoreChannel"]
        if mixed:
            contents["scoreAdapter"] = MIXED_ADAPTER
        require_rubric(contents)
        child = self.db.append(v["project"], v["trial"], body.owner, body.note, contents, v)
        return {"id": child["id"]}

    def idle(self, v):
        check(not any(r["status"] == "running" for r in self.jobs.history(v["id"])),
              "Wait for the current paper run or cancel it.", 409)

    def open(self, v):
        require_rubric(v)
        provenance.require_channel(v)
        events, records = self.db.archive(v["id"])
        check(not records and not any(e["type"] == "freeze" for e in events),
              "Frozen version. Start a revision first.", 409)

    def requests(self, v, body):
        self.open(v)
        self.idle(v)
        op = body.stage
        docs = self.documents(v)
        pages = pages_for(docs)
        state = self.view(v)
        selected = pick(v, body.ids)
        if op in ("screen_answer", "screen_judge"):
            check(len(selected) == 1, "Select one question to compare.")
            plans = state["screens"]
            plan = plans.get(selected[0]["id"])
            check(plan and plan["id"] == body.screenId, "Reopen the current screen for this version.", 409)
            result = "answer" if op == "screen_answer" else "grade"
            for entry in plan["entries"]:
                if entry.get(result):
                    previous = entry[result]["receipt"]
                    cfg = self.service._config("answer" if result == "answer" else "judge")
                    check((cfg.kind, urlsplit(cfg.base_url).netloc) == (previous["billing"], previous["host"]),
                          "Reconnect the original provider to finish this comparison.", 409)
            if body.slot is not None:
                slots = [body.slot]
            else:
                # Resume only missing calls. A second confirmation never
                # overwrites a first attempt, including after cancellation.
                slots = [i for i, entry in enumerate(plan["entries"]) if not entry.get(result)]
            check(slots, "This comparison step is already complete.", 409)
            return [screen.request(v, docs, plans, body.model_copy(update={"slot": i})) for i in slots], []
        check(body.screenId is None and body.slot is None, "Choose a screen stage for comparison requests.")
        if op in ("study_set", "study_map", "plan_revision"):
            check(not body.ids, "Author the complete paper.")
            order = []
            if op == "study_set":
                check(len(body.counts) == 5 and sum(body.counts), "Choose at least one question.")
                payload, ordered = study_payload(pages_for(docs, False), next_batch(body.counts), v["items"], state["topics"])
                index = {(p["doc"], p["page"]): i for i, p in enumerate(pages)}
                order = [index[p["doc"], p["page"]] for p in ordered]
            else:
                payload = dict(pages=pages, items=[] if op == "study_map" else v["items"], feedback=body.feedback)
                if op == "plan_revision":
                    payload["retired"] = v["retired"]
            return [(op + ":" + digest([payload, body.counts]), op, payload)], order
        check(selected, "Select at least one question.")
        requests = []
        for q in selected:
            k = q["id"]
            row = state["reviews"][k]
            pub = public_key(q, v["sources"], k in v["sapIds"])
            if op in ("answer", "solver"):
                document = document_for(v, docs, q)
                if op == "solver":
                    check(k not in v["sapIds"], "Harbor's single solver requires a Protocol-only question.")
                    payload = solver_payload(q, document)
                else:
                    payload = answer_packet(document, q)
                key = k + ":" + pub + ":" + self.request_signature(op, payload)
                if row.get("answer", {}).get("key", "").partition(":repeat-")[0] == key and op == "answer" and not body.fresh:
                    continue
            elif op == "judge":
                check(row.get("answer"), "Generate an answer for every selected question first.")
                document_for(v, docs, q)
                answer = row["answer"]
                payload = judge_packet(q, answer["value"]["answers"][0])
                origin = v.get("origins", {}).get(k)
                key = f"{k}:{mark_key(q, answer, origin)}:" + self.request_signature(op, payload)
                if row.get("grade", {}).get("key", "").partition(":repeat-")[0] == key and not body.fresh:
                    continue
            else:
                check(row.get("grade"), "Grade the answer before asking for an evidence review.")
                payload = dict(pages=pages, items=[q], feedback=body.feedback, review=encode(dict(
                    answer=row["answer"]["value"]["answers"][0], marks=row["marks"],
                    publicSources=["Protocol", "SAP"] if k in v["sapIds"] else ["Protocol"])))
                key = k + ":" + row["grade"]["receipt"]["id"] + ":" + digest(payload)
            if body.fresh:
                key += ":repeat-" + str(len(state["history"]))
            requests.append((key, op, payload))
        check(requests, "The selected results are current. Use a fresh trial to request another attempt.", 409)
        return requests, []

    def decide(self, v, body):
        self.open(v)
        self.idle(v)
        item = pick(v, [body.itemId])[0]
        row = self.view(v)["reviews"][body.itemId]
        check(row.get("grade", {}).get("receipt", {}).get("id") == body.gradeId, "Review the latest grade.", 409)
        check(row.get("findingId") == body.findingId, "Review the latest evidence finding.", 409)
        check(not body.criterion or any(c["id"] == body.criterion for c in item["criteria"]),
              "Select a criterion from this question.")
        self.db.record(v["id"], dict(type="decision", **body.model_dump()))
        return {"ok": True}

    def freeze(self, v, body):
        self.idle(v)
        check(body.confirm and v["items"], "Confirm a non-empty candidate.")
        with self.db.writing(v["id"]) as db:
            return self._seal(db, self.db.get(v["id"]), body)

    def _seal(self, db, v, body):
        require_rubric(v)
        provenance.require_channel(v)
        self.idle(v)
        current = self.jobs.results(v["id"])
        config, policy = provenance.policy(v)
        details = {}
        snapshot = self.view(v, current, config=config, details=details)
        manifest = []
        docs = self.documents(v)
        for q in v["items"]:
            document_for(v, docs, q)
            k = q["id"]
            row = snapshot["reviews"][k]
            check("score" in row, f"{k} needs a completed scored trial before freezing.")
            if any(m["verdict"] != "pass" for m in row["marks"].values()) or row.get("finding"):
                check(row.get("decision"), f"Record a review decision for {k}.")
            manifest.append(dict(itemId=k, revision=digest(q), answer=row["answer"]["receipt"]["id"],
                                 grade=row["grade"]["receipt"]["id"]))
        provenance.seal(self.db, db, v, body.owner, manifest, snapshot, current, details, config, policy)
        return {"ok": True}

    def recompute(self, v, body):
        check(body.confirm, "Confirm a separate local calculation.")
        with self.db.writing(v["id"], frozen=True) as db:
            v = self.db.get(v["id"])
            self.documents(v)
            _, results = self.jobs.archived(v["id"])
            return provenance.recompute(self.db, db, v, self.db.events(v["id"]), results, body)


def install_papers(app, read_payload, workspace, directory):
    wb = Workbench(workspace, app.state.ai, directory)
    app.state.papers = wb

    async def parsed(request, cls):
        raw = await read_payload(request, "application/json", 16 * 1024 * 1024)
        try:
            return cls.model_validate_json(raw)
        except ValidationError:
            raise HTTPException(422, "Check the paper fields. Only named IDs, edits and approved settings are accepted.") from None

    def invoke(fn, *args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except ValueError as exc:
            raise HTTPException(422, str(exc)[:360]) from None
        except (ImportError, RuntimeError):
            raise HTTPException(503, "The local execution or scoring runtime is unavailable.") from None

    from .r_feedback import install_feedback
    install_feedback(app, wb, invoke, parsed)

    @app.get("/api/papers")
    def versions(project: str, trial: str):
        return wb.db.list(project, trial)

    @app.post("/api/papers")
    async def create(request: Request):
        body = await parsed(request, Create)
        return await run_in_threadpool(invoke, wb.create, body)

    @app.post("/api/papers/sap")
    async def upload_sap(project: str, trial: str, request: Request):
        raw = await read_payload(request, "application/pdf", MAX_PDF_BYTES)
        _, record = await run_in_threadpool(study, workspace, project, trial)
        pdf = sha256(raw).hexdigest()
        links = [s for s in record.get("sourceDocuments", []) if s.get("name", "").lower() == "sap" and s.get("sha256")]
        check(not links or any(s["sha256"] == pdf for s in links), "This file does not match the study's registered SAP.")
        document = await run_in_threadpool(extract_document, raw)
        data = dict(pages=document["pages"], hash=digest(document["pages"]), pdf=pdf)
        key = wb.db.document(project, trial, "SAP", data)
        return dict(id=key, pages=len(data["pages"]), figurePages=document.get("figurePages", []))

    @app.get("/api/papers/{version}")
    def paper(version: str):
        return invoke(wb.view, wb.db.get(version))

    @app.get("/api/papers/{version}/pages")
    def source_pages(version: str):
        return pages_for(wb.documents(wb.db.get(version)))

    @app.post("/api/papers/{version}/revise")
    async def revise(version: str, request: Request):
        body = await parsed(request, Revision)
        return await run_in_threadpool(guarded, wb.revise, version, body)

    def guarded(action, version, body):
        # Keep snapshots and human decisions atomic with run starts and provider changes.
        with wb.service.lock:
            return invoke(action, wb.db.get(version), body)

    @app.post("/api/papers/{version}/screen")
    async def plan_screen(version: str, request: Request):
        body = await parsed(request, screen.ScreenPlan)
        return await run_in_threadpool(guarded, partial(screen.lock, wb), version, body)

    @app.post("/api/papers/{version}/screen/decision")
    async def decide_screen(version: str, request: Request):
        body = await parsed(request, screen.ScreenDecision)
        return await run_in_threadpool(guarded, partial(screen.decide, wb), version, body)

    @app.post("/api/papers/{version}/decision")
    async def decide(version: str, request: Request):
        body = await parsed(request, Choice)
        return await run_in_threadpool(guarded, wb.decide, version, body)

    @app.post("/api/papers/{version}/freeze")
    async def freeze(version: str, request: Request):
        body = await parsed(request, Seal)
        return await run_in_threadpool(guarded, wb.freeze, version, body)

    @app.post("/api/papers/{version}/recompute")
    async def recompute(version: str, request: Request):
        body = await parsed(request, Recompute)
        return await run_in_threadpool(guarded, wb.recompute, version, body)

    def run(version, body):
        with wb.service.lock:
            requests, order = wb.requests(wb.db.get(version), body)
            metadata = dict(feedback=body.feedback, pageOrder=order, counts=body.counts)
            if not isinstance(body, Start):
                return wb.jobs.preview(version, body.stage, requests, metadata)
            return wb.jobs.start(version, body.stage, requests, body.ticket, body.confirm, metadata)

    @app.post("/api/papers/{version}/preview")
    async def preview(version: str, request: Request):
        return await run_in_threadpool(invoke, run, version, await parsed(request, Stage))

    @app.post("/api/papers/{version}/runs")
    async def start(version: str, request: Request):
        return await run_in_threadpool(invoke, run, version, await parsed(request, Start))

    @app.get("/api/paper-runs/{run_id}")
    def status(run_id: str):
        return wb.jobs.status(run_id)

    @app.post("/api/paper-runs/{run_id}/cancel")
    def cancel(run_id: str):
        return wb.jobs.cancel(run_id)

    @app.get("/api/papers/{version}/execution")
    def replays(version: str):
        wb.db.get(version)
        return invoke(wb.harbor.history, version)

    @app.get("/api/papers/{version}/execution/{execution_id}")
    def execution(version: str, execution_id: str):
        wb.db.get(version)
        return invoke(wb.harbor.status, version, execution_id)

    @app.post("/api/papers/{version}/execution")
    async def replay(version: str, request: Request):
        return await run_in_threadpool(guarded, start_replay, version, await parsed(request, Replay))

    def start_replay(v, body):
        wb.open(v)
        version = v["id"]
        item = pick(v, [body.itemId])[0]
        check(body.itemId not in v["sapIds"], "Only Protocol-only runs can be replayed.")
        doc = document_for(v, wb.documents(v), item)
        result = next((r for r in wb.jobs.results(version) if r["runId"] == body.runId and r["stage"] == "solver"
                       and r["key"].split(":")[0] == body.itemId), None)
        check(result, "No matching solver receipt for that version and question.")
        return wb.harbor.start(version, item, doc, "P-001", result, confirm=body.confirm)

    def grade_replay(execution_id, v, body):
        wb.open(v)
        return wb.harbor.grade(v["id"], execution_id, body.reply, confirm=body.confirm)

    @app.post("/api/papers/{version}/execution/{execution_id}/grade")
    async def grade(version: str, execution_id: str, request: Request):
        body = await parsed(request, Rating)
        return await run_in_threadpool(guarded, partial(grade_replay, execution_id), version, body)
