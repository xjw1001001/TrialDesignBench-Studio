"""Fictional HF tree and tiny PDF bytes. No live network or application state."""
from __future__ import annotations

from hashlib import sha1, sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tdb_assist import hf_sources as hf


DOI = "10.1000/example_study"
PREFIX = "documents/10.1000_example_study/"
FILES = {"protocol": b"%PDF-1.5 fictional protocol", "sap": b"%PDF-1.6 fictional plan"}


class SourceTests(unittest.TestCase):
    def setUp(self):
        self.info = dict(id=hf.REPO, sha=hf.DEFAULT_REVISION)
        self.tree = [
            dict(path=PREFIX + kind + ".pdf", type="file", size=len(raw),
                 lfs=dict(oid=sha256(raw).hexdigest(), size=len(raw)))
            for kind, raw in FILES.items()
        ]
        self.pdfs = FILES.copy()
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.output = Path(self.temp.name) / "trial"
        self.read = self.enterContext(patch.object(hf, "_read", side_effect=self.response))

    def response(self, url, limit):
        self.assertIn("/" + hf.DEFAULT_REVISION, url)
        self.assertTrue(url.startswith("https://huggingface.co/"))
        if "/revision/" in url:
            return json.dumps(self.info).encode()
        if "/tree/" in url:
            return json.dumps(self.tree).encode()
        name = url.rsplit("/", 1)[-1]
        self.assertTrue(url.endswith(PREFIX + name))
        return self.pdfs[name.removesuffix(".pdf")]

    def test_one_revision_and_offline_replay(self):
        lock = hf.download("https://doi.org/" + DOI.upper(), self.output)
        self.assertEqual(self.read.call_count, 4)
        self.assertEqual(lock["doi"], DOI)
        self.assertEqual(lock["revision"], hf.DEFAULT_REVISION)
        self.assertEqual(lock["documents"]["sap"]["path"], PREFIX + "sap.pdf")
        self.assertEqual((self.output / "protocol.pdf").read_bytes(), FILES["protocol"])
        digest = sha256((self.output / hf.LOCK).read_bytes()).hexdigest()
        self.read.reset_mock()
        self.assertEqual(hf.verify(DOI.replace("/", "_"), self.output, lock_sha256=digest), lock)
        with self.assertRaisesRegex(ValueError, "trusted digest"):
            hf.verify(DOI, self.output, lock_sha256="0" * 64)
        for doi, revision in ((DOI, "0" * 40), ("10.1000/other", hf.DEFAULT_REVISION)):
            with self.assertRaisesRegex(ValueError, "revision"):
                hf.verify(doi, self.output, revision=revision)
        with self.assertRaisesRegex(ValueError, "new output"):
            hf.download(DOI, self.output)
        self.read.assert_not_called()

    def test_invalid_inputs_never_reach_network(self):
        for doi in ("10.1000/..", "10.1000/../file", "10.1000/xx?rev", "https://other/10.1000/a"):
            with self.assertRaises(ValueError):
                hf.fetch_documents(doi)
        for revision in ("main", "v2", "abcdef", "X" * 40):
            with self.assertRaises(ValueError):
                hf.fetch_documents(DOI, revision=revision)
        for kinds in ((), ("sap", "sap"), ("../other",)):
            with self.assertRaises(ValueError):
                hf.fetch_documents(DOI, kinds=kinds)
        self.read.assert_not_called()

    def test_mismatched_dataset_or_revision(self):
        for key, value in (("id", "example/source"), ("sha", "0" * 40)):
            with patch.dict(self.info, {key: value}), self.assertRaisesRegex(ValueError, "revision"):
                hf.download(DOI, self.output)
        self.assertFalse(self.output.exists())

    def test_requires_both_unless_specific_kind_requested(self):
        self.tree.pop(0)
        with self.assertRaisesRegex(ValueError, "protocol.pdf"):
            hf.download(DOI, self.output)
        self.assertFalse(self.output.exists())
        hf.download(DOI, self.output, kinds=["sap"])
        self.assertEqual(set(hf.verify(DOI, self.output, kinds=["sap"])["documents"]), {"sap"})
        with self.assertRaisesRegex(ValueError, "document set"):
            hf.verify(DOI, self.output)
        (self.output / "protocol.pdf").write_bytes(FILES["protocol"])
        with self.assertRaisesRegex(ValueError, "document set"):
            hf.verify(DOI, self.output, kinds=["sap"])

    def test_duplicate_remote_path_and_malformed_metadata(self):
        self.tree.append(self.tree[1])
        with self.assertRaisesRegex(ValueError, "exactly one"):
            hf.fetch_documents(DOI)
        self.tree.pop()
        for field, value in (("size", -1), ("size", 9), ("lfs", {"oid": "0" * 64}), ("lfs", None)):
            with patch.dict(self.tree[1], {field: value}), self.assertRaises(ValueError):
                hf.fetch_documents(DOI)

    def test_lfs_content_mismatch_does_not_leave_partial_download(self):
        for raw in (b"X" + FILES["sap"][1:], FILES["sap"][:-1], FILES["sap"][:-1] + b"!"):
            self.pdfs["sap"] = raw
            with self.assertRaises(ValueError):
                hf.download(DOI, self.output)
            self.assertFalse(self.output.exists())

    def test_non_lfs_git_blob(self):
        raw = FILES["sap"]
        del self.tree[1]["lfs"]
        self.tree[1]["oid"] = sha1(
            b"blob " + str(len(raw)).encode() + b"\x00" + raw, usedforsecurity=False
        ).hexdigest()
        lock, result = hf.fetch_documents(DOI)
        self.assertEqual(result, FILES)
        self.assertEqual(lock["documents"]["sap"]["sha256"], sha256(raw).hexdigest())
        self.tree[1]["oid"] = "f" * 40
        with self.assertRaisesRegex(ValueError, "blob"):
            hf.fetch_documents(DOI)

    def test_offline_rejects_replacement_file_or_path(self):
        lock = hf.download(DOI, self.output)
        self.read.reset_mock()
        (self.output / "sap.pdf").write_bytes(FILES["protocol"])
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            hf.verify(DOI, self.output)
        (self.output / "sap.pdf").write_bytes(FILES["sap"])
        lock["documents"]["sap"]["path"] = "../wrong.pdf"
        (self.output / hf.LOCK).write_text(json.dumps(lock), encoding="utf8")
        with self.assertRaisesRegex(ValueError, "path"):
            hf.verify(DOI, self.output)
        self.read.assert_not_called()

    def test_redirects_restricted_to_hf_https(self):
        handler = hf._HubRedirect()
        for url in ("https://huggingface.co.example.com/a", "http://hf.co/a", "https://other.invalid/x"):
            with self.assertRaisesRegex(ValueError, "redirect"):
                handler.redirect_request(None, None, 302, "", {}, url)


if __name__ == "__main__":
    unittest.main()
