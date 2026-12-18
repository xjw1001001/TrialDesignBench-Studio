"""Offline sign-in, registration and grant lifecycle using disposable local storage."""
import base64
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from time import time
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qsl, urlsplit
from uuid import UUID

from backend.ai_provider import ProviderError
from backend.plan_session import PlanSession, SCOPES, TTL

URI = "http://127.0.0.1:8765/auth/callback"
CLIENT = "oaiapp_test_1"
CODE = "temporary-code-local"
ACCESS = "test-only-grant-token"
REFRESH = "test-only-renewal-token"
SUB = "fictional-account"
EMAIL = "fixture@example.invalid"
CATALOG = [{"display_name": "A", "slug": "a"}]


def grant(**fields):
    session = dict(sub=SUB, email=EMAIL, scopes=SCOPES.split(), access_token=ACCESS,
                   refresh_token=REFRESH, expires_at=int(time()) + 600)
    return dict(session, **fields)


class SessionLifecycle(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        auth = patch("backend.plan_session.OpenAIAuth", autospec=True)
        catalog = patch("backend.plan_session.plan_transport.list_models", return_value=CATALOG)
        inference = patch("backend.plan_session.plan_transport.complete",
                          side_effect=AssertionError("Unexpected inference"))
        self.auth = auth.start().return_value
        self.catalog = catalog.start()
        self.inference = inference.start()
        for stub in (auth, catalog, inference):
            self.addCleanup(stub.stop)
        self.auth.exchange.return_value = grant()
        self.auth.revoke.return_value = True
        self.plan = PlanSession(self.directory)

    def tearDown(self):
        self.inference.assert_not_called()

    def begin(self, profile="", uri=URI):
        url, browser = self.plan.begin(profile, uri)
        parsed = urlsplit(url)
        self.assertEqual((parsed.scheme, parsed.netloc, parsed.path),
                         ("https", "auth.openai.com", "/api/accounts/authorize"))
        self.assertNotIn(browser, url)
        params = dict(parse_qsl(parsed.query))
        self.assertEqual(params["redirect_uri"], uri)
        self.assertEqual(params["resource"], "https://api.openai.com/v1")
        self.assertEqual(params["response_type"], "code")
        self.assertEqual(params["code_challenge_method"], "S256")
        self.assertEqual(set(params["scope"].split()), {
            "openid", "email", "profile", "offline_access", "resource.invoke", "chatgpt.tokens.use.direct"})
        return params, browser

    def connect(self, **fields):
        self.auth.exchange.return_value = grant(**fields)
        params, browser = self.begin()
        self.assertTrue(self.plan.finish({"code": CODE, "state": params["state"], "client_id": CLIENT},
                                         browser, URI))
        return self.plan.public()["active"]

    def test_unexpected_authorization_issuer_is_rejected(self):
        params, browser = self.begin()
        with self.assertRaises(ProviderError):
            self.plan.finish(dict(state=params["state"], client_id=CLIENT, code=CODE,
                                  iss="https://unexpected.invalid"), browser, URI)
        self.auth.exchange.assert_not_called()
        self.assertFalse(self.plan.ready)

    def test_pkce_nonce_freshness_browser_binding_and_replay(self):
        first, old_browser = self.begin()
        second, browser = self.begin()
        self.assertEqual(second["client_id"], "dynamic_agent_client")
        self.assertEqual(second["agent_name_hint"], "TrialDesignBench Studio")
        self.assertEqual(first["ext_agent_host_id"], second["ext_agent_host_id"])
        self.assertEqual(UUID(second["ext_agent_host_id"]).version, 4)
        self.assertNotEqual(old_browser, browser)
        for field in ("state", "nonce", "code_challenge"):
            self.assertNotEqual(first[field], second[field])
        callback = {"state": second["state"], "code": CODE, "client_id": CLIENT}
        for state, cookie, uri in [(first["state"], browser, URI), (second["state"], old_browser, URI),
                                   (second["state"], None, URI),
                                   (second["state"], browser, URI.replace("8765", "8766"))]:
            with self.assertRaises(ProviderError):
                self.plan.finish(dict(callback, state=state), cookie, uri)
            self.auth.exchange.assert_not_called()
        self.assertTrue(self.plan.finish(callback, browser, URI))
        self.auth.exchange.assert_called_once()
        client, code, verifier, uri, nonce = self.auth.exchange.call_args.args
        self.assertEqual((client, code, uri, nonce), (CLIENT, CODE, URI, second["nonce"]))
        challenge = base64.urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip("=")
        self.assertEqual(challenge, second["code_challenge"])
        self.assertTrue(self.plan.public()["signedIn"])
        self.assertTrue(self.plan.granted)
        self.plan.reload()
        self.assertTrue(self.plan.ready)
        self.catalog.assert_called_once_with(ACCESS)
        with self.assertRaises(ProviderError):
            self.plan.finish(callback, browser, URI)
        self.auth.exchange.assert_called_once()

    def test_reject_expired_attempt_untrusted_uri_unknown_profile(self):
        with self.assertRaises(ProviderError):
            self.plan.begin("nonexistent", URI)
        for uri in (URI.replace("127.0.0.1", "localhost"), URI.replace("127.0.0.1", "example.invalid"),
                    URI + "/different", URI + "?state=other"):
            with self.assertRaises(ProviderError):
                self.plan.begin("", uri)
        with patch("backend.plan_session.time.monotonic", return_value=12345.0):
            params, browser = self.begin()
        with patch("backend.plan_session.time.monotonic", return_value=12345.0 + TTL + 1):
            with self.assertRaises(ProviderError):
                self.plan.finish(dict(state=params["state"], client_id=CLIENT, code=CODE), browser, URI)
        self.auth.exchange.assert_not_called()
        self.assertEqual(self.plan.public()["profiles"], [])

    def test_denial_and_incomplete_registration_never_exchange(self):
        params, browser = self.begin()
        self.assertFalse(self.plan.finish(dict(state=params["state"], error="access_denied"), browser, URI))
        self.assertFalse(self.plan.granted)
        with self.assertRaises(ProviderError):
            self.plan.finish(dict(state=params["state"], code=CODE, client_id=CLIENT), browser, URI)
        for values in ({}, {"code": CODE}, {"client_id": CLIENT},
                       {"code": CODE, "client_id": "dynamic_agent_client"}):
            params, browser = self.begin()
            with self.assertRaises(ProviderError):
                self.plan.finish(dict(state=params["state"], **values), browser, URI)
        self.auth.exchange.assert_not_called()
        self.assertEqual(self.plan.public()["profiles"], [])

    def test_signed_out_storage_and_returning_registration(self):
        profile = self.connect()
        self.assertTrue(self.plan.public()["welcome"])
        self.plan.acknowledge()
        self.plan.logout()
        self.auth.revoke.assert_called_once_with(CLIENT, REFRESH)
        self.assertFalse(self.plan.public()["signedIn"])
        self.assertFalse(self.plan.ready)
        self.assertEqual(self.plan.public()["active"], "")
        self.assertEqual(self.plan.public()["models"], [])
        self.assertEqual(self.plan.public()["email"], "")
        record = self.plan.path.read_text(encoding="utf-8")
        persisted = json.loads(record)
        self.assertEqual(set(persisted), {"host", "profiles"})
        self.assertEqual(set(persisted["profiles"][0]), {"client", "subject", "id", "welcomed"})
        self.assertEqual(persisted["profiles"][0]["client"], CLIENT)
        for secret in (EMAIL, SUB, CODE, ACCESS, REFRESH):
            self.assertNotIn(secret, record)
            self.assertNotIn(secret, json.dumps(self.plan.public()))
        self.plan = PlanSession(self.directory)
        self.assertFalse(self.plan.granted)
        self.assertEqual(self.plan.public()["profiles"][0]["id"], profile)
        uri = URI.replace("8765", "8780")
        params, browser = self.begin(profile, uri)
        self.assertNotIn("agent_name_hint", params)
        self.assertNotIn("prompt", params)
        self.assertEqual(params["client_id"], CLIENT)
        self.assertEqual(params["ext_agent_host_id"], persisted["host"])
        self.assertTrue(self.plan.finish(dict(code=CODE, state=params["state"]), browser, uri))
        self.assertEqual(self.auth.exchange.call_args.args[0], CLIENT)
        self.assertEqual(self.auth.exchange.call_args.args[3], uri)
        self.assertFalse(self.plan.public()["welcome"])
        self.assertEqual(len(self.plan.public()["profiles"]), 1)

    def test_expired_authorization_code_keeps_issued_client_for_reuse(self):
        self.auth.exchange.side_effect = ProviderError("Expired code.", 400)
        with self.assertRaises(ProviderError):
            self.connect()
        self.plan = PlanSession(self.directory)
        self.assertFalse(self.plan.public()["signedIn"])
        profile = self.plan.public()["profiles"][0]["id"]
        params, _ = self.begin(profile)
        self.assertEqual(params["client_id"], CLIENT)

    def test_reauthorization_rejects_client_and_subject_substitution(self):
        profile = self.connect()
        self.plan.logout()
        params, browser = self.begin(profile)
        with self.assertRaises(ProviderError):
            self.plan.finish(dict(code=CODE, state=params["state"], client_id="oaiapp_other"), browser, URI)
        self.auth.exchange.assert_called_once()
        params, browser = self.begin(profile)
        self.auth.exchange.return_value = grant(sub="another-account")
        with self.assertRaises(ProviderError) as exc:
            self.plan.finish(dict(code=CODE, state=params["state"]), browser, URI)
        self.assertEqual(exc.exception.status, 403)
        self.assertFalse(self.plan.granted)
        self.assertFalse(self.plan.public()["signedIn"])

    def test_identity_only_does_not_allow_inference_until_explicit_consent(self):
        profile = self.connect(scopes=["openid", "profile", "email", "resource.invoke"])
        self.assertTrue(self.plan.public()["signedIn"])
        self.assertFalse(self.plan.granted)
        self.assertFalse(self.plan.public()["welcome"])
        with self.assertRaises(ProviderError):
            self.plan.token()
        self.plan.reload()
        self.catalog.assert_not_called()
        self.assertFalse(self.plan.ready)
        params, browser = self.begin(profile)
        self.assertEqual(params["prompt"], "consent")
        self.auth.exchange.return_value = grant()
        self.assertTrue(self.plan.finish(dict(state=params["state"], code=CODE), browser, URI))
        self.assertTrue(self.plan.granted)
        self.assertTrue(self.plan.public()["welcome"])
        self.plan.reload()
        self.assertTrue(self.plan.ready)

    def test_refresh_rotates_credentials_and_uses_current_token_only(self):
        self.connect(expires_at=int(time()) + 1)
        self.auth.refresh.return_value = grant(access_token="new-token", refresh_token="new-refresh")
        self.plan.reload()
        self.auth.refresh.assert_called_once()
        client, previous = self.auth.refresh.call_args.args
        self.assertEqual(client, CLIENT)
        self.assertEqual(previous["refresh_token"], REFRESH)
        self.catalog.assert_called_once_with("new-token")
        self.assertEqual(self.plan.token(), "new-token")
        self.auth.refresh.assert_called_once()
        self.plan.logout()
        self.auth.revoke.assert_called_once_with(CLIENT, "new-refresh")

    def test_refresh_error_retention_and_expiration(self):
        self.connect(expires_at=0)
        self.auth.refresh.side_effect = ProviderError("Temporary failure.", 503)
        self.plan.reload()
        self.assertTrue(self.plan.public()["signedIn"])
        self.assertFalse(self.plan.ready)
        self.auth.refresh.side_effect = ProviderError("Expired grant.", 401)
        self.plan.reload()
        self.assertFalse(self.plan.granted)
        self.assertFalse(self.plan.public()["signedIn"])
        self.assertEqual(len(self.plan.public()["profiles"]), 1)
        self.catalog.assert_not_called()

    def test_expired_token_without_refresh_and_reduced_permission(self):
        self.connect(expires_at=0, refresh_token="")
        with self.assertRaises(ProviderError) as err:
            self.plan.token()
        self.assertEqual(err.exception.status, 401)
        self.assertFalse(self.plan.public()["signedIn"])
        self.auth.refresh.assert_not_called()
        self.plan.logout()
        profile = self.plan.public()["profiles"][0]["id"]
        params, browser = self.begin(profile)
        self.auth.exchange.return_value = grant(expires_at=0)
        self.plan.finish(dict(code=CODE, state=params["state"]), browser, URI)
        self.auth.refresh.return_value = grant(scopes=["openid"])
        with self.assertRaises(ProviderError):
            self.plan.token()
        self.assertFalse(self.plan.granted)
        self.assertFalse(self.plan.ready)
        self.catalog.assert_not_called()

    def test_usage_pause_resume_and_local_sign_out_despite_revocation_failure(self):
        self.connect()
        self.plan.reload()
        self.plan.problem(ProviderError("Limit.", 429))
        self.assertFalse(self.plan.ready)
        self.assertTrue(self.plan.granted)
        self.assertTrue(self.plan.public()["paused"])
        self.plan.reload()
        self.assertTrue(self.plan.ready)
        self.auth.revoke.side_effect = RuntimeError("Private error " + REFRESH)
        self.plan.logout()
        self.assertFalse(self.plan.public()["signedIn"])
        self.assertFalse(self.plan.ready)
        self.assertIn("not confirmed", self.plan.public()["message"])
        self.assertNotIn(REFRESH, json.dumps(self.plan.public()))

    def test_corrupt_registration_file_is_not_overwritten(self):
        self.plan.path.write_text("not a registration", encoding="utf-8")
        broken = PlanSession(self.directory)
        with self.assertRaises(ProviderError):
            broken.begin("", URI)
        self.assertEqual(self.plan.path.read_text(encoding="utf-8"), "not a registration")
