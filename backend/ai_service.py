"""Local model controls. Previews are bound to the exact request and expire after ten minutes."""
from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import hashlib
import json
import os
import secrets
from threading import RLock
import time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import HTTPException, Request
from fastapi.responses import JSONResponse, RedirectResponse
from .plan_session import CALLBACK, TTL, PlanSession
from starlette.concurrency import run_in_threadpool

from packages.tdb_assist import OPERATIONS as AUTHOR_OPERATIONS

from . import ai_provider
from .ai_provider import OPENAI_BASE, Provider, ProviderError, validate_provider
from .ai_prompts import prepare, validate_result
from .paper.author import OPERATIONS as PAPER_OPERATIONS
from .solver_api import SolverReplyError

ROLES = ("author", "answer", "judge")
ROLE_FOR = {
    **dict.fromkeys(AUTHOR_OPERATIONS | PAPER_OPERATIONS, "author"),
    "figure": "author", "answer": "answer", "solver": "answer", "judge": "judge",
}
DEFAULT_LIMITS = {"decision": 2048, "questions": 4096, "answer": 8192, "judge": 8192}


def _fingerprint(obj):
    raw = json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def single_response_hash(value):
    return _fingerprint(sorted(value.items()))


def _require(ok, message, code=422):
    if not ok:
        raise HTTPException(code, message)


