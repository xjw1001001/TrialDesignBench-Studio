"""Sign-in and renewal use a temporary signing key and in-process HTTP only."""
from time import time
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs

from cryptography.hazmat.primitives.asymmetric import rsa
import httpx
import jwt

from backend.plan_oidc import OpenAIAuth
from backend.ai_provider import ProviderError

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
TOKEN = ISSUER + "/api/accounts/oauth/token"
DISCOVERY = ISSUER + "/.well-known/openid-configuration"
KEYS = ISSUER + "/.well-known/jwks.json"
REVOKE = ISSUER + "/oauth/revoke"
CLIENT = "oaiapp_synthetic"
NONCE = "random-nonce"
VERIFIER = "F" * 64
REDIRECT = "http://127.0.0.1:8765/auth/callback"
CODE = "private-once"
SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
SECRET = "private-credential"
REFRESH = "private-refresh"


class OIDCTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    def setUp(self):
        self.calls = []
        self.discovery = dict(issuer=ISSUER, jwks_uri=KEYS, token_endpoint=TOKEN, revocation_endpoint=REVOKE)
        self.jwk = dict(jwt.algorithms.RSAAlgorithm.to_jwk(self.key.public_key(), as_dict=True),
                        kid="demo-key", use="sig", alg="RS256")
        self.keys = [self.jwk]
        self.token_reply = dict(access_token=SECRET, refresh_token=REFRESH, token_type="Bearer",
                                expires_in=3600, scope=SCOPE, id_token=self.sign())
        self.token_status = 200
        self.revoke_status = [200]
        self.auth = OpenAIAuth(httpx.MockTransport(self.handler))

    def sign(self, **kwargs):
        now = int(time())
        data = dict(iss=ISSUER, sub="subject-1", email="user@example.org", nonce=NONCE, aud=CLIENT,
                    iat=now, exp=now + 600)
        data.update(kwargs)
        return jwt.encode(data, self.key, algorithm="RS256", headers={"kid": "demo-key"})

    def handler(self, request):
        url = str(request.url)
        self.assertNotIn("Authorization", request.headers)
        body = {k: v[0] for k, v in parse_qs(request.content.decode()).items()}
        self.calls.append((url, body))
        if url == TOKEN:
            self.assertEqual(request.headers["content-type"], "application/x-www-form-urlencoded")
            return httpx.Response(self.token_status, json=self.token_reply)
        if url == REVOKE:
            return httpx.Response(self.revoke_status.pop(0))
        self.assertEqual(request.method, "GET")
        if url == DISCOVERY:
            return httpx.Response(200, json=self.discovery)
        if url == KEYS:
            return httpx.Response(200, json={"keys": self.keys})
        self.fail("Unexpected endpoint")

    def exchange(self):
        return self.auth.exchange(CLIENT, CODE, VERIFIER, REDIRECT, NONCE)

    def reject(self, fn, status=502):
        with self.assertRaises(ProviderError) as e:
            fn()
        self.assertEqual(e.exception.status, status)
        for private in (SECRET, REFRESH, CODE, "user@example.org", VERIFIER):
            self.assertNotIn(private, str(e.exception))

    def test_code_exchange_and_verified_identity(self):
        before = int(time())
        account = self.exchange()
        self.assertEqual(self.calls[0], (TOKEN, dict(grant_type="authorization_code", client_id=CLIENT,
                         resource=RESOURCE, redirect_uri=REDIRECT, code=CODE, code_verifier=VERIFIER)))
        self.assertEqual(self.calls[1:], [(DISCOVERY, {}), (KEYS, {})])
        self.assertGreaterEqual(account.pop("expires_at"), before + 3600)
        self.assertEqual(account, dict(sub="subject-1", email="user@example.org", access_token=SECRET,
                                      refresh_token=REFRESH, scopes=SCOPE.split()))

    def test_identity_is_retained_without_plan_grant(self):
        self.token_reply = {"id_token": self.sign(email=None), "scope": "openid"}
        account = self.exchange()
        self.assertEqual(account["scopes"], ["openid"])
        self.assertEqual(account["sub"], "subject-1")
        self.assertEqual(account["email"], "")
        self.assertEqual(account["access_token"], "")

    def test_untrusted_registration_rejected_before_network(self):
        for client, verifier, redirect in (("dynamic_agent_client", VERIFIER, REDIRECT),
                                           (CLIENT, "short", REDIRECT),
                                           (CLIENT, VERIFIER, "http://127.0.0.1.evil/auth/callback")):
            self.reject(lambda: self.auth.exchange(client, CODE, verifier, redirect, NONCE), 400)
        self.assertFalse(self.calls)

    def test_claims_and_signing_key_must_match(self):
        for changes in ({"iss": ISSUER + "/"}, {"aud": "wrong"}, {"sub": ""},
                        {"nonce": "other"}, {"exp": 100}, {"iat": int(time()) + 900},
                        {"azp": "another"}, {"aud": [CLIENT, "unknown"]}):
            with self.subTest(claims=changes):
                self.token_reply["id_token"] = self.sign(**changes)
                self.reject(self.exchange)
        self.token_reply["id_token"] = self.sign()
        self.keys = [self.jwk, self.jwk]
        self.reject(self.exchange)
        self.keys = [dict(self.jwk, use="enc")]
        self.reject(self.exchange)
        self.keys = [dict(self.jwk, kid="mismatch")]
        self.reject(self.exchange)
        self.keys = [self.jwk]
        header, payload, sig = self.sign().split(".")
        self.token_reply["id_token"] = ".".join((header, payload, ("B" if sig[0] == "A" else "A") + sig[1:]))
        self.reject(self.exchange)
        self.token_reply["id_token"] = jwt.encode({"sub": "someone"}, "x" * 40, algorithm="HS256")
        self.reject(self.exchange)

    def test_rejects_unsafe_discovery_endpoints(self):
        self.discovery["jwks_uri"] = "https://example.org/jwks.json"
        self.reject(self.exchange)
        self.discovery["revocation_endpoint"] = "https://auth.openai.com@other.example/revoke"
        self.assertFalse(self.auth.revoke(CLIENT, REFRESH))
        self.assertTrue(all(url in (DISCOVERY, TOKEN) for url, _ in self.calls))

    def test_invalid_credentials_and_token_types(self):
        for k, value in (("access_token", "invalid\r\nheader"), ("refresh_token", "bad token"),
                         ("token_type", "unknown"), ("scope", ["bogus"]), ("expires_in", False),
                         ("expires_in", 0)):
            with self.subTest(key=k), patch.dict(self.token_reply, {k: value}):
                self.reject(self.exchange)

    def test_refresh_rotation_uses_existing_grant_without_resending_scopes(self):
        old = self.exchange()
        self.token_reply = dict(token_type="bearer", refresh_token="next-refresh", access_token="next-access",
                                expires_in=3000)
        updated = self.auth.refresh(CLIENT, old)
        self.assertEqual(self.calls[-1], (TOKEN, dict(resource=RESOURCE, grant_type="refresh_token",
                                                     refresh_token=REFRESH, client_id=CLIENT)))
        self.assertEqual(updated["sub"], old["sub"])
        self.assertEqual(updated["scopes"], old["scopes"])
        self.assertEqual(updated["refresh_token"], "next-refresh")
        self.assertEqual(updated["access_token"], "next-access")
        self.assertEqual(old["refresh_token"], REFRESH)
        self.token_reply["scope"] = "openid"
        self.assertEqual(self.auth.refresh(CLIENT, updated)["scopes"], ["openid"])

    def test_only_terminal_refresh_errors_signal_401(self):
        old = self.exchange()
        self.token_status = 400
        self.token_reply = dict(error="invalid_grant", error_description=SECRET)
        self.reject(self.exchange, 400)
        for code in ("invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                     "refresh_token_invalidated", "refresh_token_reused"):
            self.token_reply["error"] = code
            self.reject(lambda: self.auth.refresh(CLIENT, old), 401)
        self.token_reply["error"] = "invalid_client"
        self.reject(lambda: self.auth.refresh(CLIENT, old), 400)
        self.token_status = 503
        self.reject(lambda: self.auth.refresh(CLIENT, old), 503)
        self.assertEqual(old["refresh_token"], REFRESH)

    def test_bounds_and_redirects_and_connection_failure(self):
        def refused(_):
            raise httpx.ConnectError(SECRET)
        for response, status in ((httpx.Response(302, headers={"Location": "https://example.org/"}), 502),
                                 (httpx.Response(200, content=b"0" * (1024**2 + 1)), 502),
                                 (httpx.Response(200, content=b'{"scope":"a","scope":"b"}'), 502)):
            self.auth = OpenAIAuth(httpx.MockTransport(lambda req: response))
            self.reject(self.exchange, status)
        self.auth = OpenAIAuth(httpx.MockTransport(refused))
        self.reject(self.exchange, 503)

    @patch("backend.plan_oidc.time.sleep")
    def test_sign_out_retries_once_and_never_requires_a_response_body(self, sleep):
        self.revoke_status = [503, 200]
        self.assertTrue(self.auth.revoke(CLIENT, REFRESH))
        self.assertEqual(self.calls[-1], (REVOKE, dict(token_type_hint="refresh_token",
                                                      token=REFRESH, client_id=CLIENT)))
        sleep.assert_called_once()
        self.revoke_status = [500, 502]
        self.assertFalse(self.auth.revoke(CLIENT, REFRESH))
        self.assertEqual(sleep.call_count, 2)
        self.revoke_status = [400]
        self.assertFalse(self.auth.revoke(CLIENT, REFRESH))
        self.assertEqual(sleep.call_count, 2)
        self.assertTrue(self.auth.revoke(CLIENT, ""))
