"""HF intake handoff. Only server-rebuilt submissions may leave the local workspace."""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
import re
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
import httpx
from pydantic import BaseModel, ConfigDict, Field, StrictBool, ValidationError
from starlette.concurrency import run_in_threadpool

from . import scoring_policy
from .compile_task import DIMENSIONS, _Prompt, _PromptV2
from .paper.packets import require_rubric
from .paper.store import Papers, digest as paper_digest
from .persistence import WorkspaceStore

REPO = "trialdesignbench/intake_form_data"
API = "/api/datasets/" + REPO
ELEMENTS = ("Hypotheses/Endpoints", "Multiplicity control", "Sample size and power", "Interim analyses", "Others")


class Upload(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)
    projectId: str = Field(min_length=1, max_length=512)
    trialId: str = Field(min_length=1, max_length=512)
    decisionId: str = Field(min_length=1, max_length=512)
    revision: int = Field(ge=1)
    baselineHash: str = Field(pattern=r"^(?:[a-f0-9]{64})?$")
    hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    username: str = Field(min_length=1, max_length=80)
    confirmUpload: StrictBool
    keepOriginals: StrictBool = False


def _author() -> str:
    author = os.getenv("STUDIO_HF_AUTHOR", "").strip()
    return author if (re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_. -]{0,79}", author)
                      and not author.lower().startswith("hf_")
                      and os.getenv("STUDIO_HF_TOKEN", "").strip()) else ""