def _utc():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class AIService:
    """Single-process localhost application. Do not mount this on a shared network."""

    def __init__(self, directory, env=None, provider_call=None):
        self.plan = PlanSession(directory)
        self.plan_models = {r: "" for r in ROLES}
        env = os.environ if env is None else env
        self.call = provider_call or ai_provider.complete
        self.lock = RLock()
        self.recent = deque(maxlen=40)
        self.pending = {}
        self.count = 0
        self.ceiling = 8
        self.busy = False
        self.session_key = ""
        self.env_key = ""
        self.url = env.get("STUDIO_AI_BASE_URL", "").strip().rstrip("/") or OPENAI_BASE
        self.kind = "openai" if self.url == OPENAI_BASE else "compatible"
        if self.kind == "openai":
            # Never reuse a key intended for an alternate OpenAI-compatible endpoint.
            if (env.get("OPENAI_BASE_URL") or OPENAI_BASE).rstrip("/") == OPENAI_BASE:
                self.env_key = env.get("OPENAI_API_KEY", "").strip()
        else:
            self.env_key = env.get("STUDIO_AI_API_KEY", "").strip()
        name = env.get("STUDIO_AI_MODEL", "gpt-5.4-mini" if self.kind == "openai" else "")
        self.models = {r: env.get("STUDIO_AI_" + r.upper() + "_MODEL", name).strip() for r in ROLES}
        self.limits = dict(DEFAULT_LIMITS)
        self.problem = ""
        try:
            validate_provider(Provider(self.kind, self.url, "", "model"), require_key=False)
        except ProviderError:
            self.problem = "Invalid STUDIO_AI_BASE_URL. Check the endpoint on the server and restart."
        for r, model in self.models.items():
            if not self._valid_model(model):
                self.models[r] = ""

    def _valid_model(self, model):
        try:
            validate_provider(Provider("openai", OPENAI_BASE, "", model), require_key=False)
        except ProviderError:
            return False
        return not model.lower().startswith(("sk-", "sk_", "bearer")) and not any(
            key and key in model for key in (self.env_key, self.session_key)
        )

    def _config(self, operation):
        if self.plan.current:
            return Provider("chatgpt", OPENAI_BASE, "", self.plan_models[ROLE_FOR[operation]])
        return Provider(self.kind, self.url, self.session_key or self.env_key, self.models[ROLE_FOR[operation]])

    def status(self):
        with self.lock:
            host = "" if self.problem else urlsplit(self.url).netloc
            key = "session" if self.session_key else "environment" if self.env_key else "none"
            ready = not self.problem and all(self.models.values()) and (key != "none" or self.kind == "compatible")
            using_plan = bool(self.plan.current)
            return {
                "kind": "chatgpt" if using_plan else self.kind,
                "host": "api.openai.com" if using_plan else host,
                "keySource": "none" if using_plan else key,
                "ready": self.plan.ready if using_plan else bool(ready),
                "supportsMatch": True,
                "supportsConsult": True,
                "supportsEvidence": True,
                "supportsFigure": True,
                "supportsStudySet": True,
                "supportsCritic": True,
                "supportsPanel": True,
                "supportsHarborReceipts": True,
                "problem": "" if using_plan else self.problem, "plan": self.plan.public(),
                "models": (self.plan_models if using_plan else self.models).copy(), "limits": self.limits.copy(),
                "count": self.count, "ceiling": self.ceiling, "busy": self.busy, "recent": list(self.recent),
            }

    def _select_models(self):
        slugs = [m["slug"] for m in self.plan.models]
        for role in ROLES:
            preferred = self.plan_models[role]
            self.plan_models[role] = preferred if preferred in slugs else next(iter(slugs), "")

    def plan_action(self, body, uri):
        with self.lock:
            _require(not self.busy, "Wait for the active model call to finish.", 409)
            if body.get("action") == "begin" and set(body) == {"action", "profile"}:
                url, browser = self.plan.begin(body["profile"], uri)
                self.pending.clear()
                response = JSONResponse({"url": url})
                response.set_cookie("studio_login", browser, httponly=True, samesite="lax",
                                    max_age=TTL, path=CALLBACK)
                return response
            if body == {"action": "logout"}:
                self.plan.logout()
                self.plan_models = {r: "" for r in ROLES}
            elif body == {"action": "refresh"} and self.plan.granted:
                self.plan.reload()
                self._select_models()
            elif body == {"action": "ack"} and self.plan.current:
                self.plan.acknowledge()
                return self.status()
            else:
                raise HTTPException(422, "Choose a valid ChatGPT action.")
            self.pending.clear()
            return self.status()

    def finish_login(self, query, browser, uri):
        with self.lock:
            if self.busy or not self.plan.pending:
                return False
            try:
                if self.plan.finish(query, browser, uri):
                    self.pending.clear()
                    if self.plan.granted:
                        self.plan.reload()
                    self._select_models()
                return True
            except ProviderError as exc:
                if self.plan.pending is not None:
                    return False
                self.plan.message = str(exc)
                return True
            except Exception:
                # Never propagate the callback URL, authorization code or identity to logs.
                self.plan.message = "Sign-in could not finish. Check local storage and start again."
                return True

    def configure(self, body):
        with self.lock:
            _require(not self.busy, "Wait for the active model call to finish.", 409)
            if self.plan.current:
                _require(set(body) == {"models", "limits", "ceiling"},
                         "Sign out before switching to the API connection.", 409)
            if set(body) == {"clearKey"} and body["clearKey"] is True:
                self.session_key = ""
                self.pending.clear()
                return self.status()
            _require(set(body) in ({"models", "limits", "ceiling"}, {"models", "limits", "ceiling", "key"}),
                     "Invalid settings. Only server configuration can change the endpoint.")
            models, limits, ceiling = body["models"], body["limits"], body["ceiling"]
            _require(isinstance(models, dict) and set(models) == set(ROLES)
                     and all(self._valid_model(v) for v in models.values()),
                     "Enter model IDs for authoring, answering and judging.")
            _require(isinstance(limits, dict) and set(limits) == set(DEFAULT_LIMITS)
                     and all(type(n) is int and 256 <= n <= 32768 for n in limits.values()),
                     "Use whole output token limits from 256 to 32,768.")
            _require(type(ceiling) is int and 0 <= ceiling <= 100,
                     "Set a whole session call limit from 0 to 100.")
            if "key" in body:
                _require(self.kind == "openai", "Use a dedicated server key with a custom endpoint.")
                key = body["key"]
                _require(isinstance(key, str) and len(key) >= 12 and all(key not in name for name in models.values()),
                         "Enter a valid API key or leave this field empty.")
                validate_provider(Provider("openai", OPENAI_BASE, key, models["author"]))
                self.session_key = key
            if self.plan.current:
                _require(set(models.values()) <= {m["slug"] for m in self.plan.models},
                         "Select models from your current ChatGPT connection.")
                self.plan_models = models.copy()
            else:
                self.models = models.copy()
            self.limits, self.ceiling = limits.copy(), ceiling
            self.plan.pending = None
            self.pending.clear()
            return self.status()

    def _prepare(self, body, *, model_override=None):
        op, payload = body.get("operation"), body.get("payload")
        _require(isinstance(op, str) and op in ROLE_FOR and isinstance(payload, dict), "Unknown AI operation.")
        system, content, schema = prepare(op, payload)
        config = self._config(op)
        if model_override is not None:
            # Only server-built experiments can select a model per call. Never
            # change the shared session defaults or accept provider details.
            _require(isinstance(model_override, str) and self._valid_model(model_override),
                     "Choose a valid model ID.")
            if self.plan.current:
                _require(model_override in {m["slug"] for m in self.plan.models},
                         "Choose a model available on your ChatGPT plan.", 409)
            config = Provider(config.kind, config.base_url, config.key, model_override)
        # Whole-study drafts include several answers and rubrics. Use the larger output
        # budget while keeping the author role and its selected model.
        budget = op if op in DEFAULT_LIMITS else "questions"
        if op in ("solver", "study_set", "study_map", "plan_revision"):
            budget = "answer"
        limit = None if self.plan.current else self.limits[budget]
        digest = _fingerprint([op, config.kind, config.base_url, config.model, limit, system, content, schema])
        return op, payload, system, content, schema, config, limit, digest

    def _ticket(self, digest):
        # Call under the service lock. Store only the digest, never private prompts.
        now = time.monotonic()
        self.pending = {k: t for k, t in self.pending.items() if t[0] > now}
        if len(self.pending) >= 32:
            del self.pending[next(iter(self.pending))]
        ticket = secrets.token_urlsafe(32)
        self.pending[ticket] = (now + 600, digest)
        return ticket

    def preview(self, body):
        _require(set(body) == {"operation", "payload"}, "Invalid preview request.")
        with self.lock:
            op, _, system, content, schema, cfg, limit, digest = self._prepare(body)
            ticket = self._ticket(digest)
            return {
                "ticket": ticket, "operation": op, "model": cfg.model, "system": system,
                "content": content, "schema": schema, "maxTokens": limit, "requestHash": digest,
                "characters": len(system) + (len(content["image"]) if op == "figure" else len(content))
                + len(json.dumps(schema, ensure_ascii=False)),
                "status": self.status(),
            }

    def _reserve(self, ticket, digest, cfg, calls=1):
        # Reserve the entire batch under the lock before any reviewer can send.
        pending = self.pending.pop(ticket, None)
        _require(pending and pending[0] > time.monotonic() and pending[1] == digest,
                 "This preview changed, expired or was already used. Review a fresh preview.", 409)
        _require(not self.busy, "A model call is already in progress.", 409)
        _require(self.count + calls <= self.ceiling, "The server session call limit has been reached.", 429)
        _require(self.status()["ready"], "Configure the model connection first.", 409)
        token = None
        if cfg.kind == "chatgpt":
            _require(cfg.model in {m["slug"] for m in self.plan.models},
                     "Refresh the ChatGPT model list.", 409)
            token = self.plan.token()
        else:
            validate_provider(cfg)
        self.count += calls
        self.busy = True
        return token

    @staticmethod
    def _receipt(cfg, op, digest):
        return {
            "id": str(uuid4()), "time": _utc(), "operation": op, "billing": cfg.kind,
            "host": urlsplit(cfg.base_url).netloc, "model": cfg.model, "requestedModel": cfg.model,
            "requestHash": digest, "inputTokens": None, "outputTokens": None, "status": "failed",
        }

    def _complete(self, cfg, token, system, content, schema, limit, receipt):
        if cfg.kind == "chatgpt":
            try:
                options = {"solver": True} if receipt["operation"] == "solver" else {}
                result = self.plan.call(token, cfg.model, system, content, schema, **options)
            except ProviderError as exc:
                with self.lock:
                    self.plan.problem(exc)
                    if not self.plan.ready:
                        self.pending.clear()
                raise
        else:
            result = self.call(cfg, system, content, schema, limit)
        for key in ("inputTokens", "outputTokens", "model"):
            receipt[key] = result[key]
        return result["value"]

    def execute(self, body):
        _require(set(body) == {"payload", "operation", "ticket", "confirm"} and body.get("confirm") is True
                 and isinstance(body["ticket"], str), "Preview and confirm a single request first.")
        with self.lock:
            op, payload, system, content, schema, cfg, limit, digest = self._prepare(body)
            access_token = self._reserve(body["ticket"], digest, cfg)
            receipt = self._receipt(cfg, op, digest)
        started = time.monotonic()
        try:
            result = self._complete(cfg, access_token, system, content, schema, limit, receipt)
            try:
                value = validate_result(op, payload, result)
            except SolverReplyError as exc:
                raise HTTPException(502, f"Solver response rejected. {exc} Nothing was applied.") from None
            except (ValueError, TypeError, KeyError, IndexError, RecursionError):
                raise HTTPException(502, "The model response failed the evidence, ID or format checks. "
                                    "Nothing was applied. Review the request before trying again.") from None
            if op == "solver":
                local_fields = [k for k in value if value[k] != result[k]]
                if local_fields:
                    receipt["fallback"] = local_fields
                if payload["stage"] == "single":
                    receipt["responseHash"] = single_response_hash(value)
            receipt["status"] = "completed"
            return {"value": value, "receipt": receipt}
        except (ProviderError, HTTPException):
            raise
        except Exception:
            raise HTTPException(502, "The model call failed. Check usage before making another request.") from None
        finally:
            with self.lock:
                receipt["elapsedMs"] = round((time.monotonic() - started) * 1000)
                self.recent.appendleft(receipt)
                self.busy = False


