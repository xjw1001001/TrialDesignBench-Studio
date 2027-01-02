"""Local API and static application for TrialDesignBench Studio."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import sqlite3

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .extract import MAX_PDF_BYTES, extract_document
from .models import Snapshot, Studio
from .ai_service import install_ai
from .contribute import install_contribute
from .harbor_service import install_harbor, validate_harbor_history
from .harbor_single import install_single, validate_single_history
from .persistence import StaleWrite, WorkspaceStore
from .scoring_policy import channel
from .paper.api import install_papers
from .judge_calibration.api import install_calibration

ROOT = Path(__file__).resolve().parent.parent
HOST = re.compile(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?", re.IGNORECASE)
MAX_STATE_BYTES = 48 * 1024 * 1024


def data_dir() -> Path:
    if path := os.getenv("STUDIO_DATA_DIR"):
        return Path(path).resolve()
    return Path(os.getenv("LOCALAPPDATA", Path.home() / ".local" / "share")) / "TrialDesignBenchStudio"


def load_seed(root: Path) -> dict:
    def load(name: str):
        return json.loads((root / "data" / name).read_text(encoding="utf-8-sig"))

    initial = load("seed.json")
    initial["trials"] = load("trials.json")
    return Studio.model_validate(initial).model_dump()


async def read_payload(request: Request, media_type: str, limit: int) -> bytes:
    actual = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if actual != media_type:
        raise HTTPException(415, f"Expected {media_type}.")
    size = f"{limit // 1024**2} MiB" if limit >= 1024**2 else f"{limit // 1024} KiB"
    too_big = f"The upload exceeds the {size} limit."
    try:
        if int(request.headers.get("content-length", "0")) > limit:
            raise HTTPException(413, too_big)
    except ValueError as exc:
        raise HTTPException(400, "Invalid content length.") from exc
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, too_big)
        body.extend(chunk)
    if not body:
        raise HTTPException(400, "No content was received.")
    return bytes(body)


def create_app(root: Path = ROOT, storage: Path | None = None) -> FastAPI:
    dist = (root / "dist").resolve()
    store = WorkspaceStore((storage or data_dir()) / "studio.sqlite3", lambda: load_seed(root))
    app = FastAPI(title="TrialDesignBench Studio", docs_url=None, redoc_url=None, openapi_url=None)

    install_ai(app, read_payload, storage or data_dir())
    install_calibration(app, read_payload, storage or data_dir(), store, root)
    papers_enabled = os.environ.get("STUDIO_PAPERS", "1") != "0"
    if papers_enabled:
        install_papers(app, read_payload, store, storage or data_dir())
    install_contribute(app, read_payload, store, storage or data_dir())
    install_harbor(app, read_payload, store, storage or data_dir())
    install_single(app, read_payload, store, storage or data_dir())

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        host = request.headers.get("host", "").lower()
        if not HOST.fullmatch(host):
            return JSONResponse({"detail": "Studio accepts loopback hosts only."}, status_code=403)
        if request.method not in {"GET", "HEAD"}:
            origin = request.headers.get("origin", "").lower()
            if ((origin and origin != f"{request.url.scheme}://{host}") or
                    request.headers.get("sec-fetch-site") in {"cross-site", "same-site"}):
                return JSONResponse({"detail": "Open Studio on the same local origin."}, status_code=403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if not request.url.path.startswith("/assets/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(sqlite3.Error)
    async def db_problem(request: Request, exc: sqlite3.Error):
        return JSONResponse(
            {"detail": "Workspace storage is unavailable. Check disk space and folder access, then retry."},
            status_code=503,
        )

    @app.get("/api/health")
    def health():
        return {"ok": True, "status": "ok"}

    @app.get("/api/state")
    def state():
        # Reading history must also work with no scorer or a misconfigured process.
        headers = {"X-Studio-Papers": "1" if papers_enabled else "0"}
        try:
            headers["X-Studio-Scoring-Version"] = channel()
        except ValueError:
            pass
        return JSONResponse(store.read(), headers=headers)

    @app.get("/api/scoring-policy")
    def scoring_policy():
        from .scoring_policy import resolve
        try:
            return resolve()[1]
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(409, "Check the installed scoring environment.") from exc

    @app.get("/api/pages/{trial_id}")
    def reference_pages(trial_id: str):
        # Only the preloaded trials have separate raw text. Look up the ID
        # inside the corpus rather than treating it as part of a file path.
        try:
            text = (root / "data" / "fulltext.json").read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            return {"pages": []}
        return {"pages": json.loads(text).get(trial_id, [])}

    @app.put("/api/state")
    async def save(request: Request):
        payload = await read_payload(request, "application/json", MAX_STATE_BYTES)
        return await run_in_threadpool(validate_and_write, store, payload)

    async def run_offline(request: Request, worker, limit: int):
        from .compile_task import _unique_fields
        body = await read_payload(request, "application/json", limit)
        try:
            payload = json.loads(body, object_pairs_hook=_unique_fields)
        except (ValueError, RecursionError) as exc:
            raise HTTPException(400, "Invalid JSON payload.") from exc
        if not isinstance(payload, dict):
            raise HTTPException(422, "Supply a JSON object.")
        try:
            return await run_in_threadpool(worker, payload)
        except ValueError as exc:
            raise HTTPException(422, str(exc)[:480]) from exc
        except (ImportError, RuntimeError) as exc:
            raise HTTPException(
                503, "Local TrialDesignBench engine unavailable. Check the Python package and restart Studio."
            ) from exc
        except Exception as exc:
            raise HTTPException(422, "The local engine could not process this task. Check the source and rubric.") from exc

    @app.post("/api/compile")
    async def compile_endpoint(request: Request):
        from .compile_task import compile_task
        from .compiled_scores import compile_local
        def compile_for_version(payload):
            if channel() == "2":
                return compile_local(store.path.parent, payload)
            return compile_task(payload)
        return await run_offline(request, compile_for_version, 24 * 1024 * 1024)

    @app.post("/api/score-compiled")
    async def score_compiled_endpoint(request: Request):
        from .compiled_scores import score_compiled
        return await run_offline(request, lambda body: score_compiled(store.path.parent, body), 1024 * 1024)

    @app.post("/api/score-guided")
    async def score_guided_endpoint(request: Request):
        from .compiled_scores import score_guided
        return await run_offline(request, score_guided, 2 * 1024 * 1024)

    @app.post("/api/score")
    async def score_endpoint(request: Request):
        from .score_task import score_task
        from .scoring_policy import channel
        # A caller can require a version but can never select the engine.
        expected = request.headers.get("X-Studio-Scoring-Version")
        if expected is not None:
            try:
                if expected != channel():
                    raise HTTPException(409, "Use the scoring version required by this workflow.")
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
        return await run_offline(request, score_task, 1024 * 1024)

    @app.post("/api/extract")
    async def extract(request: Request):
        raw = await read_payload(request, "application/pdf", MAX_PDF_BYTES)
        return await run_in_threadpool(extract_document, raw)

    @app.api_route("/{resource:path}", methods=["GET", "HEAD"])
    def frontend(resource: str):
        if resource == "api" or resource.startswith("api/"):
            raise HTTPException(404, "Unknown API endpoint.")
        if "\\" in resource or ":" in resource or "\x00" in resource or ".." in resource.split("/"):
            raise HTTPException(404, "Unknown path.")
        try:
            file = (dist / resource).resolve()
            if not file.is_relative_to(dist):
                raise HTTPException(404, "Unknown path.")
            if file.is_file():
                return FileResponse(file)
        except (OSError, ValueError):
            raise HTTPException(404, "Unknown path.")
        if resource.startswith("assets/") or file.suffix:
            raise HTTPException(404, "Unknown asset.")
        index = (dist / "index.html").resolve()
        if not index.is_relative_to(dist) or not index.is_file():
            raise HTTPException(503, "Build the Studio frontend before opening the app.")
        return FileResponse(index)

    return app


def validate_and_write(store: WorkspaceStore, raw: bytes) -> JSONResponse:
    try:
        snapshot = Snapshot.model_validate_json(raw)
    except ValidationError as exc:
        issue = exc.errors(include_input=False, include_url=False)[0]
        path = ".".join(str(part) for part in issue["loc"]) or "workspace"
        raise HTTPException(422, f"Invalid {path}. {issue['msg']}") from exc
    try:
        incoming = snapshot.data.model_dump()
        before = store.read()
        if snapshot.version != before["version"]:
            raise StaleWrite(before["version"])
        try:
            validate_harbor_history(store.path.parent / "harbor", before["data"], incoming)
            validate_single_history(store.path.parent / "harbor-single", before["data"], incoming)
        except (ValueError, KeyError, TypeError, OSError, RecursionError) as exc:
            raise HTTPException(422, "Preserve original Harbor results and reopen the latest checkpoint.") from exc
        # Existing references (including past submissions) must keep resolving
        # to the same protocol even when the primary source is a separate SAP.
        pins = {t["id"]: t.get("workflowProtocol") for t in incoming["trials"]}
        for trial in before["data"]["trials"]:
            if "workflowProtocol" in trial and pins.get(trial["id"]) != trial["workflowProtocol"]:
                raise HTTPException(422, "A pinned protocol cannot be replaced or removed.")
        # Guided comments may predate the first model score. Keep them and the
        # submitted versions they refer to even when the author reopens a task.
        saved_reviews = {r["id"]: r for r in incoming["reviews"]}
        for review in before["data"]["reviews"]:
            if (review.get("guidedId") or review.get("harborPairId")) and saved_reviews.get(review["id"]) != review:
                raise HTTPException(422, "Add a new note instead of changing saved review feedback.")
        decisions = {d["id"]: d for d in incoming["decisions"]}
        for old in before["data"]["decisions"]:
            if old.get("guidedId"):
                saved = decisions.get(old["id"], {}).get("history", [])
                if saved[:len(old["history"])] != old["history"]:
                    raise HTTPException(422, "Submitted guided revisions must stay in the history.")
        for collection in ("aiAttempts", "aiGrades", "calibrations"):
            exists = {item["id"]: item for item in incoming.get(collection, [])}
            if any(exists.get(item["id"]) != item for item in before["data"].get(collection, [])):
                raise HTTPException(422, "Saved attempts, reviews and scores are append-only.")
        # Existing scorecards are immutable, even when the installed scorer changes.
        # Never resolve an engine just to browse or save unrelated work.
        saved_cards = before["data"].get("calibrations", [])
        prior = {item["id"] for item in saved_cards}
        added = [item for item in incoming.get("calibrations", []) if item["id"] not in prior]
        if added:
            from .score_task import verify_new_v1
            from .scoring_policy import resolve
            try:
                config, policy = resolve()
            except (ValueError, RuntimeError) as exc:
                raise HTTPException(409, "Reconnect the pinned scoring environment before saving scores.") from exc
            # The AI review opens the first card for a grade. Keep existing
            # archives readable, but never prepend another score for that grade.
            scored_grades = {card["gradeId"] for card in saved_cards if card["mode"] == "ai"}
            for card in added:
                score = card["scores"]
                if score["version"] != policy["scoringVersion"] or (
                        score["version"] == "2" and score["weights"] != policy["weights"]):
                    raise HTTPException(409, "Save new scorecards with the active scoring version and weights.")
                if card["mode"] == "ai":
                    if card["gradeId"] in scored_grades:
                        raise HTTPException(422, "This AI grade already has a saved scorecard.")
                    scored_grades.add(card["gradeId"])
                # v2 cards carry the weights needed for offline validation in Scorecard.
                if score["version"] == "1":
                    try:
                        verify_new_v1(card, config)
                    except ValueError as exc:
                        raise HTTPException(422, "Check the scorecard against its Add criteria and verdicts.") from exc
                else:
                    from .compiled_scores import verify_proposed_card
                    try:
                        verify_proposed_card(store.path.parent, card)
                    except ValueError as exc:
                        raise HTTPException(422, "Rebuild the matching private rubric before saving this card.") from exc
        history = before["data"].get("feedback", [])
        if incoming.get("feedback", [])[:len(history)] != history:
            raise HTTPException(422, "Saved feedback events are append-only.")
        # Check new links even when both scorecards were saved previously. Leave
        # historical links intact and use only the frozen scores, never the active scorer.
        retests = [e for e in incoming.get("feedback", [])[len(history):] if "retestId" in e]
        if retests:
            referenced = {e[key] for e in retests for key in ("reportId", "retestId")}
            rules = {}
            for card in incoming["calibrations"]:
                if card["id"] not in referenced:
                    continue
                scores = card["scores"]
                # Snapshot validates unique targets and aligns links with scored rows.
                for q, row in zip(card["links"], scores["questions"], strict=True):
                    for c in q["criteria"]:
                        key = (card["id"], q["questionId"], c["criterionId"])
                        rules[key] = (scores["version"], scores.get("weights"), row["possible"],
                                      c["importance"], c.get("scoring", "Add"))
            for event in retests:
                target = (event["questionId"], event["criterionId"])
                original = rules[event["reportId"], *target]
                if original[0] not in {"1", "2"} or original != rules[event["retestId"], *target]:
                    raise HTTPException(422, "Retest with the same known scoring version, weights, "
                                             "question total and criterion importance.")
        return JSONResponse(store.write(snapshot.version, incoming))
    except StaleWrite as exc:
        return JSONResponse({"detail": str(exc), "version": exc.version}, status_code=409)


app = create_app()
