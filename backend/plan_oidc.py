"""OAuth primitives for a local, public Sign in with ChatGPT client.

The caller owns transaction state and serializes refreshes. No provider body,
credential or callback parameter is copied into a diagnostic.
"""
from __future__ import annotations

import re
import secrets
import time

import httpx
import jwt

from .ai_provider import OPENAI_BASE, ProviderError, _decode

ISSUER = "https://auth.openai.com"
_DISCOVERY = ISSUER + "/.well-known/openid-configuration"
_TOKEN = ISSUER + "/api/accounts/oauth/token"
_JWKS = ISSUER + "/.well-known/jwks.json"
_TERMINAL = {"invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
             "refresh_token_invalidated", "refresh_token_reused"}
_INVALID = "OpenAI returned an invalid sign-in response. Start a new sign-in."
_TEMPORARY = "Could not reach OpenAI sign-in. Check your connection and try again."
_LIMIT = 1024 * 1024


def _opaque(value, maximum=65536):
    return isinstance(value, str) and 0 < len(value) <= maximum and bool(re.fullmatch(r"[!-~]+", value))


def _check_client(client_id):
    if not _opaque(client_id, 512) or client_id == "dynamic_agent_client":
        raise ProviderError("An issued ChatGPT registration is required. Start sign-in again.", 400)


def _document(raw):
    try:
        return _decode(raw.decode("utf-8"))
    except (ValueError, RecursionError):
        raise ProviderError(_INVALID, 502) from None


def _tokens(data, previous=None):
    """Use granted scopes only. A verified identity alone never enables inference."""
    scopes = data.get("scope")
    if "scope" not in data:
        granted = list(previous["scopes"]) if previous is not None else []
    elif isinstance(scopes, str) and re.fullmatch(r"[ -~]*", scopes):
        granted = scopes.split()
    else:
        raise ProviderError(_INVALID, 502)
    access = data.get("access_token", "")
    refresh = data.get("refresh_token", "")
    lifetime = data.get("expires_in")
    if not access and previous is None and "chatgpt.tokens.use.direct" not in granted and not refresh:
        return dict(access_token="", refresh_token="", scopes=granted, expires_at=0)
    if (not _opaque(access) or not re.fullmatch(r"[a-zA-Z0-9._~+/-]+=*", access)
            or str(data.get("token_type", "")).lower() != "bearer"
            or type(lifetime) is not int or not 0 < lifetime <= 86400
            or (refresh != "" and not _opaque(refresh)) or (previous is not None and not refresh)):
        raise ProviderError(_INVALID, 502)
    return dict(access_token=access, refresh_token=refresh, expires_at=int(time.time()) + lifetime,
                scopes=granted)


