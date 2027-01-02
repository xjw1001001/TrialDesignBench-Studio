"""Synthetic votes and aliases only. Never sign a human study with this fixture."""

import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.scoring_policy import channel

BASE = "http://127.0.0.1:8751"


class CalibrationPolicyTests(unittest.TestCase):
    def test_no_calibration_access_or_storage_on_rollback_or_unverified_engine(self):
        with tempfile.TemporaryDirectory() as folder:
            storage = Path(folder)
            with TestClient(create_app(storage=storage), base_url=BASE) as client:
                with patch("backend.judge_calibration.api.resolve_policy", side_effect=ValueError) as resolve:
                    for flag in ("0", "1"):
                        with patch.dict(os.environ, STUDIO_SCORING_V2=flag):
                            for action in (
                                "catalog", "examples", "develop", "reserve", "validate", "create", "revise",
                                "open", "save", "lock", "return", "resolve", "sign", "export", "report",
                            ):
                                response = client.post("/api/judge-calibration/" + action, json={})
                                self.assertEqual(response.status_code, 409, action)
                            if flag == "0":
                                resolve.assert_not_called()
                    self.assertTrue(resolve.called)
                self.assertFalse((storage / "judge-calibration.sqlite3").exists())
                self.assertFalse((storage / "studio.sqlite3").exists())


