"""Offline opt-in Paper lifecycle, using only mocked answers and judgments."""
from copy import deepcopy
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from backend.ai_prompts import prepare, validate_result
from backend.paper.author import validate_items
from backend.paper.packets import judge_packet, mark_key, reduced_marks
from backend.scoring_policy import channel

if __package__:
    from . import backend_paper_author as author, backend_papers as fixture
else:
    import backend_paper_author as author
    import backend_papers as fixture


def mixed_item():
    item = deepcopy(author.ITEM)
    item["criteria"][0]["scoring"] = "Add"
    item["criteria"].insert(0, dict(id="penalty", scoring="Deduct", text="Invents a second review.",
                                    dimension="", importance="High", checks=[]))
    return item


def matrix_probe(root):
    """Exercise a fresh v2 archive each time, including on a second matrix worker."""
    from trialdesignbench import scoring

    api = fixture.PaperAPI()
    root.mkdir(parents=True, exist_ok=True)
    try:
        api.root = Path(api.enterContext(TemporaryDirectory(dir=root)))
        api.digest, api.pages = fixture.seed(api.root)
        seed = api.root / "data" / "seed.json"
        data = json.loads(seed.read_text("utf-8"))
        criteria = data["decisions"][0]["questions"][0]["criteria"]
        # The fixture judge returns fail for the upper-bound check.
        penalty = criteria.pop()
        penalty.update(scoring="Deduct", text="Claims the upper bound is inclusive for every study.")
        criteria.insert(0, penalty)
        data["decisions"][0]["history"][-1]["content"]["questions"][0]["criteria"] = deepcopy(criteria)
        seed.write_text(json.dumps(data), encoding="utf-8")
        api.sent, api.author_reply = [], None
        api.client = api.open_client()
        api.get("/api/state")
        k = fixture.IDS[0]
        v = api.create(selected=fixture.CHOICES[:1])
        paper = api.view(v)["edition"]
        api.assertEqual(paper["scoreAdapter"], "paper.mixed.v2")
        api.assertEqual(paper["origins"][k]["criterionIds"], ["window-Low", "window-High"])
        api.trial(v, "answer", [k])
        public = api.sent[-1]["input"]
        for secret in ("scoring", "Deduct", "criteria", "window-Low", "referenceAnswer", penalty["text"]):
            api.assertNotIn(secret, public)
        row = api.trial(v, "judge", [k])["reviews"][k]
        wire = json.loads(api.sent[-1]["input"])["questions"][0]["criteria"]
        api.assertEqual([c["scoring"] for c in wire], ["Deduct", "Add"])
        api.assertIn("Deduct", api.sent[-1]["instructions"])
        api.assertEqual((row["earned"], row["possible"], row["penalty"], row["score"]), (3, 3, 1, 2/3))
        api.assertEqual(row["marks"]["C001"]["verdict"], "fail")
        plan = dict(itemId=k, owner=fixture.REVIEWER, keys=["C002"], models=["strong-a", "strong-b"])
        api.post(f"/{v}/screen", plan)
        screen_id = api.view(v)["screens"][k]["id"]
        api.author_reply = dict(answers=[dict(id="P-001", answer="An example for day 30.", code="")])
        api.trial(v, "screen_answer", [k], 2, screenId=screen_id)
        screen = api.trial(v, "screen_judge", [k], 2, screenId=screen_id)["screens"][k]
        api.assertEqual(screen["status"], "check_partial")
        api.assertEqual([e["score"] for e in screen["entries"]], [2/3, 2/3])
        api.assertTrue(all(e["conclusion"]["status"] == "pass" for e in screen["entries"]))
        api.post(f"/{v}/freeze", fixture.SEAL, 422)
        api.post(f"/{v}/decision", dict(itemId=k, owner=fixture.REVIEWER,
                 gradeId=row["grade"]["receipt"]["id"], criterion="C001", note=fixture.NOTE))
        api.post(f"/{v}/freeze", fixture.SEAL)
        api.sent.clear()
        history = api.view(v)["scoreHistory"]
        original = history["original"]
        api.assertEqual(original["policy"]["adapter"], "paper.mixed.v2")
        api.assertEqual(original["mean"], 2/3)
        api.assertAlmostEqual(original["rubricPenalty"], 1/3)
        api.assertEqual(original["items"][0]["penalty"], 1)
        request = dict(fixture.SEAL, sourceHash=history["sourceHash"])
        with patch.dict(scoring.DEFAULT_WEIGHTS, {"High": 1}):
            separate = api.post(f"/{v}/recompute", request)
            api.assertEqual(api.post(f"/{v}/recompute", request), separate)
            api.assertEqual(separate["mean"], 0)
        frozen = api.view(v)
        api.assertEqual(frozen["scoreHistory"]["original"], original)
        api.assertEqual(frozen["scoreHistory"]["recomputations"], [separate])
        api.assertEqual(frozen["screens"][k], screen)
        db = api.client.app.state.papers.db.path
        before = db.read_bytes()
        api.client = api.open_client()
        with (patch("backend.scoring_contract.score_rows", side_effect=AssertionError),
              patch("backend.paper.provenance.policy", side_effect=AssertionError)):
            api.assertEqual(api.view(v), frozen)
            with patch.dict(os.environ, STUDIO_SCORING_V2="0"):
                api.assertEqual(api.view(v), frozen)
                api.post(f"/{v}/recompute", request, 409)
        api.assertEqual(db.read_bytes(), before)
        api.assertFalse(api.sent)

        items = deepcopy(paper["items"])
        items[0]["criteria"][0]["scoring"] = "Add"
        revised = api.revise(v, items)
        api.assertEqual(api.view(revised)["reviews"][k], {"answer": row["answer"]})
        fresh = api.trial(revised, "judge", [k])["reviews"][k]
        api.assertNotEqual(fresh["grade"]["receipt"]["requestHash"], row["grade"]["receipt"]["requestHash"])
        api.assertEqual(fresh["score"], .75)
        items[0]["criteria"][0].update(importance="High", scoring="Deduct")
        harder = api.revise(revised, items)
        api.post(f"/{harder}/screen", dict(plan, keys=["C001"]), 422)
        api.assertEqual(api.view(v), frozen)
        return dict(penalty=row["penalty"], net=row["score"], original=original["mean"],
                    separate=separate["mean"], reopened=True, rollbackGuard=True,
                    screen=screen["status"], rejudgeOnFlip=True)
    finally:
        api.doCleanups()


