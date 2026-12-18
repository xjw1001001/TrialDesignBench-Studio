"""Run with python -m unittest discover -s tests -p "backend*.py"."""
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from backend.app import create_app

ORIGIN = "http://127.0.0.1:8765"
PDF_HEADERS = {"Content-Type": "application/pdf"}
TRIAL = dict(
    id="t", name="Control", title="Control", phase="", indication="", doi="",
    sourceUrl="", sourceName="", sections=[dict(id="s", title="A", section="1", page="1", text="A")],
)
DRAFT = dict(
    id="d", projectId="p", trialId="t", status="draft", revision=1,
    author="A", updated="", history=[], title="", scope="", rule="", exceptions="",
    evidence=[dict(sectionId="s", quote="A")], questions=[], category="",
)
SEED = dict(
    projects=[dict(id="p", name="Pilot", description="", trialIds=["t"])],
    decisions=[DRAFT], reviews=[],
)


def example_pdf(with_text=True, encrypted=False):
    pdf = PdfWriter()
    pdf.add_blank_page(width=200, height=200)
    if with_text:
        page = pdf.add_blank_page(width=200, height=200)
        font = DictionaryObject({
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        })
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
        })
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 10 Tf 20 140 Td (Day 60) Tj ET")
        page[NameObject("/Contents")] = pdf._add_object(stream)
    if encrypted:
        pdf.encrypt("fixture-password")
    buf = BytesIO()
    pdf.write(buf)
    return buf.getvalue()


class LocalStudioTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.state_dir = self.root / "local"
        data = self.root / "data"
        data.mkdir()
        (data / "seed.json").write_text(json.dumps(SEED), encoding="utf-8")
        (data / "trials.json").write_text(json.dumps([TRIAL]), encoding="utf-8")
        (self.root / "dist" / "assets").mkdir(parents=True)
        (self.root / "dist" / "index.html").write_text("Studio", encoding="utf-8")
        (self.root / "dist" / "assets" / "app.js").write_text("start()", encoding="utf-8")
        self.client = self.start(self.state_dir)

    def start(self, state_dir):
        client = TestClient(create_app(self.root, state_dir), base_url=ORIGIN)
        self.addCleanup(client.close)
        return client

    def state(self):
        res = self.client.get("/api/state")
        self.assertEqual(res.status_code, 200)
        return res.json()

    def test_save_and_restart(self):
        state = self.state()
        self.assertEqual(state, {"version": 1, "data": {**SEED, "trials": [TRIAL]}})
        decision = state["data"]["decisions"][0]
        decision["title"] = "影像评估 · Day 60"
        decision["extra"] = ["A", 1]
        saved = self.client.put("/api/state", json=state, headers={"Origin": ORIGIN})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json(), {**state, "version": 2})
        other = self.start(self.root / "different-db")
        self.assertEqual(other.get("/api/state").json()["version"], 1)
        (self.root / "data" / "seed.json").write_text("invalid", encoding="utf-8")
        self.assertEqual(self.start(self.state_dir).get("/api/state").json(), saved.json())

    def test_concurrent_edits(self):
        def put(snapshot):
            return self.client.put("/api/state", json=snapshot)
        a, b = self.state(), self.state()
        a["data"]["projects"][0]["name"] = "one"
        b["data"]["projects"][0]["name"] = "two"
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = sorted(pool.map(put, [a, b]), key=lambda res: res.status_code)
        self.assertEqual([res.status_code for res in replies], [200, 409])
        self.assertEqual(replies[1].json()["version"], 2)
        self.assertEqual(self.state(), replies[0].json())

    def test_reject_malformed_or_broken_references(self):
        state = self.state()
        state["data"]["decisions"][0]["trialId"] = "missing"
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 422)
        self.assertEqual(self.client.put("/api/state", json={}).status_code, 422)
        self.assertEqual(self.client.put("/api/state", content="x").status_code, 415)
        self.assertEqual(self.state()["version"], 1)

    def test_locked_content_and_separate_reviewer(self):
        state = self.state()
        d = state["data"]["decisions"][0]
        d["status"] = "approved"
        def put():
            return self.client.put("/api/state", json=state).status_code
        self.assertEqual(put(), 422)
        d["history"] = [dict(revision=1, content={k: d[k] for k in (
            "title", "category", "rule", "scope", "exceptions", "questions", "evidence"
        )}, author="A", submitted="2026-12-17")]
        state["data"]["reviews"] = [dict(id="r", decisionId="d", revision=1,
            reviewer=" a ", action="approved", target="Decision", note="", time="2026-12-17")]
        self.assertEqual(put(), 422)
        state["data"]["reviews"][0]["reviewer"] = "B"
        d["rule"] = "Altered"
        self.assertEqual(put(), 422)
        d["rule"] = ""
        self.assertEqual(put(), 200)

    def test_offline_routes_reject_malformed_input(self):
        for route in ("compile", "score"):
            url = "/api/" + route
            self.assertEqual(self.client.post(url, json={}).status_code, 422)
            self.assertEqual(self.client.post(url, json=[], headers={"origin":"https://elsewhere.test"}).status_code, 403)
            reply = self.client.post(url, content="bad", headers={"content-type":"application/json"})
            self.assertEqual(reply.status_code, 400)

    def test_pdf_pages(self):
        response = self.client.post("/api/extract", content=example_pdf(), headers=PDF_HEADERS)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json(), {"pages": ["", "Day 60"]})
        for pdf, message in [(example_pdf(False), "OCR"),
                             (example_pdf(encrypted=True), "encrypted"),
                             (b"random content", "PDF")]:
            response = self.client.post("/api/extract", content=pdf, headers=PDF_HEADERS)
            self.assertEqual(response.status_code, 422)
            self.assertIn(message, response.json()["detail"])
        headers = {**PDF_HEADERS, "content-length": str(25 * 1024**2 + 1)}
        self.assertEqual(self.client.post("/api/extract", content=b"x", headers=headers).status_code, 413)
        self.assertFalse(self.state_dir.exists())

    def test_reference_pages(self):
        self.assertEqual(self.client.get("/api/pages/t").json(), {"pages": []})
        (self.root / "data" / "fulltext.json").write_text('{"t":["A", "", "B"]}', encoding="utf-8")
        self.assertEqual(self.client.get("/api/pages/t").json(), {"pages": ["A", "", "B"]})
        self.assertEqual(self.client.get("/api/pages/x").json(), {"pages": []})
        state = self.state()
        state["data"]["decisions"][0]["evidence"] = [dict(sectionId="page-3", quote="B")]
        self.assertEqual(self.client.put("/api/state", json=state).status_code, 200)

    def test_host_origin_and_static_boundaries(self):
        self.assertEqual(self.client.get("/api/health").json()["ok"], True)
        self.assertEqual(self.client.get("/api/state", headers={"host": "invalid.test"}).status_code, 403)
        self.assertEqual(self.client.put("/api/state", json={}, headers={"origin": "https://unrelated.test"}).status_code, 403)
        self.assertEqual(self.client.get("/").text, "Studio")
        self.assertEqual(self.client.get("/projects/test").text, "Studio")
        self.assertEqual(self.client.get("/assets/app.js").text, "start()")
        for url in ["/api/nonexistent", "/data/seed.json", "/assets/missing.js", "/%2e%2e/data/seed.json"]:
            self.assertEqual(self.client.get(url).status_code, 404, url)


if __name__ == "__main__":
    unittest.main()
