"""Synthetic protocol pins, exact citations and older SAP workspace versions."""
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app import create_app
from backend.models import Studio

if __package__:
    from .backend_ai_snapshots import sample
else:
    from backend_ai_snapshots import sample


def protocol(pages=("", "A 𝛼\nB")):
    digest = sha256(json.dumps(pages, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    return dict(
        name="Study protocol v1", hash=digest, url="",
        sections=[
            dict(id=f"protocol:{digest}:p{i}", title=f"Protocol page {i}", page=str(i),
                 section=str(i), text=text)
            for i, text in enumerate(pages, 1)
        ],
    )


def workspace():
    ref = dict(sectionId="p1", quote="Existing notes on a SAP")
    doc = protocol()
    pinned = dict(sectionId=doc["sections"][1]["id"], quote="𝛼\nB")
    sap = dict(id="p1", title="Page 1", page="1", section="1", text="SAP on the first page")
    trial = dict(id="t", name="Pilot", title="", phase="", indication="", doi="", sourceUrl="",
                 sourceName="SAP.pdf", sections=[sap], workflowProtocol=doc)
    content = dict(title="", scope="", rule="", exceptions="", evidence=[ref], questions=[], category="")
    history = [dict(author="A", revision=1, submitted="", content=content)]
    draft = dict(content, evidence=[pinned])
    decision = dict(draft, id="d", projectId="p", trialId="t", status="draft", revision=2,
                    author="A", updated="", history=history)
    guided = [dict(trialId="t", draft=deepcopy(draft), original=content)]
    return dict(projects=[dict(id="p", name="Pilot", description="", trialIds=["t"], guided=guided)],
                trials=[trial], decisions=[decision], reviews=[])


class ProtocolTests(unittest.TestCase):
    def test_guided_feedback_and_submitted_history_cannot_be_replaced(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "data").mkdir()
            seed = workspace()
            seed["decisions"][0]["guidedId"] = "flow"
            seed["reviews"] = [dict(id="note", guidedId="flow", decisionId="d", reviewer="B",
                                    revision=1, time="", target="Question", note="Check the boundary.",
                                    action="comment")]
            trials = seed.pop("trials")
            for name, value in (("seed", seed), ("trials", trials)):
                (root / "data" / (name + ".json")).write_text(json.dumps(value), encoding="utf-8")
            app = create_app(root, root / "state")
            with TestClient(app, base_url="http://127.0.0.1:8765") as client:
                state = client.get("/api/state").json()
                changed = deepcopy(state)
                changed["data"]["reviews"][0]["note"] = "Changed"
                self.assertEqual(client.put("/api/state", json=changed).status_code, 422)
                changed = deepcopy(state)
                changed["data"]["decisions"][0]["history"] = []
                self.assertEqual(client.put("/api/state", json=changed).status_code, 422)
                state["data"]["reviews"].append(dict(state["data"]["reviews"][0], id="reply"))
                self.assertEqual(client.put("/api/state", json=state).status_code, 200)

    def test_legacy_and_new_versions_round_trip(self):
        data = workspace()
        self.assertEqual(Studio.model_validate_json(json.dumps(data)).model_dump(), data)
        del data["trials"][0]["workflowProtocol"]
        del data["projects"][0]["guided"]
        d = data["decisions"][0]
        d["evidence"] = d["history"][0]["content"]["evidence"]
        self.assertEqual(Studio.model_validate(data).model_dump(), data)

    def test_wrong_page_hash_url_or_document_type(self):
        for change in (
            lambda doc: doc.update(hash="f"*64),
            lambda doc: doc.update(url="javascript:void(0)"),
            lambda doc: doc.update(pdfSha256="../file"),
            lambda doc: doc["sections"][1].update(page="1"),
            lambda doc: doc["sections"][0].update(id="p1"),
            lambda doc: doc["sections"][1].update(text="A 𝛼 B"),
            lambda doc: doc["sections"].reverse(),
        ):
            data = workspace()
            change(data["trials"][0]["workflowProtocol"])
            with self.assertRaises(ValidationError):
                Studio.model_validate(data)
        for kind, digest in (("SAP", "a"), ("Protocol", "b")):
            data = workspace()
            t = data["trials"][0]
            t["sourceDocuments"] = [dict(name=kind, sha256=digest*64, pages=2)]
            t["workflowProtocol"]["pdfSha256"] = "a"*64
            with self.assertRaises(ValidationError):
                Studio.model_validate(data)

    def test_exact_quotes_in_draft_session_and_submitted_versions(self):
        for location in ("draft", "guided", "history"):
            for ref in [
                dict(sectionId=protocol()["sections"][1]["id"], quote=" "),
                dict(sectionId=protocol()["sections"][1]["id"], quote="𝛼 B"),
                dict(sectionId=protocol()["sections"][0]["id"], quote="𝛼\nB"),
                dict(sectionId=protocol(("", "Earlier 𝛼\nB"))["sections"][1]["id"], quote="𝛼\nB"),
            ]:
                data = workspace()
                draft = data["decisions"][0]
                target = {"draft": draft, "guided": data["projects"][0]["guided"][0]["draft"],
                          "history": draft["history"][0]["content"]}[location]
                target["evidence"] = [ref]
                with self.subTest(location=location, ref=ref), self.assertRaises(ValidationError):
                    Studio.model_validate(data)
        data = workspace()
        data["decisions"][0]["evidence"].append(dict(sectionId="p1", quote="SAP"))
        with self.assertRaises(ValidationError):
            Studio.model_validate(data)

    def test_a_valid_new_pin_cannot_overwrite_saved_protocol(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "data").mkdir()
            seed = workspace()
            trials = seed.pop("trials")
            del trials[0]["workflowProtocol"]
            del seed["projects"][0]["guided"]
            seed["decisions"] = []
            for name, value in (("seed", seed), ("trials", trials)):
                (root / "data" / (name + ".json")).write_text(json.dumps(value), encoding="utf-8")
            app = create_app(root, root / "state")
            with TestClient(app, base_url="http://127.0.0.1:8765") as client:
                state = client.get("/api/state").json()
                state["data"]["trials"][0]["workflowProtocol"] = protocol()
                saved = client.put("/api/state", json=state)
                self.assertEqual(saved.status_code, 200)
                for replacement in (None, protocol(("Different text",)), dict(protocol(), name="v2")):
                    incoming = saved.json()
                    trial = incoming["data"]["trials"][0]
                    if replacement:
                        trial["workflowProtocol"] = replacement
                    else:
                        del trial["workflowProtocol"]
                    self.assertEqual(client.put("/api/state", json=incoming).status_code, 422)
                self.assertEqual(client.get("/api/state").json(), saved.json())

    def test_scorecard_and_grade_snapshots_keep_the_same_citations(self):
        data = sample()
        doc = protocol()
        data["trials"][0]["workflowProtocol"] = doc
        ref = dict(sectionId=doc["sections"][1]["id"], quote="𝛼\nB")
        for key in ("calibrations", "aiGrades"):
            data[key][0]["links"][0]["evidence"] = [ref]
        self.assertEqual(Studio.model_validate(data).model_dump(), data)
        ref["quote"] = "𝛼 B"
        with self.assertRaisesRegex(ValidationError, "exact quote"):
            Studio.model_validate(data)
        del data["calibrations"]
        with self.assertRaisesRegex(ValidationError, "exact quote"):
            Studio.model_validate(data)
