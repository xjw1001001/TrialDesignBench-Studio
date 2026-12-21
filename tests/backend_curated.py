"""Synthetic HF snapshots and extraction pins. No network, PDFs or persistent Studio state."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from packages.tdb_assist import hf_sources
from scripts import curated_sources as sources


DOI = "10.1000/fictional"
SLUG = "10.1000_fictional"
STUDY = {"name": "Synthetic", "nct": "NCT00000001"}
PDF = {"protocol": b"%PDF-1.7 fictional protocol", "sap": b"%PDF-1.7 fictional analysis plan"}
PAGES = {raw: ["", f"Fictional {kind} \u03b1\non day 30."] for kind, raw in PDF.items()}


def digest(data):
    return sha256(data).hexdigest()


class CuratedSourceTests(unittest.TestCase):
    def setUp(self):
        self.temp = Path(self.enterContext(TemporaryDirectory()))
        self.out = self.temp / "new"
        self.cache = self.temp / "cache"
        self.cache.mkdir()
        self.log = self.enterContext(redirect_stdout(StringIO()))
        self.pins = {
            kind: dict(nct=STUDY["nct"], pdfSha256=digest(raw),
                       textSha256=digest(json.dumps(PAGES[raw], ensure_ascii=False, separators=(",", ":")).encode()),
                       registryFile="Prot_000.pdf" if kind == "protocol" else "SAP_001.pdf")
            for kind, raw in PDF.items()
        }
        self.enterContext(patch.dict(sources.STUDIES, {DOI: STUDY}, clear=True))
        self.enterContext(patch.dict(sources.LOCK, {"documents": {DOI: self.pins}}))
        self.extract = self.enterContext(patch.object(sources, "extract_pages", side_effect=PAGES.__getitem__))
        self.fetch = self.enterContext(patch.object(hf_sources, "fetch_documents", return_value=({}, PDF)))
        self.enterContext(patch("urllib.request.urlopen", side_effect=AssertionError("Unexpected network access")))

    def test_one_pinned_dataset_revision_and_separate_registry_reference(self):
        self.assertEqual(sources.REVISION, hf_sources.DEFAULT_REVISION)
        self.assertEqual(sources.LOCK["dataset"], hf_sources.REPO)
        sources.build(self.out, None)
        self.fetch.assert_called_once_with(DOI, revision=hf_sources.DEFAULT_REVISION, kinds=tuple(PDF))
        rows = json.loads((self.out / "manifest.json").read_bytes())
        self.assertEqual({row["type"] for row in rows}, set(PDF))
        for row in rows:
            kind = row["type"]
            expected = f"https://huggingface.co/datasets/{hf_sources.REPO}/resolve/{sources.REVISION}/documents/{SLUG}/{kind}.pdf"
            self.assertEqual((row["url"], row["retrievedFrom"]), (expected, expected))
            self.assertEqual((row["dataset"], row["revision"]), (hf_sources.REPO, sources.REVISION))
            self.assertTrue(row["publicPdfUrl"].startswith("https://cdn.clinicaltrials.gov/"))
            self.assertEqual(Path(row["path"]).read_bytes(), PDF[kind])
            self.assertEqual(digest(Path(row["textPath"]).read_bytes()), self.pins[kind]["textSha256"])

    def test_unavailable_hf_does_not_fall_back_or_write(self):
        self.fetch.side_effect = ValueError("HF unavailable")
        with self.assertRaisesRegex(ValueError, "HF unavailable"):
            sources.build(self.out, None)
        self.fetch.assert_called_once()
        self.extract.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_wrong_hf_dataset_is_rejected_before_download(self):
        with patch.dict(sources.LOCK, dataset="someone/else"):
            with self.assertRaisesRegex(ValueError, "repository"):
                sources.build(self.out, None)
        self.fetch.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_drift_in_second_pdf_or_extraction_leaves_no_partial_output(self):
        self.fetch.return_value = ({}, dict(PDF, sap=b"%PDF-1.7 a newer revision"))
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            sources.build(self.out, None)
        self.assertFalse(self.out.exists())
        self.fetch.return_value = ({}, PDF)
        self.extract.side_effect = [PAGES[PDF["protocol"]], PAGES[PDF["sap"]][::-1]]
        with self.assertRaisesRegex(ValueError, "extracted text"):
            sources.build(self.out, None)
        self.assertFalse(self.out.exists())

    def test_offline_check_uses_only_exact_local_content_and_writes_nothing(self):
        with self.assertRaises(FileNotFoundError):
            sources.build(self.out, self.cache)
        for raw in PDF.values():
            (self.cache / (digest(raw) + ".pdf")).write_bytes(raw)
        sources.build(None, self.cache)
        self.assertIn(sources.REVISION, self.log.getvalue())
        self.assertEqual(set(self.temp.iterdir()), {self.cache})
        self.assertEqual(len(list(self.cache.iterdir())), len(PDF))
        named = self.cache / f"{SLUG}-sap.pdf"
        named.write_bytes(b"corrupted")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            sources.build(self.out, self.cache)
        self.assertFalse(self.out.exists())
        named.write_bytes(PDF["sap"])
        sources.build(self.out, self.cache)
        rows = json.loads((self.out / "manifest.json").read_bytes())
        self.assertEqual({row["retrievedFrom"] for row in rows}, {"snapshot"})
        self.fetch.assert_not_called()

    def test_do_not_overwrite_existing_files_or_write_under_project(self):
        for target in (self.cache, sources.ROOT / "output"):
            with self.assertRaisesRegex(ValueError, "new output"):
                sources.build(target, None)
        self.fetch.assert_not_called()