class OpenAIAuth:
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self.transport = transport

    def _request(self, url, form=None):
        headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
        try:
            with httpx.Client(transport=self.transport, trust_env=False, follow_redirects=False,
                              timeout=8.0, headers=headers) as client:
                with client.stream("GET" if form is None else "POST", url, data=form) as response:
                    if response.status_code >= 500 or response.status_code in {408, 429}:
                        raise ProviderError(_TEMPORARY, 503)
                    if response.headers.get("content-encoding", "identity").lower() != "identity":
                        raise ProviderError(_INVALID, 502)
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        if len(body) + len(chunk) > _LIMIT:
                            raise ProviderError(_INVALID, 502)
                        body.extend(chunk)
                    return response.status_code, bytes(body)
        except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError, TypeError):
            raise ProviderError(_TEMPORARY, 503) from None

    def _get(self, url):
        status, raw = self._request(url)
        if status != 200:
            raise ProviderError(_INVALID, 502)
        return _document(raw)

    def _discover(self):
        config = self._get(_DISCOVERY)
        if (config.get("issuer") != ISSUER or config.get("token_endpoint", _TOKEN) != _TOKEN):
            raise ProviderError(_INVALID, 502)
        return config

    def _identity(self, token, client_id, nonce):
        # Pin discovery and JWKS. Never dereference key URLs in an unverified JWT.
        try:
            if not _opaque(token):
                raise ValueError
            header = jwt.get_unverified_header(token)
            kid = header.get("kid")
            if header.get("alg") != "RS256" or not _opaque(kid, 512) or header.get("crit"):
                raise ValueError
            if self._discover().get("jwks_uri") != _JWKS:
                raise ValueError
            keys = self._get(_JWKS)["keys"]
            if not isinstance(keys, list):
                raise ValueError
            key, = [k for k in keys if isinstance(k, dict) and k.get("kid") == kid]
            if (key.get("kty") != "RSA" or key.get("use", "sig") != "sig"
                    or key.get("alg", "RS256") != "RS256" or "d" in key):
                raise ValueError
            public = jwt.PyJWK.from_dict(key, algorithm="RS256").key
            if public.key_size < 2048:
                raise ValueError
            claims = jwt.decode(
                token, public, algorithms=["RS256"], audience=client_id, issuer=ISSUER,
                options={"require": ["iss", "aud", "sub", "exp", "iat", "nonce"]}, leeway=5,
            )
            if (not isinstance(claims["nonce"], str)
                    or not secrets.compare_digest(claims["nonce"].encode(), nonce.encode())
                    or claims.get("azp", client_id) != client_id
                    or (isinstance(claims["aud"], list) and len(claims["aud"]) > 1 and "azp" not in claims)):
                raise ValueError
            sub = claims["sub"]
            email = claims.get("email", "")
            if not _opaque(sub, 512):
                raise ValueError
            if not isinstance(email, str) or len(email) > 320 or not email.isprintable() or "@" not in email:
                email = ""
            return sub, email
        except ProviderError:
            raise
        except Exception:
            # Library errors may include untrusted claims or signing material.
            raise ProviderError("Could not verify your ChatGPT identity. Start a new sign-in.", 502) from None

    def _grant(self, **fields):
        status, raw = self._request(_TOKEN, dict(resource=OPENAI_BASE, **fields))
        data = _document(raw)
        if status == 200 and "error" not in data:
            return data
        error = data.get("error")
        if isinstance(error, dict):
            error = error.get("code")
        if isinstance(error, str) and error in _TERMINAL and status in (400, 401, 403):
            if fields["grant_type"] == "refresh_token":
                raise ProviderError("Your ChatGPT session has ended. Sign in again.", 401)
            raise ProviderError("The sign-in code is no longer valid. Start a new sign-in.", 400)
        if error == "invalid_client":
            raise ProviderError("OpenAI rejected this ChatGPT registration. Check your account selection.", 400)
        raise ProviderError(_INVALID, 502)

    def exchange(self, client_id, code, verifier, redirect_uri, nonce):
        _check_client(client_id)
        if (not _opaque(code) or not _opaque(nonce, 512) or not isinstance(verifier, str)
                or not re.fullmatch(r"[A-Za-z0-9._~-]{43,128}", verifier)
                or not isinstance(redirect_uri, str)
                or not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/[a-zA-Z0-9_/-]+", redirect_uri)):
            raise ProviderError("The local sign-in request is incomplete. Start a new sign-in.", 400)
        data = self._grant(grant_type="authorization_code", client_id=client_id, code=code,
                           code_verifier=verifier, redirect_uri=redirect_uri)
        session = _tokens(data)
        sub, email = self._identity(data.get("id_token"), client_id, nonce)
        return dict(sub=sub, email=email, **session)

    def refresh(self, client_id, previous: dict):
        _check_client(client_id)
        refresh = previous.get("refresh_token")
        if not _opaque(refresh):
            raise ProviderError("Your ChatGPT session cannot be renewed. Sign in again.", 401)
        data = self._grant(grant_type="refresh_token", client_id=client_id, refresh_token=refresh)
        # The original verified subject stays bound to this grant. Do not use
        # unvalidated identity fields in a refresh response to relabel it.
        return dict(sub=previous["sub"], email=previous.get("email", ""), **_tokens(data, previous))

    def revoke(self, client_id, refresh_token):
        """Try once more on temporary failures. Local sign-out must not depend on this."""
        if not refresh_token:
            return True
        for attempt in range(2):
            try:
                _check_client(client_id)
                endpoint = self._discover().get("revocation_endpoint")
                if (not _opaque(refresh_token) or not isinstance(endpoint, str)
                        or not re.fullmatch(re.escape(ISSUER) + r"/[A-Za-z0-9_/-]+", endpoint)):
                    return False
                status, _ = self._request(endpoint, dict(token=refresh_token, token_type_hint="refresh_token",
                                                         client_id=client_id))
                return status == 200
            except ProviderError as exc:
                if attempt or exc.status != 503:
                    return False
                time.sleep(0.3)
        return False