class MixedPaper(unittest.TestCase):
    def test_implicit_and_explicit_judge_contracts(self):
        answer = dict(answer="One day.", code="")
        old = judge_packet(author.ITEM, answer)
        system, content, _ = prepare("judge", old)
        self.assertNotIn("Deduct", system)
        self.assertEqual(json.loads(content), old)
        item = mixed_item()
        if channel() != "2":
            with self.assertRaises(HTTPException):
                judge_packet(item, answer)
            return
        packet = judge_packet(item, answer)
        criteria = packet["questions"][0]["criteria"]
        self.assertIn("Deduct", prepare("judge", packet)[0])
        response = dict(verdicts=[dict(id=c["id"], verdict="unclear", rationale="Needs review.") for c in criteria])
        marked = validate_result("judge", packet, response)
        self.assertEqual(reduced_marks(item, marked)["penalty"]["verdict"], "unclear")
        with self.assertRaises(HTTPException):
            reduced_marks(item, dict(verdicts=response["verdicts"][:1]))
        with self.assertRaises(HTTPException):
            reduced_marks(item, dict(verdicts=response["verdicts"] * 2))
        invalid = deepcopy(response)
        invalid["verdicts"][0]["verdict"] = "error"
        with self.assertRaises(ValueError):
            validate_result("judge", packet, invalid)
        criteria[0].pop("scoring")
        with self.assertRaises(ValueError):
            prepare("judge", packet)

    def test_explicit_rubric_cannot_lose_its_adds_or_duplicate_a_penalty(self):
        item = mixed_item()
        validate_items([item], author.PAGES)
        for change in ("remove", "all-penalty", "split", "dimension"):
            with self.subTest(change=change), self.assertRaises(ValueError):
                bad = deepcopy(item)
                if change == "remove":
                    for c in bad["criteria"]:
                        c.pop("scoring")
                elif change == "all-penalty":
                    bad["criteria"][1]["scoring"] = "Deduct"
                elif change == "split":
                    bad["criteria"][0]["checks"] = ["First.", "Second."]
                else:
                    bad = deepcopy(author.DERIVATION)
                    bad["id"] = "new"
                    for c in bad["criteria"]:
                        c["scoring"] = "Deduct" if c["dimension"] == "Method" else "Add"
                validate_items([bad], author.PAGES, prior=[item])

    def test_judgment_identity_and_authoring(self):
        if channel() != "2":
            with self.assertRaises(ValueError):
                prepare("plan_revision", dict(author.BASE, items=[mixed_item()]))
            return
        item = mixed_item()
        answer = dict(receipt=dict(id="one"), value=dict(answers=[dict(answer="One day", code="")]))
        key = mark_key(item, answer)
        for update in ({"id": "replacement"}, {"importance": "Low"}, {"scoring": "Add"},
                       {"text": "Claims a second, invented review."}):
            revised = deepcopy(item)
            revised["criteria"][0].update(update)
            self.assertNotEqual(mark_key(revised, answer), key)
        self.assertNotEqual(mark_key(item, answer, dict(criterionIds=["a", "b"])),
                            mark_key(item, answer, dict(criterionIds=["b", "a"])))
        payload = dict(author.BASE, items=[item])
        system, text, schema = prepare("plan_revision", payload)
        self.assertIn("Deduct", system)
        self.assertIn("scoring", json.dumps(schema))
        self.assertEqual(json.loads(text), payload)
        proposal = author.plan(("set_aside", item))
        self.assertEqual(validate_result("plan_revision", payload, proposal), proposal)
        # A mixed plan uses explicit output even for an implicit Add-only item.
        other = deepcopy(author.DERIVATION)
        other["id"] = "second"
        payload["items"].append(other)
        signed = deepcopy(other)
        for c in signed["criteria"]:
            c["scoring"] = "Add"
        proposal = author.plan(("set_aside", signed))
        self.assertEqual(validate_result("plan_revision", payload, proposal), proposal)

    @fixture.NEEDS_TDB
    def test_full_paper_flow_or_default_rejection(self):
        with TemporaryDirectory() as folder:
            if channel() == "2":
                matrix_probe(Path(folder))
            else:
                api = fixture.PaperAPI()
                self.addCleanup(api.doCleanups)
                api.setUp()
                v = api.create()
                items = api.view(v)["edition"]["items"]
                for c, polarity in zip(items[0]["criteria"], ("Add", "Deduct"), strict=True):
                    c["scoring"] = polarity
                api.revise(v, items, status=409)
