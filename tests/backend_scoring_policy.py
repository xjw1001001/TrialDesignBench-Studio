"""New scores require a verified pin. Read-only archive paths never call resolve()."""
import json
import os
import unittest
from unittest.mock import patch

import trialdesignbench as tdb
from trialdesignbench.scoring import ScoringConfig

from backend import scoring_policy as policy


class ScoringPolicyTest(unittest.TestCase):
    def setUp(self):
        policy._installed.cache_clear()
        self.addCleanup(policy._installed.cache_clear)

    def test_default_is_v2_and_no_silent_fallback(self):
        with patch.dict(os.environ):
            os.environ.pop("STUDIO_SCORING_V2", None)
            self.assertEqual(policy.channel(), "2")
            if tdb.__version__ == policy.V1_VERSION:
                with self.assertRaises(ValueError):
                    policy.resolve()
            else:
                self.assertEqual(policy.resolve()[1]["packageVersion"], "1.8.0")

    def test_pin_and_config_are_checked_separately(self):
        config, info = policy.resolve()
        expected = (policy.V2_VERSION, policy.V2_REVISION) if policy.channel() == "2" else (
            policy.V1_VERSION, policy.V1_REVISION)
        self.assertEqual((info["packageVersion"], info["revision"]), expected)
        self.assertEqual(info["scoringVersion"], info["schemaVersion"])
        self.assertEqual(info["weights"], config.weights)
        self.assertIsNot(info["weights"], config.weights)
        for flag in ("", "yes", "true", "2"):
            with self.subTest(flag=flag), patch.dict(os.environ, STUDIO_SCORING_V2=flag):
                with self.assertRaisesRegex(ValueError, "STUDIO_SCORING_V2"):
                    policy.resolve()
        with patch.dict(os.environ, STUDIO_TDB_BASELINE="."):
            with patch.object(tdb, "__version__", "1.7.2"), self.assertRaises(ValueError):
                policy.resolve()

    def test_missing_or_misattributed_install_cannot_issue_scores(self):
        dist = policy.metadata.distribution("trialdesignbench")
        read = dist.read_text
        source = json.loads(read("direct_url.json"))
        for data in (None, "{", "[]", "{}", json.dumps(dict(source, url="file:///tmp/copy")),
                     json.dumps(dict(source, vcs_info=dict(vcs="git", commit_id="0" * 40)))):
            with self.subTest(data=data), patch.object(policy.metadata, "distribution", return_value=dist):
                with patch.object(dist, "read_text", side_effect=lambda name: (
                        data if name == "direct_url.json" else read(name))), self.assertRaises(ValueError):
                    policy.resolve()
        with patch.object(tdb, "__file__", __file__), self.assertRaises(ValueError):
            policy.resolve()
        policy.resolve()

    def test_invalid_or_incomplete_weights(self):
        base = dict(High=3, Medium=2, Low=1)
        for weights in (dict(High=3, Low=1), dict(base, Extra=1), dict(base, Medium=True),
                        dict(base, Low=-1), dict(base, High=0), dict(base, High=1e308),
                        dict(base, Medium=10**400), dict(base, Low=float("nan"))):
            with self.subTest(weights=weights), self.assertRaises(ValueError):
                policy.resolve(ScoringConfig(weights=weights))
