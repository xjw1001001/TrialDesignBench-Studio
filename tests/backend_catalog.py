"""Public paper index tests. No network, account, or Parquet reader needed."""
import unittest

from scripts.tdb_catalog import REPO, SOURCE, catalog


class SourceCatalogTests(unittest.TestCase):
    def setUp(self):
        self.manifest = {
            "id": REPO, "private": False, "sha": "a" * 40,
            "siblings": [{"rfilename": "documents/10.1234_example/sap.pdf"}],
        }
        self.row = {
            "Paper Link": "https://doi.org/10.1234/EXAMPLE",
            "NCT ID": "NCT00000001",
            "Paper Title": "An &lt;i&gt;example&lt;/i&gt; study",
            "Therapeutic Area": "Fictional", "Phase": None,
            "SAP Doc Type": "Protocol+SAP",
            "Study Protocol Link": "https://invalid.test/file.pdf",
            "Statistician": "unneeded", "All Authors": "unneeded",
        }

    def test_only_manifest_links_and_public_fields(self):
        result = catalog([self.row], self.manifest)
        self.assertEqual(result["items"], [{
            "id": "10.1234_example", "doi": "10.1234/example",
            "name": "NCT00000001", "nct": "NCT00000001",
            "title": "An example study", "phase": "", "indication": "Fictional",
            "paperUrl": "https://doi.org/10.1234/example",
            "sapType": "Protocol+SAP",
            "sapUrl": f"{SOURCE}/resolve/{self.manifest['sha']}/documents/10.1234_example/sap.pdf",
        }])

    def test_identity_is_paper_not_registry_id(self):
        other = {**self.row, "Paper Link": "https://doi.org/10.1234/second"}
        items = catalog([self.row, self.row, other], self.manifest)["items"]
        self.assertEqual(len(items), 2)
        self.assertNotEqual(items[0]["name"], items[1]["name"])
        self.assertNotIn("sapUrl", items[1])
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            catalog([self.row, {**self.row, "Phase": "Phase 4"}], self.manifest)

    def test_reject_invalid_sources(self):
        for field, value in [("private", True), ("id", "other"), ("sha", "../")]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                catalog([self.row], {**self.manifest, field: value})
        for url in ("http://doi.org/10.1234/fake", "https://doi.org/10.1234/../../fake"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                catalog([{**self.row, "Paper Link": url}], self.manifest)
