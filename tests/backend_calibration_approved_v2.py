"""Offline handoff from synthetic approved questions into 1.8.0 calibration."""

import json
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

from backend.judge_calibration.approved import check_origin, critic_keys, develop
from backend.judge_calibration.model import Family, digest
from backend.persistence import WorkspaceStore
from backend.scoring_policy import channel
from scripts.dev import synthetic_workspace


@unittest.skipUnless(channel() == "2", "Calibration requires scoring v2.")
class ApprovedV2(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.data = json.loads(json.dumps(synthetic_workspace()))
        self.t = self.data["trials"][0]
        self.d = self.data["decisions"][0]
        self.q = self.d["questions"][0]
        self.review = self.data["reviews"][0]
        self.project = self.data["projects"][0]
        self.ref = dict(project=self.project["id"], decision=self.d["id"],
                        question=self.q["id"], revision=self.d["revision"])
        self.q["criteria"].insert(0, dict(
            id="fault/visit", scoring="Deduct", importance="Low", dimension="",
            text="Invents an extra visit.",
        ))
        self.d["intake"] = dict(hash="fictional-source", promptId="P-001")
        self.review.update(questionId=self.q["id"], submissionHash="fictional-source")
        self.repin()

    def repin(self):
        content = self.d["history"][0]["content"]
        self.d["history"][0]["content"] = {k: deepcopy(self.d[k]) for k in content}

    def develop(self):
        return develop(self.data, self.ref, self.root)

    def test_pins_full_rubric_and_rechecks_approval_before_freeze_without_rescoring(self):
        store = WorkspaceStore(self.root / "synthetic.sqlite3", lambda: self.data)
        saved = store.read()
        source = self.develop()
        pinned = source["pinned"]
        self.assertEqual(pinned["origin"]["criterionIds"], ["fault/visit", "window-High", "window-Low"])
        self.assertEqual([c["scoring"] for c in pinned["criteria"]], ["Deduct", "Add", "Add"])
        target = pinned["criteria"][0]["id"]
        self.assertEqual(target, "c-" + digest("fault/visit")[:20])
        for c in pinned["criteria"]:
            c.update(basis="Explicit", evidence="[1] Visit eligibility")
        family = Family.model_validate(dict(
            pinned, split="dev", revision="cal-1",
            baseline={"extracted_value": source["reference"]},
            variants=[dict(field="extracted_value", replacement="Yes, with a second visit.",
                           target=target, description="Extra visit", rationale="Fictional case")],
        ))
        check_origin(store, self.root, family)
        self.assertEqual(saved, store.read())
        self.review["reviewer"] = "Different reviewer, same record ID"
        store.write(saved["version"], self.data)
        with self.assertRaisesRegex(ValueError, "no longer matches"):
            check_origin(store, self.root, family)

    def test_wrong_intake_review_target_or_ambiguous_criterion_is_rejected(self):
        for patch in (dict(submissionHash="old"), dict(criterionId="missing"),
                      dict(guidedId="another-review"), dict(questionId="another-question")):
            with self.subTest(patch=patch):
                self.data["reviews"][0] = dict(self.review, **patch)
                with self.assertRaisesRegex(ValueError, "approval"):
                    self.develop()
        self.data["reviews"][0] = self.review
        self.q["criteria"][1]["id"] = "c-" + digest("fault/visit")[:20]
        self.repin()
        with self.assertRaisesRegex(ValueError, "collide"):
            self.develop()

    def test_critic_matches_exact_keys_and_snapshot_and_supplies_only_the_answer(self):
        task, item = critic_keys(self.t, self.d, self.q)
        # Captured from src/critic.ts reviewKeys on this mixed synthetic question.
        self.assertEqual(task, "0bb7ce2b987e27af2aa91ed182f0843df65385c8d10fa26e71d7abcc6ac9385f")
        self.assertEqual(item, "4824b834fb084df47b50d16e5ed43523667d0f55700c0dac6fb10e44ba4669c4")
        probe = dict(kind="mistake", answer="There are two visits.", criterionIndex=0,
                     expected="reject", reason="PRIVATE", graded={"marks": ["fail"]})
        report = dict(id="critic", decisionId=self.d["id"], trialId=self.t["id"],
                      questionId=self.q["id"], revision=1, taskKey=task, itemKey=item,
                      probes=[probe], criteria=deepcopy(self.q["criteria"]))
        self.project["criticReports"] = [report]
        self.assertEqual(self.develop()["probes"], [
            dict(kind="mistake", answer=probe["answer"], criterionIndex=0, origin="critic"),
        ])
        report["evidence"] = [dict(sectionId="window", quote="Unrelated passage")]
        self.assertEqual(self.develop()["probes"], [])
        report["evidence"] = self.d["evidence"]
        report["criteria"][0]["scoring"] = "Add"
        self.assertEqual(self.develop()["probes"], [])
        # Even if both snapshots now agree, a report under the old keys is stale.
        self.q["criteria"][0]["scoring"] = "Add"
        self.repin()
        self.assertEqual(self.develop()["probes"], [])
        report["taskKey"], report["itemKey"] = critic_keys(self.t, self.d, self.q)
        self.t["sections"][1]["text"] += " New context outside the cited passage."
        self.assertEqual(self.develop()["probes"], [])

    def guided(self):
        page = deepcopy(self.t["sections"][0])
        protocol = digest([page["text"]])
        page["id"] = "protocol:" + protocol + ":p1"
        self.t["workflowProtocol"] = dict(hash=protocol, url="", name="Test protocol", sections=[page])
        self.d["evidence"][0]["sectionId"] = page["id"]
        self.d["guidedId"] = "review"
        self.d["revision"] = self.ref["revision"] = self.review["revision"] = 2
        self.d["history"][0]["revision"] = 2
        self.repin()
        current = {k: deepcopy(self.q[k]) for k in ("id", "kind", "prompt", "criteria", "element")}
        previous = deepcopy(current)
        previous["criteria"].reverse()
        cases = [
            dict(kind="mistake", answer="Extra visit.", criterionIndex=2, expected="reject",
                 reason="PRIVATE"),
            dict(kind="manual", answer="Retired answer."),
        ]
        stress = dict(locked={"by": "Author"}, retired={"1": {}}, cases=cases, rounds=[
            dict(revision=1, protocol=protocol, item=previous, results=[dict(score="PRIVATE")]),
            dict(revision=2, protocol=protocol, item=current, scoringVersion="2"),
        ])
        session = dict(id="review", decisionId=self.d["id"], trialId=self.t["id"],
                       questionId=self.q["id"], revision=2, evidenceHash=protocol, stress=stress)
        self.project["guided"] = [session]
        return session

    def test_guided_retest_remaps_stable_ids_and_drops_changed_or_retired_targets(self):
        session = self.guided()
        old = session["stress"]["rounds"][0]
        result = self.develop()
        self.assertEqual(result["pinned"]["sourceVersion"], "Test protocol · " + old["protocol"])
        self.assertEqual(result["probes"], [dict(kind="mistake", answer="Extra visit.",
                         criterionIndex=0, origin="review", source="Guided")])
        old["item"]["criteria"][2]["scoring"] = "Add"
        self.assertIsNone(self.develop()["probes"][0]["criterionIndex"])
        old["item"]["prompt"] = "A different public question"
        self.assertEqual(self.develop()["probes"], [])

    def test_unrelated_or_mutated_guided_protocol_cannot_supply_test_answers(self):
        session = self.guided()
        first, current = session["stress"]["rounds"]
        for obj, field, wrong in (
            (session, "decisionId", "another"), (session, "trialId", "another"),
            (session, "revision", 3), (session, "evidenceHash", "another"),
            (first, "protocol", "another"), (current, "scoringVersion", "unknown"),
            (current, "protocol", "another"), (current, "revision", 1),
        ):
            with self.subTest(field=field):
                value = obj[field]
                obj[field] = wrong
                self.assertEqual(self.develop()["probes"], [])
                obj[field] = value
        self.t["workflowProtocol"]["sections"][0]["text"] += " Later revision."
        with self.assertRaisesRegex(ValueError, "pinned version"):
            self.develop()
        self.d["evidence"][0]["sectionId"] = self.t["sections"][0]["id"]
        self.repin()
        self.assertEqual(self.develop()["probes"], [])

    def test_kept_review_can_offer_answers_only_for_its_exact_base(self):
        session = self.guided()
        del self.d["guidedId"]
        session.update(outcome="kept", baseRevision=2, baseStatus="approved",
                       base=deepcopy(self.d["history"][0]["content"]))
        self.assertEqual(self.develop()["probes"][0]["source"], "Guided")
        session["base"]["questions"][0]["criteria"][0]["scoring"] = "Add"
        self.assertEqual(self.develop()["probes"], [])