def _json(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def _trial(value: str) -> str:
    return re.sub(r"^(https?://)?(dx\.)?doi\.org/", "", value.strip().lower()).replace("/", "_")


def _guard(ok, detail: str) -> None:
    if not ok:
        raise HTTPException(409, detail)


def _prompt_model():
    """Enable mixed contributions only for the verified, opted-in v2 installation."""
    try:
        if scoring_policy.channel() == "1":
            return _Prompt
        scoring_policy.resolve()
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(409, "Check the installed scoring policy before contributing.") from exc
    return _PromptV2


def _render(q: dict, category: str, pid: str) -> dict:
    """Allowlist transport fields in the same order as src/contribute/release.ts."""
    label = q["element"].strip()
    standard = next((x for x in ELEMENTS if x.lower() == label.lower()), None)
    extra = (category.strip() if category.strip().lower() not in ("other", "others") else "") \
        if standard == "Others" else "" if standard else label
    _guard((standard and standard != "Others") or extra, f"{pid} needs a specific design element.")
    dims = ("",) if q["kind"] == "extraction_only" else DIMENSIONS
    model = _prompt_model()
    kinds = ("Add", "Deduct") if model is _PromptV2 else ("Add",)
    _guard(all(c["scoring"] in kinds and (c["dimension"] in dims or dims == ("",)) for c in q["criteria"]),
           f"Check scoring and dimensions for {pid}.")
    blocks = [{"artifact": "output.json", "dimension": dim, "criteria": [
        {"criterion": c["text"].strip(), "importance": c["importance"], "scoring": c["scoring"]}
        for c in q["criteria"] if not dim or c["dimension"] == dim
    ]} for dim in dims]
    prompt = {"id": pid, "design_element": standard or "Others", "design_element_other": extra,
              "question": q["prompt"].strip(), "question_type": q["kind"], "rubrics": blocks}
    model.model_validate(prompt)
    return prompt


def _original(raw: dict) -> dict:
    """Retain the upstream question exactly, without importing annotations as release data."""
    prompt = {k: raw[k] for k in ("id", "design_element", "question", "question_type")}
    prompt["design_element_other"] = raw.get("design_element_other", "")
    prompt["rubrics"] = [
        {"artifact": b["artifact"], "dimension": b.get("dimension", ""),
         "criteria": [{k: c[k] for k in ("criterion", "importance", "scoring")} for c in b["criteria"]]}
        for b in raw["rubrics"]
    ]
    parsed = _prompt_model().model_validate(prompt)
    required = ("",) if parsed.question_type == "extraction_only" else DIMENSIONS
    _guard(parsed.design_element in ELEMENTS and
           (parsed.design_element != "Others" or parsed.design_element_other.strip()) and
           sorted(r.dimension for r in parsed.rubrics) == sorted(required),
           f"{parsed.id} needs a complete rubric and design element before submission.")
    return parsed.model_dump()


def _already_present(saved: dict, prompt: dict) -> bool:
    if saved["question"] != prompt["question"]:
        return False
    try:
        original = _original(saved)
    except (ValidationError, HTTPException):
        return False
    if original["question_type"] == "derivation_required":
        original["rubrics"].sort(key=lambda b: DIMENSIONS.index(b["dimension"]))
    return {**original, "id": prompt["id"]} == prompt


def _eligible(d: dict, reviews: list, pages: dict) -> bool:
    return bool(d["status"] == "approved" and d["evidence"] and d["questions"]
                and all(d[k].strip() for k in ("title", "scope", "rule"))
                and all(e["quote"].strip() and e["quote"] in pages.get(e["sectionId"], "") for e in d["evidence"])
                and any(r["decisionId"] == d["id"] and r["revision"] == d["revision"]
                        and r["action"] == "approved" and r["reviewer"].strip()
                        and r["reviewer"].strip().casefold() != d["author"].strip().casefold() for r in reviews))


def _approved_step(session: dict, target: dict, reviews: list, digest: str) -> bool:
    checkpoints = session["checkpoints"]
    if [c["step"] for c in checkpoints] != [0, 1, 2, 3]:
        return False
    if (session["step"] != 4 or session["decisionId"] != target["id"] or
            session["revision"] != target["revision"] or session["trialId"] != target["trialId"] or
            session.get("paused") or session.get("outcome") or not session.get("verified") or
            session.get("evidenceHash") != digest or checkpoints[2]["by"] != target["author"]):
        return False
    # The workspace model separately checks that the locked decision still
    # matches this history item, including evidence and private reference fields.
    submitted = target["history"][-1]["content"]
    if session.get("base") != submitted or session["draft"] != submitted:
        return False
    return any(r.get("guidedId") == session["id"] and r["decisionId"] == target["id"] and
               r["revision"] == target["revision"] and r["action"] == "approved" and
               r["reviewer"] == checkpoints[3]["by"] and r["reviewer"].strip() and
               r["reviewer"].strip().casefold() != target["author"].strip().casefold()
               for r in reviews)


def _paper_scope(papers, session, project, scope, base, reviews, pages, digest):
    """Resolve the edition from the saved review, never from a browser-supplied manifest."""
    _guard(papers is not None, "Reopen this release with its frozen paper.")
    link = session["paperHandoff"]
    v = papers.get(link["edition"])
    require_rubric(v)
    if "scoreAdapter" in v:
        _guard(_prompt_model() is _PromptV2, "Open this mixed paper in its scoring v2 environment.")
    _guard(v["project"] == project["id"] and v["trial"] == session["trialId"]
           and v["paper"] == link["paper"], "This approval belongs to another paper or study.")
    doc = papers.source(v["sources"]["Protocol"], v["project"], v["trial"], "Protocol")
    _guard(not v["sapIds"] and doc["hash"] == v["protocolHash"] == digest
           and doc["pages"] == list(pages.values())
           and all(e["doc"] == "Protocol" for q in v["items"] for e in q["evidence"]),
           "A paper release requires the same Protocol-only scope used in Guided.")
    frozen = [e["manifest"] for e in papers.events(v["id"]) if e["type"] == "freeze"]
    items = {q["id"]: q for q in v["items"]}
    _guard(items and len(items) == len(v["items"]) and len(frozen) == 1
           and [(r["itemId"], r["revision"]) for r in frozen[0]]
           == [(k, paper_digest(q)) for k, q in items.items()],
           "Freeze this exact paper before contributing.")
    _guard(v["baseline"] == (base["hash"] if base else ""), "Restore the frozen intake baseline.")
    if base:
        canonical = json.dumps(base["raw"], sort_keys=True, ensure_ascii=False, allow_nan=False)
        _guard(sha256(canonical.encode()).hexdigest() == v["baseline"]
               and all(p["id"] in items and p["id"] in v["origins"]
                       for p in base["raw"]["comparison"]["prompts"]),
               "The paper must include every question from the pinned original submission.")

    sessions = {s["id"]: s for s in project["guided"]
                if (s.get("paperHandoff") or {}).get("edition") == v["id"]}
    seen, chosen = set(), []
    for d in scope:
        flow = sessions.get(d.get("guidedId"))
        if not flow:
            continue
        ref = flow["paperHandoff"]
        key = ref["itemId"]
        _guard(ref["paper"] == v["paper"] and key in items and key not in seen
               and len(d["questions"]) == 1, "Each frozen question needs one distinct Guided review.")
        _guard(_eligible(d, reviews, pages) and _approved_step(flow, d, reviews, digest),
               f"Finish and save the independent review for {key}.")
        item, q = items[key], d["questions"][0]
        origin, intake = v["origins"].get(key), d.get("intake")
        _guard(flow["questionId"] == q["id"] and (
            (not origin and not intake and flow["mode"] == "propose") or
            (origin and flow["mode"] == "review" and d["id"] == origin["decisionId"]
             and q["id"] == origin["questionId"] and d["revision"] > origin["revision"]
             and ((not base and not intake) or (intake and intake["promptId"] == key
                                               and intake["hash"] == v["baseline"])))),
            f"{key} no longer matches the original question identity.")
        expected = [(c["text"], c["dimension"], c["importance"], c.get("scoring", "Add"))
                    for c in item["criteria"]]
        actual = [(c["text"], c["dimension"], c["importance"], c["scoring"]) for c in q["criteria"]]
        _guard(all(q[field] == item[field] for field in ("prompt", "kind", "element"))
               and expected == actual
               and (not item["referenceAnswer"] or item["referenceAnswer"] == q.get("referenceAnswer"))
               and (not item["rule"] or item["rule"] == d["rule"])
               and all(any(e["sectionId"] == f"protocol:{digest}:p{r['page']}" and e["quote"] == r["quote"]
                           for e in d["evidence"]) for r in item["evidence"]),
               f"{key} changed in Guided. Revise, test and freeze the updated paper first.")
        seen.add(key)
        chosen.append(d)
    _guard(len(seen) == len(items), f"Guided approvals saved for {len(seen)} of {len(items)} frozen questions.")
    return chosen


def render(data: dict, req: Upload, papers: Papers | None = None, *, paper_only=False) -> tuple[dict, dict | None]:
    """Check the exact review, protocol and complete baseline on the server before network access."""
    _guard(paper_only or not data.get("practice"), "Practice workspaces cannot submit to HF.")
    project = next(p for p in data["projects"] if p["id"] == req.projectId)
    trial = next(t for t in data["trials"] if t["id"] == req.trialId and t["id"] in project["trialIds"])
    key = _trial(trial["doi"])
    _guard(re.fullmatch(r"10\.[0-9]{4,9}_[a-z0-9_.-]+", key) and ".." not in key
           and not key.endswith(".") and len(key) <= 96,
           "Add the trial's publication DOI before uploading.")
    doc = trial["workflowProtocol"]
    digest = sha256(_json([p["text"] for p in doc["sections"]])).hexdigest()
    _guard(digest == doc["hash"], "The indexed protocol changed. Verify the evidence again.")
    pages = {f"protocol:{digest}:p{i}": s["text"] for i, s in enumerate(doc["sections"], 1)
             if s["id"] == f"protocol:{digest}:p{i}" and s["page"] == str(i)}
    scope = [d for d in data["decisions"] if d["projectId"] == req.projectId and d["trialId"] == req.trialId]
    target = next(d for d in scope if d["id"] == req.decisionId)
    _guard(target["revision"] == req.revision and _eligible(target, data["reviews"], pages),
           "Save this approved revision and its protocol evidence before retrying.")
    session = next(s for s in project["guided"] if s["id"] == target["guidedId"])
    _guard(_approved_step(session, target, data["reviews"], digest),
           "Complete and save all review checkpoints before contributing.")
    keys = {key, _trial(trial["id"]), _trial(trial["name"])}
    candidates = [s for s in project.get("submissions", []) if _trial(s["trialId"]) in keys]
    base = max(candidates, key=lambda s: datetime.fromisoformat(s["submittedAt"]), default=None)
    _guard((base["hash"] if base else "") == req.baselineHash and
           (not base or sum(datetime.fromisoformat(s["submittedAt"]) == datetime.fromisoformat(base["submittedAt"])
                             for s in candidates) == 1), "Review the latest intake before contributing.")
    originals = base["raw"]["comparison"]["prompts"] if base else []
    _guard(not base or len(originals) == len(base["questions"]), "Incomplete original submission.")
    positions = {r["id"]: i for i, r in enumerate(originals)}
    _guard(all(p["id"] == f"P-{i:03}" for i, p in enumerate(originals, 1)), "Check original numbering.")
    paper = "paperHandoff" in session
    _guard(paper or not paper_only, "Save the paper handoff before previewing this release.")
    if paper:
        scope = _paper_scope(papers, session, project, scope, base, data["reviews"], pages, digest)
    else:
        # A different workflow must not accidentally publish pending paper approvals.
        reserved = {s["id"] for s in project["guided"] if "paperHandoff" in s}
        scope = [d for d in scope if d.get("guidedId") not in reserved]
    prompts = [None] * len(originals)
    included = set()
    for d in scope:
        intake = d.get("intake")
        if (intake and intake["hash"] != req.baselineHash) or not _eligible(d, data["reviews"], pages):
            continue
        original = None
        if intake:
            idx = positions[intake["promptId"]]
            original = base["questions"][idx]["question"]["id"]
        for q in d["questions"]:
            replace = intake and (len(d["questions"]) == 1 or q["id"] == original)
            slot = positions[intake["promptId"]] if replace else len(prompts)
            prompt = _render(q, d["category"], f"P-{slot+1:03}")
            if not paper and not intake and d["id"] != target["id"] and any(_already_present(p, prompt) for p in originals):
                continue
            if replace:
                _guard(prompts[slot] is None, "Multiple replacements for an original question.")
            else:
                prompts.append(None)
            prompts[slot] = prompt
        included.add(d["id"])
    _guard(target["id"] in included, "Approve a change to this baseline first.")
    _guard(not paper or (len(scope) == len(prompts) and None not in prompts),
           "Every release row must match one approved frozen question.")
    for i, saved in enumerate(originals):
        if prompts[i] is None:
            _guard(req.keepOriginals, "Confirm the unchanged upstream questions before contributing.")
            prompts[i] = _original(saved)
    _guard(len(prompts) <= 100 and sum(len(r["criteria"]) for p in prompts for r in p["rubrics"]) <= 500,
           "Split the release into smaller submissions.")
    _guard(len({" ".join(p["question"].split()).casefold() for p in prompts}) == len(prompts),
           "Remove duplicate questions before contributing.")
    _guard(prompts != originals, "No changes to upload.")
    comparison = {"trial_id": key, "username": req.username, "prompts": prompts}
    raw = _json(comparison)
    _guard(len(raw) <= 2 * 1024 * 1024 and b"\\u0000" not in raw, "Check contribution size and text.")
    _guard(sha256(raw).hexdigest() == req.hash, "Saved content differs from this preview. Reopen Contribute.")
    return comparison, base


def _folder(trial: str, user: str) -> str:
    return "submissions/" + re.sub(r"[^a-zA-Z0-9_-]", "_", trial + "__" + user)


def _oid(s: str) -> str:
    _guard(isinstance(s, str) and re.fullmatch(r"[0-9a-f]{40,64}", s), "HF did not return a commit ID.")
    return s


def _latest(client: httpx.Client, head: str, folder: str) -> dict | None:
    """Pin reads to the same commit used as the atomic write precondition."""
    r = client.get(f"{API}/tree/{head}/{quote(folder)}", params={"expand": "true"})
    if r.status_code == 404 and r.headers.get("x-error-code") == "EntryNotFound":
        return None
    r.raise_for_status()
    files = []
    while True:
        files.extend(x for x in r.json() if x["type"] == "file" and x["path"].endswith(".json"))
        if "next" not in r.links:
            break
        # Never forward a write token to a pagination URL provided by the response.
        cursor = httpx.URL(r.links["next"]["url"]).params.get("cursor")
        _guard(cursor and cursor != r.request.url.params.get("cursor"), "Could not list all HF versions.")
        r = client.get(f"{API}/tree/{head}/{quote(folder)}", params={"expand": "true", "cursor": cursor})
        r.raise_for_status()
    return max(files, key=lambda x: x["path"], default=None)


def _read(client: httpx.Client, revision: str, path: str) -> dict:
    r = client.get(f"/datasets/{REPO}/raw/{revision}/{quote(path)}")
    r.raise_for_status()
    return r.json()


def _receipt(record: dict, commit: str, digest: str) -> dict:
    return {"mode": "uploaded", "trialId": record["trial_id"], "username": record["username"],
            "count": len(record["comparison"]["prompts"]), "at": record["submittedAt"],
            "submissionId": record["submissionId"], "version": record["version"],
            "commit": _oid(commit), "hash": digest}


def publish(client: httpx.Client, comparison: dict, base: dict | None, digest: str) -> dict:
    """One regular JSON file in one conditional HF commit. Never promote or mark reviewed."""
    key, user = comparison["trial_id"], comparison["username"]
    folder = _folder(key, user)
    head = _oid(client.get(API + "/revision/main").raise_for_status().json()["sha"])
    latest = _latest(client, head, folder)
    if latest:
        record = _read(client, head, latest["path"])
        _guard(record["username"] == user and record["trial_id"] == key,
               "The destination already belongs to another contributor or DOI.")
        if record["comparison"] == comparison and record["submissionId"] == latest["path"]:
            # Recovery after a lost HTTP response. No second commit.
            return _receipt(record, latest["lastCommit"]["id"], digest)
        _guard(base and latest["path"] == base["id"] and record == base["raw"],
               "HF has a different version. Import its latest submission and reconcile changes.")
    if base and base["author"] != user:
        original = _latest(client, head, _folder(key, base["author"]))
        _guard(original and original["path"] == base["id"] and _read(client, head, original["path"]) == base["raw"],
               "The source version changed or cannot be verified on HF. Refresh the original submission.")
    elif base and not latest:
        raise HTTPException(409, "The original version could not be verified on HF.")
    now = datetime.now(timezone.utc).isoformat(timespec="microseconds")
    version = now.replace(":", "-").replace(".", "-")
    path = f"{folder}/{version}.json"
    _guard(not latest or latest["path"] < path, "Check the time and latest HF version.")
    record = {"submissionId": path, "version": version, "submittedAt": now, "trial_id": key,
              "username": user, "comparison": comparison}
    header = {"key": "header", "value": {"summary": "Submit reviewed questions from Studio",
                                        "description": "", "parentCommit": head}}
    file = {"key": "file", "value": {"path": path, "encoding": "base64",
                                       "content": base64.b64encode(_json(record)).decode("ascii")}}
    response = client.post(API + "/commit/main", content=_json(header) + b"\n" + _json(file) + b"\n",
                           headers={"Content-Type": "application/x-ndjson"})
    commit = _oid(response.raise_for_status().json()["commitOid"])
    _guard(_read(client, commit, path) == record, "Submission could not be verified. Retry this same bundle.")
    return _receipt(record, commit, digest)


def _rebuild(store: WorkspaceStore, raw: bytes, *, preview=False):
    try:
        req = Upload.model_validate_json(raw)
    except ValidationError as exc:
        raise HTTPException(422, "Confirm the exact contribution preview.") from exc
    if preview:
        _guard(not req.confirmUpload, "A local check cannot authorize an upload.")
    elif not req.confirmUpload or not _author() or req.username != _author():
        raise HTTPException(403, "Direct upload requires confirmation and an authorized contributor.")
    try:
        comparison, base = render(store.read()["data"], req, Papers(store.path), paper_only=preview)
        return req, comparison, base
    except (KeyError, StopIteration, IndexError, TypeError, ValueError, AttributeError) as exc:
        raise HTTPException(409, "Wait for the current approval and checkpoints to save, then retry.") from exc


def _submit(store: WorkspaceStore, raw: bytes) -> dict:
    req, comparison, base = _rebuild(store, raw)
    try:
        with httpx.Client(base_url="https://huggingface.co", timeout=30, follow_redirects=False,
                          headers={"Authorization": "Bearer " + os.environ["STUDIO_HF_TOKEN"].strip()}) as client:
            return publish(client, comparison, base, req.hash)
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status in {401, 403}:
            raise HTTPException(403, "Upload permission denied. Check the configured HF account.") from exc
        if status in {409, 412}:
            raise HTTPException(409, "HF changed during submission. Refresh and check the latest version.") from exc
        raise HTTPException(502, "Unable to verify the HF submission. Retry with the same preview.") from exc
    except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as exc:
        raise HTTPException(502, "Unable to verify the HF submission. Retry with the same preview.") from exc


def install_contribute(app: FastAPI, read_payload, store: WorkspaceStore, _storage) -> None:
    @app.get("/api/contribute/config")
    def config():
        return {"enabled": bool(_author()), "author": _author()}

    @app.post("/api/contribute/paper-check")
    async def paper_check(request: Request):
        payload = await read_payload(request, "application/json", 8 * 1024)
        req, _, _ = await run_in_threadpool(_rebuild, store, payload, preview=True)
        return {"hash": req.hash}

    @app.post("/api/contribute")
    async def contribute(request: Request):
        payload = await read_payload(request, "application/json", 8 * 1024)
        return await run_in_threadpool(_submit, store, payload)
