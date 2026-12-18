"""Single-process ChatGPT plan authorization for the local Studio installation.

Only public registration IDs, randomized labels and a subject fingerprint are
retained across restarts. OAuth credentials live in the server process only.
All transitions run under AIService.lock. No background inference or billing fallback.
"""
from __future__ import annotations

import base64
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import secrets
import tempfile
import time
from urllib.parse import urlencode
from uuid import uuid4

from .ai_provider import ProviderError
from .plan_oidc import OpenAIAuth
from . import plan_transport

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
SCOPES = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
DYNAMIC = "dynamic_agent_client"
APP = "TrialDesignBench Studio"
CLIENT = re.compile(r"[a-zA-Z0-9._:-]{1,256}")
CALLBACK = "/auth/callback"
TTL = 900


def require(condition, message, status=400):
    if not condition:
        raise ProviderError(message, status)


def _subject(client_id, sub):
    return sha256((ISSUER + "\0" + client_id + "\0" + sub).encode()).hexdigest()


def _same(a, b):
    return isinstance(a, str) and isinstance(b, str) and secrets.compare_digest(a.encode(), b.encode())


class PlanSession:
    def __init__(self, directory: Path):
        self.path = directory / "chatgpt-registrations.json"
        self.auth = OpenAIAuth()
        self.catalog = plan_transport.list_models
        self.call = plan_transport.complete
        self.host_id = ""
        self.profiles = []
        self.pending = None
        self.current = None
        self.credentials = None
        self.models = []
        self.paused = False
        self.message = ""
        self.welcome = False
        self.broken = False
        if self.path.exists():
            try:
                saved = json.loads(self.path.read_text(encoding="utf-8"))
                if not re.fullmatch(r"urn:uuid:[a-f0-9-]{36}", saved["host"]):
                    raise ValueError
                profiles = saved["profiles"]
                if (not isinstance(profiles, list) or len({p["client"] for p in profiles}) != len(profiles)
                        or len({p["id"] for p in profiles}) != len(profiles)):
                    raise ValueError
                for item in profiles:
                    if (not isinstance(item["welcomed"], bool) or not CLIENT.fullmatch(item["client"]) or item["client"] == DYNAMIC
                            or not re.fullmatch(r"[a-f0-9]{32}", item["id"])
                            or not re.fullmatch(r"[a-f0-9]{64}|", item["subject"])):
                        raise ValueError
                self.host_id, self.profiles = saved["host"], profiles
            except (ValueError, OSError, TypeError, KeyError, RecursionError):
                self.broken = True
                self.message = "Studio could not read its local ChatGPT registrations. Check the data folder."

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Never serialize the session object, a callback, an email or any token.
        records = [{k: p[k] for k in ("id", "client", "subject", "welcomed")} for p in self.profiles]
        data = json.dumps({"host": self.host_id, "profiles": records})
        temp = tempfile.NamedTemporaryFile(mode="w", dir=self.path.parent, delete=False, encoding="utf-8")
        try:
            with temp:
                temp.write(data)
                temp.flush()
                os.fsync(temp.fileno())
            os.replace(temp.name, self.path)
        finally:
            Path(temp.name).unlink(missing_ok=True)

    @property
    def granted(self):
        return bool(self.credentials and {"resource.invoke", "chatgpt.tokens.use.direct"}
                    .issubset(self.credentials["scopes"]))

    @property
    def ready(self):
        return self.granted and bool(self.models) and not self.paused

    def public(self):
        return {
            "profiles": [{"id": p["id"], "label": "Connection " + str(i + 1)}
                         for i, p in enumerate(self.profiles)],
            "active": self.current["id"] if self.current else "",
            "email": self.credentials.get("email", "") if self.credentials else "",
            "granted": self.granted, "models": self.models, "paused": self.paused,
            "message": self.message, "welcome": self.welcome, "signedIn": bool(self.credentials),
        }

    def begin(self, profile, redirect_uri):
        require(not self.broken, "Check local registration storage before signing in.", 409)
        require(isinstance(profile, str), "Select a ChatGPT connection.")
        selected = next((r for r in self.profiles if r["id"] == profile), None)
        require(not profile or selected, "Unknown ChatGPT connection.")
        require(not self.current or self.current is selected,
                "Sign out of the current connection before adding another.", 409)
        require(re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/auth/callback", redirect_uri),
                "Open Studio using the local 127.0.0.1 address.")
        if not self.host_id:
            self.host_id = "urn:uuid:" + str(uuid4())
        self._save()
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip("=")
        params = {
            "client_id": selected["client"] if selected else DYNAMIC,
            "ext_agent_host_id": self.host_id, "response_type": "code", "redirect_uri": redirect_uri,
            "scope": SCOPES, "resource": RESOURCE, "state": secrets.token_urlsafe(32),
            "nonce": secrets.token_urlsafe(32), "code_challenge_method": "S256", "code_challenge": challenge,
        }
        if not selected:
            params["agent_name_hint"] = APP
        elif self.credentials and not self.granted:
            params["prompt"] = "consent"
        browser = secrets.token_urlsafe(32)
        self.pending = dict(state=params["state"], nonce=params["nonce"], verifier=verifier, browser=browser,
                            expires=time.monotonic() + TTL, uri=redirect_uri, selected=selected)
        return ISSUER + "/api/accounts/authorize?" + urlencode(params), browser

    def finish(self, query, browser, uri):
        p = self.pending
        require(p and p["expires"] > time.monotonic() and p["uri"] == uri
                and _same(browser, p["browser"]) and _same(query.get("state"), p["state"]),
                "Invalid or expired ChatGPT sign-in. Return to Studio and try again.")
        self.pending = None
        require(query.get("iss", ISSUER) == ISSUER, "The sign-in issuer did not match OpenAI.")
        if "error" in query:
            self.message = "ChatGPT authorization did not complete. No new connection was enabled."
            return False
        selected = p["selected"]
        code = query.get("code", "")
        client = query.get("client_id", selected["client"] if selected else "")
        require(CLIENT.fullmatch(client) and client != DYNAMIC and 0 < len(code) <= 8192,
                "The sign-in response was incomplete. Start again in Studio.")
        if selected:
            require(client == selected["client"], "The registration changed. Sign in again.")
        else:
            require(not any(x["client"] == client for x in self.profiles),
                    "This registration is already saved. Select its existing connection.")
            selected = dict(id=uuid4().hex, client=client, subject="", welcomed=False)
            self.profiles.append(selected)
            self._save()  # Retain an issued registration even if the one-time code subsequently expires.
        session = self.auth.exchange(client, code, p["verifier"], p["uri"], p["nonce"])
        identity = _subject(client, session["sub"])
        require(not selected["subject"] or _same(selected["subject"], identity),
                "This account does not match the selected registration.", 403)
        selected["subject"] = identity
        self._save()
        self.current, self.credentials = selected, session
        self.models, self.paused, self.message = [], False, ""
        self.welcome = bool(self.granted and not selected.get("welcomed"))
        if not self.granted:
            self.message = "Signed in without permission to use a ChatGPT plan. Enable plan usage to continue."
        return True

    def acknowledge(self):
        if self.current and self.welcome:
            self.current["welcomed"] = True
            self._save()
        self.welcome = False

    def token(self):
        require(self.granted, "Authorize ChatGPT plan usage before continuing.", 409)
        if self.credentials["expires_at"] <= time.time() + 60:
            if not self.credentials.get("refresh_token"):
                self.expired()
                raise ProviderError(self.message, 401)
            try:
                self.credentials = self.auth.refresh(self.current["client"], self.credentials)
            except ProviderError as exc:
                if exc.status == 401:
                    self.expired()
                raise
        if not self.granted:
            self.models = []
            self.message = "ChatGPT plan permission is unavailable. Sign in again."
            raise ProviderError(self.message, 403)
        return self.credentials["access_token"]

    def expired(self):
        self.credentials, self.models, self.welcome = None, [], False
        self.message = "This ChatGPT connection needs a new sign-in."

    def problem(self, exc):
        code = getattr(exc, "code", "")
        if code == "subscription_sharing_usage_limit_exceeded" or exc.status == 429:
            self.paused = True
            self.message = "Plan calls paused. Check usage and limits, then refresh models to resume."
        elif code == "subscription_sharing_invalid_user" or exc.status == 401:
            self.expired()
        else:
            self.message = str(exc)

    def reload(self):
        self.models = []
        try:
            self.models = self.catalog(self.token())
            self.paused = False
            self.message = "" if self.models else "No eligible ChatGPT models were listed for this connection."
        except ProviderError as exc:
            self.problem(exc)

    def logout(self):
        confirmed = True
        try:
            if self.credentials and self.credentials.get("refresh_token"):
                confirmed = self.auth.revoke(self.current["client"], self.credentials["refresh_token"])
        except Exception:
            confirmed = False
        finally:
            self.credentials = self.current = self.pending = None
            self.paused = self.welcome = False
            self.models = []
            self.message = "" if confirmed else (
                "Signed out locally. Remote revocation was not confirmed. Check access in ChatGPT settings.")
