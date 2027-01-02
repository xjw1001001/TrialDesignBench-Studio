"""Fictional source → approved revision → independent calibration edition."""

import unittest
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app import create_app
from backend.judge_calibration.approved import critic_keys, saved_probes
from backend.persistence import WorkspaceStore
from backend.scoring_policy import channel
from scripts.dev import synthetic_workspace


@unittest.skipUnless(channel() == "2", "Calibration requires TDB 1.8.0.")
class DevelopmentTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.store = WorkspaceStore(root / "studio.sqlite3", synthetic_workspace)
        self.initial = self.store.read()
        self.data = self.initial["data"]
        self.d = self.data["decisions"][0]
        self.q = self.d["questions"][0]
        self.trial = self.data["trials"][0]
        self.client = TestClient(create_app(storage=root), base_url="http://127.0.0.1:8786")
        self.addCleanup(self.client.close)
        self.ref = self.post("catalog")[0]
        del self.ref["label"]

    def post(self, action, payload=None, code=200, key=""):
        r = self.client.post(
            "/api/judge-calibration/" + action, json=payload or {}, headers={"X-Review-Key": key}
        )
        self.assertEqual(r.status_code, code, r.text[:180] if r.status_code != code else "")
        if action == "export" and code == 200:
            return r.content
        return r.json()

    def save(self):
        self.store.write(self.store.read()["version"], self.data)

    def assignment(self):
        source = self.post("develop", self.ref)
        item = source["pinned"]
        for c in item["criteria"]:
            c.update(basis="Explicit", evidence="[1] Visit eligibility")
        item.update(
            split="dev",
            revision="cal-1",
            baseline={"extracted_value": source["reference"]},
            variants=[
                {
                    "field": "extracted_value",
                    "replacement": "Yes.",
                    "description": "Omission",
                    "rationale": "PRIVATE_AUTHOR_NOTE",
                    "target": item["criteria"][1]["id"],
                    "provenance": "Local rule",
                }
            ],
        )
        return {
            "author": "test-author",
            "reviewers": ["test-blue", "test-gold"],
            "verified": True,
            "item": item,
        }

    def test_approval_and_exact_evidence_required(self):
        self.post("develop", dict(self.ref, revision=2), 422)
        self.post("develop", dict(self.ref, project="wrong"), 422)
        self.data["reviews"][0]["reviewer"] = self.d["author"].upper()
        self.save()
        self.post("develop", self.ref, 422)
        self.data["reviews"][0]["reviewer"] = "another"
        self.q["referenceAnswer"] = "Unreviewed replacement"
        self.save()
        self.post("develop", self.ref, 422)
        self.q["referenceAnswer"] = self.d["history"][0]["content"]["questions"][0][
            "referenceAnswer"
        ]
        self.trial["sections"][0]["text"] = "A changed passage."
        self.save()
        self.post("develop", self.ref, 422)
        self.d["status"] = "review"
        self.save()
        self.assertEqual(len(self.post("catalog")), 1)
        self.post("develop", self.ref, 422)

    def test_family_reserved_before_augmentation_even_without_freezing(self):
        assignment = self.assignment()
        self.post("reserve", self.ref, 422)
        self.post("reserve", dict(self.ref, split="dev"), 403, "private-review-link")
        for _ in range(2):
            source = self.post("reserve", dict(self.ref, split="holdout"))
            self.assertEqual(source["assignedSplit"], "holdout")
        self.assertEqual(self.post("develop", self.ref)["assignedSplit"], "holdout")
        self.post("reserve", dict(self.ref, split="dev"), 422)
        self.post("create", assignment, 422)
        assignment["item"].update(origin=None, family="copy")
        self.post("create", assignment, 422)
        self.assertEqual(self.initial, self.store.read())

    def test_recheck_at_freeze_and_private_origin(self):
        assignment = self.assignment()
        item = assignment["item"]
        self.assertEqual(item["baseline"]["extracted_value"], self.q["referenceAnswer"])
        self.assertIn(self.d["evidence"][0]["quote"], item["source"])
        self.assertEqual(item["origin"]["approval"], self.data["reviews"][0]["id"])
        self.assertEqual(item["origin"]["criterionIds"], [c["id"] for c in self.q["criteria"]])
        altered = deepcopy(assignment)
        altered["item"]["criteria"][1]["scoring"] = "Deduct"
        self.post("create", altered, 422)
        created = self.post("create", assignment)
        self.assertEqual(self.post("develop", self.ref)["assignedSplit"], "dev")
        a = created["keys"]["0"]
        self.post("catalog", code=403, key=a)
        self.post("develop", self.ref, 403, a)
        blind = self.post("open", key=a)
        for k in (
            "origin",
            "reference",
            "PRIVATE_AUTHOR_NOTE",
            "provenance",
            "test-author",
            "criticReports",
            "target",
        ):
            self.assertNotIn(k, str(blind))
        self.assertEqual(self.initial, self.store.read())
        item["split"] = "holdout"
        self.post("create", assignment, 422)
        item["split"] = "dev"
        self.trial["sections"][0]["text"] += " New context outside the quote."
        self.save()
        self.post("create", assignment, 422)
        self.assertEqual(blind, self.post("open", key=a))

    def test_linked_edition_exports_only_reviewed_material(self):
        spec = self.assignment()
        keys = self.post("create", spec)["keys"]
        for token in (keys["0"], keys["1"]):
            row = self.post("open", key=token)
            while "case" in row:
                short = row["answer"]["extracted_value"] == "Yes."
                marks = {
                    c["id"]: {
                        "verdict": "fail" if short and i == 1 else "pass",
                        "reason": "Simulated boundary check.",
                    }
                    for i, c in enumerate(row["criteria"])
                }
                row = self.post("lock", {"case": row["case"], "marks": marks}, key=token)
        signature = {"confirm": True, "fingerprint": row["fingerprint"]}
        for token in (keys["0"], keys["1"]):
            self.post("sign", signature, key=token)
        archive = self.post("export", key=keys["owner"])
        with ZipFile(BytesIO(archive)) as z, TemporaryDirectory() as folder:
            raw = b"".join(z.read(name) for name in z.namelist())
            self.assertIn(self.q["prompt"].encode(), raw)
            self.assertIn("Simulated boundary check.", str(row["rows"]))
            self.assertNotIn(b"Simulated boundary check.", raw)
            self.assertIn(b"Requirement not met. [1] Visit eligibility", raw)
            for private in ("PRIVATE_AUTHOR_NOTE", "Local rule", spec["item"]["origin"]["stamp"]):
                self.assertNotIn(private.encode(), raw)
            from trialdesignbench.calibration import load_set
            z.extractall(folder)
            self.assertEqual(len(load_set(Path(folder))), 2)

    def test_only_current_critic_text_and_target_survive(self):
        task, item = critic_keys(self.trial, self.d, self.q)
        report = {
            "id": "critic-run",
            "questionId": self.q["id"],
            "decisionId": self.d["id"],
            "trialId": self.trial["id"],
            "revision": 1,
            "taskKey": task,
            "itemKey": item,
            "probes": [
                {
                    "answer": "Yes.",
                    "kind": "omission",
                    "criterionIndex": 1,
                    "expected": "reject",
                    "reason": "hidden",
                    "votes": ["pass"],
                    "graded": {"private": True},
                }
            ],
        }
        self.data["projects"][0]["criticReports"] = [
            dict(report, itemKey="outdated", probes=[{"answer": "Old", "kind": "manual"}]),
            report,
        ]
        self.save()
        self.assertEqual(
            self.post("develop", self.ref)["probes"],
            [{"kind": "omission", "criterionIndex": 1, "answer": "Yes.", "origin": "critic-run"}],
        )

    def test_guided_locked_stress_excludes_retired_and_stale(self):
        self.d["guidedId"] = "flow"
        self.trial["workflowProtocol"] = {"hash": "fixture-hash"}
        state = {
            "locked": {"by": "demo"},
            "cases": [
                {"answer": "First", "kind": "manual"},
                {"answer": "Second", "kind": "manual"},
            ],
            "retired": {"0": {"reason": "mistake"}},
            "rounds": [
                {
                    "protocol": "fixture-hash",
                    "revision": 1,
                    "item": {k: self.q[k] for k in ("id", "kind", "prompt", "criteria", "element")},
                }
            ],
        }
        project = {"guided": [{"id": "flow", "questionId": self.q["id"], "stress": state}]}
        self.assertEqual(
            [p["answer"] for p in saved_probes(project, self.trial, self.d, self.q, ("", ""))],
            ["Second"],
        )
        state["rounds"][0]["protocol"] = "old"
        self.assertFalse(saved_probes(project, self.trial, self.d, self.q, ("", "")))

    def test_decision_children_are_grouped_even_with_different_prompts(self):
        other = dict(self.q, id="sibling", prompt="Is an observation on day 29 valid?")
        self.d["questions"].append(other)
        self.d["history"][0]["content"]["questions"].append(other)
        self.save()
        left = self.post("develop", self.ref)["pinned"]
        right = self.post("develop", dict(self.ref, question="sibling"))["pinned"]
        self.assertEqual(left["family"], right["family"])
        self.assertNotEqual(left["origin"]["stamp"], right["origin"]["stamp"])
