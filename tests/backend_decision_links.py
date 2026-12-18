"""Secondary links are private point-in-time snapshots inside the owning question."""
import unittest
from copy import deepcopy

from pydantic import ValidationError

from backend.models import Studio


def workspace():
    section = dict(id="s", title="", section="1", page="1", text="Synthetic study")
    trial = dict(id="t", name="Test", title="", phase="", indication="", doi="",
                 sourceUrl="", sourceName="", sections=[section])
    d = dict(id="a", projectId="p", trialId="t", status="draft", revision=1,
             author="A", updated="", history=[], title="Analysis set", scope="", rule="Include",
             exceptions="", evidence=[], questions=[], category="Analysis populations")
    target = dict(d, id="b", title="Assignment", rule="Use actual treatment")
    q = dict(id="q", label="First", prompt="Which group?", criteria=[], element="Others",
             kind="extraction_only")
    return dict(projects=[dict(id="p", name="Pilot", description="", trialIds=["t"])],
                decisions=[dict(d, questions=[q]), target], trials=[trial], reviews=[])


def snapshot(target):
    return {k: target[k] for k in ("id", "revision", "title", "rule", "scope", "exceptions")}


def submitted(d):
    content = deepcopy({k: d[k] for k in (
        "title", "category", "rule", "scope", "exceptions", "questions", "evidence"
    )})
    d["history"] = [dict(revision=1, content=content, author="A", submitted="2026-12-17")]
    d["status"] = "review"


class DecisionLinksTest(unittest.TestCase):
    def setUp(self):
        self.data = workspace()
        self.primary, self.target = self.data["decisions"]
        self.q = self.primary["questions"][0]
        self.link = snapshot(self.target)

    def test_legacy_and_snapshot_roundtrip(self):
        self.assertEqual(Studio.model_validate(self.data).model_dump(), self.data)
        self.q.update(linkedDecisions=[self.link], placement=dict(
            kind="multiple", source="ai", model="fixture", reason="Two different rules"))
        submitted(self.primary)
        self.target.update(rule="Edited rule", revision=2)
        saved = Studio.model_validate(self.data).model_dump()
        self.assertEqual(saved, self.data)
        self.assertEqual(saved["decisions"][0]["questions"][0]["linkedDecisions"][0]["rule"],
                         "Use actual treatment")
        self.q["linkedDecisions"] = []
        with self.assertRaisesRegex(ValidationError, "locked revision"):
            Studio.model_validate(self.data)

    def test_invalid_link_shape_or_target(self):
        for links in ([dict(self.link, id="a")], [self.link, self.link],
                      [dict(self.link, id="missing")], [dict(self.link, revision="1")],
                      [dict(self.link, rule=123)], [dict(id="b")], [None], None):
            with self.subTest(links=links), self.assertRaises(ValidationError):
                self.q["linkedDecisions"] = links
                Studio.model_validate(self.data)

    def test_reject_cross_project_and_cross_trial(self):
        self.q["linkedDecisions"] = [self.link]
        self.data["projects"].append(dict(self.data["projects"][0], id="other"))
        self.target["projectId"] = "other"
        with self.assertRaisesRegex(ValidationError, "same project and trial"):
            Studio.model_validate(self.data)
        self.target.update(projectId="p", trialId="u")
        self.data["trials"].append(dict(self.data["trials"][0], id="u"))
        self.data["projects"][0]["trialIds"].append("u")
        with self.assertRaisesRegex(ValidationError, "same project and trial"):
            Studio.model_validate(self.data)

    def test_history_checked_separately_from_working_draft(self):
        self.q["linkedDecisions"] = [self.link]
        submitted(self.primary)
        self.primary.update(status="draft", revision=2)
        self.q["linkedDecisions"] = []
        Studio.model_validate(self.data)
        self.data["decisions"].pop()
        with self.assertRaisesRegex(ValidationError, "same project and trial"):
            Studio.model_validate(self.data)

    def test_unknown_placement_rejected(self):
        self.q["placement"] = dict(kind="other", source="manual", reason="Example")
        with self.assertRaises(ValidationError):
            Studio.model_validate(self.data)