@unittest.skipUnless(channel() == "2", "Calibration requires TDB 1.8.0.")
class ReviewTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.restart()
        self.examples = self.post("examples")
        self.spec = {
            "author": "sim-author",
            "reviewers": ["sim-blue", "sim-gold"],
            "item": self.examples[0],
            "verified": True,
        }

    def restart(self):
        self.client = TestClient(create_app(storage=self.root), base_url=BASE)
        self.addCleanup(self.client.close)

    def post(self, action, key="", data=None, status=200):
        response = self.client.post(
            "/api/judge-calibration/" + action, json=data or {}, headers={"X-Review-Key": key}
        )
        self.assertEqual(
            response.status_code,
            status,
            response.text[:300] if response.status_code != status else "",
        )
        return response.content if action == "export" and status == 200 else response.json()

    def create(self):
        keys = self.post("create", data=self.spec)["keys"]
        return keys["owner"], keys["0"], keys["1"]

    def fill(self, token, change=None):
        r = self.post("open", token)
        while "case" in r:
            self.assertFalse({"rows", "assignment", "signatures", "split", "version"} & r.keys())
            answer = r["answer"]
            marks = {
                c["id"]: {"verdict": "pass", "reason": "Simulated control."} for c in r["criteria"]
            }
            if "code" in answer:
                if "mean(x / n)" in answer["code"] or "equal weights" in answer["method"]:
                    marks["method"]["verdict"] = "fail"
                if answer["calculated_value"] != "20.2%":
                    marks["value"]["verdict"] = "fail"
                if "imputed" in answer["inputs_used"]:
                    marks["penalty"]["verdict"] = "fail"
            else:
                text = answer["extracted_value"].lower()
                if "extra week" in text:
                    marks["penalty"]["verdict"] = "fail"
                if "deny" in text:
                    marks["credit"]["verdict"] = "fail"
                if "report" not in text and "record" not in text:
                    marks["report"]["verdict"] = "fail"
                if "31" not in text:
                    marks["boundary"]["verdict"] = "fail"
            if change:
                change(answer, marks)
            r = self.post("lock", token, {"case": r["case"], "marks": marks})
        return r

    def test_guards_and_family_partition(self):
        self.post("create", data=dict(self.spec, verified=False), status=422)
        self.post("create", data=dict(self.spec, verified=1), status=422)
        self.post("create", data=dict(self.spec, reviewers=["Sim-BLUE", "sim-blue"]), status=422)
        self.post("create", data=dict(self.spec, reviewers=["Sim-Author", "R1"]), status=422)
        self.create()
        item = self.spec["item"]
        item["split"] = "holdout"
        self.post("create", data=self.spec, status=422)
        item["family"] = "copy"
        item["prompt"] = item["prompt"].replace("320", "450")
        self.post("create", data=self.spec, status=422)
        item["split"] = "dev"
        item["variants"][0]["replacement"] = item["baseline"]["code"]
        self.post("create", data=self.spec, status=422)
        item["variants"][0]["replacement"] = "changed"
        item["criteria"][0]["evidence"] = " "
        self.post("create", data=self.spec, status=422)
        item["criteria"][0]["evidence"] = "evidence"
        del item["baseline"]["code"]
        self.post("create", data=self.spec, status=422)

    def test_blind_draft_replay_and_role_isolation(self):
        self.spec["item"]["variants"][0].update(
            expected={"method": "fail"}, rationale="PRIVATE_HYPOTHESIS"
        )
        admin, a, b = self.create()
        self.post("open", "made-up", status=403)
        self.post("sign", admin, status=403)
        self.post("resolve", a, status=403)
        self.post("export", b, status=403)
        self.post("export", admin, status=422)
        first = self.post("open", a)
        second = self.post("open", b)
        self.assertNotEqual(first["case"], second["case"])
        for forbidden in [
            "PRIVATE_HYPOTHESIS",
            "sim-gold",
            "expected",
            "variants",
            "baseline",
            "rationale",
            "description",
            "family",
            "split",
            "sim-author",
        ]:
            self.assertNotIn(forbidden, json.dumps(first))
        partial = {"case": first["case"], "marks": {"inputs": {"reason": "PRIVATE_DRAFT"}}}
        self.post("save", a, partial)
        self.restart()
        self.assertIn("PRIVATE_DRAFT", json.dumps(self.post("open", a)))
        for token in [admin, b]:
            self.assertNotIn("PRIVATE_DRAFT", json.dumps(self.post("open", token)))
        self.post("lock", a, partial, status=422)
        self.post("save", b, partial, status=422)
        self.fill(a)
        self.post("lock", a, partial, status=422)
        self.post("sign", a, {"confirm": True, "fingerprint": "x"}, status=422)
        self.assertNotIn("Simulated control.", json.dumps(self.post("open", b)))
        self.assertNotIn("rows", self.post("open", admin))

    def test_reconcile_sign_and_reopen(self):
        admin, a, b = self.create()
        self.fill(a)

        def dispute(answer, marks):
            if answer["calculated_value"] == "20.3%":
                marks["value"]["verdict"] = "pass"

        r = self.fill(b, dispute)
        self.assertTrue(r["blocked"])
        signature = {"confirm": True, "fingerprint": r["fingerprint"]}
        self.post("sign", b, signature, 422)
        choice = {
            "index": 4,
            "criterion": "value",
            "verdict": "fail",
            "reason": "85/420 rounds to 20.2%.",
        }
        r = self.post("resolve", admin, choice)
        self.assertEqual(r["rows"][4]["results"]["value"]["pair"][1]["verdict"], "pass")
        self.post("resolve", admin, choice, 422)
        self.post("sign", a, signature, 422)
        signature["fingerprint"] = r["fingerprint"]
        self.post("sign", a, signature)
        self.post("sign", a, signature, 422)
        self.post("export", admin, status=422)
        self.post("sign", b, signature)
        self.post("return", a, {"reason": "rewrite"}, 422)
        raw = self.post("export", admin)
        self.spec["item"]["revision"] = "2"
        fresh = self.post("revise", admin, self.spec)
        self.assertEqual(fresh["review"]["counts"], [0, 0])
        self.post("export", fresh["keys"]["owner"], status=422)
        self.restart()
        self.assertEqual(raw, self.post("export", admin))
        with ZipFile(io.BytesIO(raw)) as z:
            self.assertEqual(len(z.namelist()), 19)
            labels = json.loads(
                z.read(next(n for n in z.namelist() if n.endswith("a-05/labels.json")))
            )
            self.assertEqual(labels["labels"]["value"]["rationale"], choice["reason"])
            self.assertEqual(labels["reviewers"], self.spec["reviewers"])

    def test_clarification_requires_new_edition(self):
        admin, a, b = self.create()
        self.fill(a, lambda answer, marks: marks["inputs"].update(verdict="clarify"))
        r = self.fill(b)
        self.assertTrue(r["returned"])
        self.post("sign", a, {"confirm": True, "fingerprint": r["fingerprint"]}, 422)
        self.post("export", admin, status=422)
        self.post("revise", admin, self.spec, 422)
        self.spec["item"]["revision"] = "2"
        self.spec["item"]["criteria"][0]["text"] = "Requires centre-specific counts."
        updated = self.post("revise", admin, self.spec)
        self.assertEqual(updated["review"]["counts"], [0, 0])
        self.assertEqual(self.post("open", admin)["version"], updated["review"]["parent"])
        self.spec["item"]["source"] = "New protocol"
        self.post("revise", admin, self.spec, 422)

    def test_mirrored_penalty_blocks_signatures(self):
        _, a, b = self.create()

        def mirror(answer, marks):
            marks["penalty"] = marks["value"]

        self.fill(a, mirror)
        r = self.fill(b, mirror)
        self.assertIn("penalty", r["blocked"])
        self.post("sign", b, {"confirm": True, "fingerprint": r["fingerprint"]}, 422)

    def test_changed_evidence_or_ballot_blocks_second_signature(self):
        owner, a, b = self.create()
        self.fill(a)
        reviewed = self.fill(b)
        signature = {"confirm": True, "fingerprint": reviewed["fingerprint"]}
        self.post("sign", a, signature)
        with closing(sqlite3.connect(self.root / "judge-calibration.sqlite3")) as db:
            original = db.execute("SELECT snapshot FROM rounds").fetchone()[0]
            for part in ("evidence", "ballot", "alias"):
                record = json.loads(original)
                if part == "evidence":
                    record["data"]["item"]["criteria"][0]["evidence"] = "Changed after signing."
                elif part == "ballot":
                    record["panels"][0]["locked"][0]["marks"]["inputs"]["reason"] = "Changed."
                else:
                    record["panels"][0]["signed"]["name"] = "another-person"
                with db:
                    db.execute("UPDATE rounds SET snapshot=?", (json.dumps(record),))
                self.post("open", owner, status=422)
                self.post("sign", b, signature, 422)
                self.post("export", owner, status=422)
            with db:
                db.execute("UPDATE rounds SET snapshot=?", (original,))
        self.post("sign", b, signature)
        self.post("export", owner)

    def test_ambiguous_json_rejected_before_review(self):
        response = self.client.post(
            "/api/judge-calibration/report",
            content=b'{"labels":{"item":"pass","item":"fail"}}',
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"], "Duplicate JSON field.")

    def test_calibration_cannot_rescore_or_mutate_existing_archives(self):
        if __package__:
            from . import backend_papers as papers
            from .backend_ai_snapshots import compiled_sample
        else:
            import backend_papers as papers
            from backend_ai_snapshots import compiled_sample
        from scripts import dev

        api = papers.PaperAPI()
        self.addCleanup(api.doCleanups)
        api.setUp()
        self.client = api.client
        card, = compiled_sample(self.client)["calibrations"]
        card.update(mode="manual", id="saved-card", projectId=dev.PROJECT, trialId=dev.TRIAL)
        del card["gradeId"]
        api.initial["data"]["calibrations"] = [card]
        saved = self.client.put("/api/state", json=api.initial)
        self.assertEqual(saved.status_code, 200)
        edition = api.create()
        api.trial(edition, "answer", papers.IDS, 2)
        marks = api.trial(edition, "judge", papers.IDS, 2)["reviews"][papers.IDS[0]]
        api.post(f"/{edition}/decision", dict(
            itemId=papers.IDS[0], owner=papers.REVIEWER, criterion="C002",
            note=papers.NOTE, gradeId=marks["grade"]["receipt"]["id"],
        ))
        api.post(f"/{edition}/freeze", papers.SEAL)
        frozen = api.view(edition)
        self.assertTrue(frozen["frozen"])
        self.assertEqual(frozen["scoreHistory"]["original"]["mean"], .875)
        api.sent.clear()

        def previous_files():
            return {
                p: p.read_bytes() for p in (api.root / "state").rglob("*")
                if p.is_file() and p.name != "judge-calibration.sqlite3"
            }

        before = previous_files()
        self.assertTrue(before)
        with patch("trialdesignbench.scoring.score_question", side_effect=AssertionError("rescore")):
            owner, a, b = self.create()
            self.fill(a)
            report = self.fill(b)
            for key in (a, b):
                self.post("sign", key, {"confirm": True, "fingerprint": report["fingerprint"]})
            release = self.post("export", owner)
            with patch.dict(os.environ, STUDIO_SCORING_V2="0"):
                self.post("open", owner, status=409)
                self.assertEqual(api.view(edition), frozen)
                self.assertEqual(api.get("/api/state"), saved.json())
            self.assertEqual(self.post("export", owner), release)
            self.assertEqual(api.view(edition), frozen)
            self.assertEqual(api.get("/api/state"), saved.json())
        self.assertFalse(api.sent)
        self.assertEqual(previous_files(), before)

    def test_upstream_fake_cli(self):
        from trialdesignbench.calibration import load_set

        before = self.client.get("/api/state").json()
        target = self.root / "set"
        for example in self.examples:
            self.spec["item"] = example
            admin, a, b = self.create()
            self.fill(a)
            r = self.fill(b)
            for token in (a, b):
                self.post("sign", token, {"confirm": True, "fingerprint": r["fingerprint"]})
            with ZipFile(io.BytesIO(self.post("export", admin))) as z:
                z.extractall(target)
                if example["split"] == "dev":
                    z.extractall(self.root / "single")
                    dev_admin = admin
        answers = load_set(target)
        self.assertEqual(len(answers), 12)
        self.assertTrue(all(answer.reviewed for answer in answers))
        self.assertEqual(sum(a.output_r is not None for a in answers), 6)

        def run_fake(directory, out, split=None):
            args = [
                sys.executable,
                "-c",
                "from trialdesignbench.cli.main import main; main()",
                "calibrate",
                str(directory),
                "--judge",
                "fake",
                "--fake-verdict",
                "pass",
                "--repeats",
                "3",
                "--out",
                str(out),
            ]
            if split:
                args += ["--split", split]
            env = {
                k: v
                for k, v in os.environ.items()
                if not k.startswith(("TDB_", "ANTHROPIC_", "OPENAI_"))
            }
            result = subprocess.run(args, capture_output=True, env=env, timeout=60, check=False)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads((out / "calibration.json").read_bytes())
            self.assertTrue((out / "calibration.md").is_file())
            return report

        for split in ("dev", "holdout", None):
            report = run_fake(target, self.root / (split or "all"), split)
            self.assertEqual(report["calibration_set"]["reviewed_answers"], 12)
            self.assertEqual(report["calibration_set"]["labels"], 48)
            self.assertEqual(report["scoring_version"], "2")
            (judge,) = report["judges"]
            self.assertEqual(judge["judge"]["name"], "fake")
            m = judge["overall"]
            self.assertEqual(m["verdicts"], 72 if split else 144)
            self.assertEqual(m["false_accept"], 12 if split else 24)
            self.assertEqual(m["agree"], 60 if split else 120)
            self.assertEqual(m["false_reject"] + m["unstable"] + m["error"] + m["unclear"], 0)
            self.assertEqual(judge["by_scoring"]["Deduct"]["false_accept"], 3 if split else 6)
        self.post("report", dev_admin, report, 422)
        single = run_fake(self.root / "single", self.root / "preview")
        self.assertEqual(
            self.post("report", dev_admin, single)["judges"][0]["overall"]["agree"], 60
        )
        self.post("report", admin, single, 422)
        self.post("report", a, single, 403)
        single["judges"][0]["overall"]["agree"] = 999
        self.post("report", dev_admin, single, 422)
        self.assertEqual(before, self.client.get("/api/state").json())