def install_ai(app, read_payload, directory):
    from .review_panel import ACTIONS, review_action
    service = AIService(directory)
    app.state.ai = service

    @app.get("/api/ai/status")
    def ai_status():
        return service.status()

    @app.get(CALLBACK)
    def plan_callback(request: Request):
        # Never reflect codes or tokens to JavaScript. The browser follows a clean local URL.
        q = request.query_params
        uri = str(request.base_url).rstrip("/") + CALLBACK
        ok = len(q) == len(q.multi_items()) and service.finish_login(
            q, request.cookies.get("studio_login"), uri)
        if not ok:
            return RedirectResponse("/#ai/sign-in-invalid", status_code=303)
        response = RedirectResponse("/#ai", status_code=303)
        response.delete_cookie("studio_login", path=CALLBACK, httponly=True, samesite="lax")
        return response

    @app.post("/api/ai/{action}")
    async def ai_action(action: str, request: Request):
        methods = {"settings": service.configure, "preview": service.preview, "run": service.execute}
        if action in ACTIONS:
            methods[action] = lambda body: review_action(service, action, body)
        if action == "plan":
            uri = str(request.base_url).rstrip("/") + CALLBACK
            methods["plan"] = lambda body: service.plan_action(body, uri)
        _require(action in methods, "Unknown AI action.", 404)
        _require(request.headers.get("x-studio-client") == "local", "Open this action in Studio.", 403)
        # A panel import adds up to 8 MiB of external replies to the original 6 MiB request.
        limits = {"settings": 16384, "plan": 16384, "panel-import": 14 * 1024**2}
        raw = await read_payload(request, "application/json", limits.get(action, 6 * 1024**2))
        try:
            body = json.loads(raw)
            _require(isinstance(body, dict), "A JSON object is required.")
            json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        except (ValueError, TypeError, RecursionError):
            raise HTTPException(400, "Invalid request encoding.") from None
        try:
            return await run_in_threadpool(methods[action], body)
        except ProviderError as exc:
            raise HTTPException(exc.status, str(exc)) from None
        except OSError:
            raise HTTPException(503, "Check access to the local ChatGPT registration folder.") from None
        except ValueError as exc:
            # Prompt validators emit fixed diagnostics, never provider text.
            raise HTTPException(422, str(exc)[:320]) from None
        except (TypeError, KeyError, IndexError, RecursionError):
            raise HTTPException(422, "Check the input fields and try again.") from None
