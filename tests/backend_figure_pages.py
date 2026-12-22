"""Synthetic page metadata and combined protocol/SAP edition checks. Offline only."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient
from pydantic import ValidationError
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject, NumberObject

from backend.app import create_app
from backend.extract import extract_pages, extract_document
from backend.models import Studio

if __package__:
    from .backend_protocol import workspace
else:
    from backend_protocol import workspace


def sample():
    writer = PdfWriter()
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })

    def image(width, height):
        # Only metadata is needed. The fixture contains no actual pixel data.
        obj = DecodedStreamObject()
        obj.set_data(b"")
        obj[NameObject("/Subtype")] = NameObject("/Image")
        obj[NameObject("/Width")] = NumberObject(width)
        obj[NameObject("/Height")] = NumberObject(height)
        return writer._add_object(obj)

    mark = image(380, 220)

    def add(text="", graphic=None):
        p = writer.add_blank_page(width=480, height=680)
        objects = DictionaryObject({NameObject("/Brand"): mark})
        ops = "/Brand Do\n"
        if graphic is not None:
            objects[NameObject("/Graphic")] = graphic
            ops += "/Graphic Do\n"
        p[NameObject("/Resources")] = DictionaryObject({
            NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
            NameObject("/XObject"): objects,
        })
        stream = DecodedStreamObject()
        for i, line in enumerate(text.splitlines()):
            ops += f"BT /F1 10 Tf 16 {660-i*20} Td ({line}) Tj ET\n"
        stream.set_data(ops.encode())
        p[NameObject("/Contents")] = writer._add_object(stream)

    add("List of figures\nFigure 1 Study diagram\nFigure 2 Allocation ............ 3")
    add("Figure 1 shows a schedule.", image(128, 39))
    add("Figure 2: Design")  # vector graphics may have no bitmap
    add("", image(860, 540))  # preserve the blank page in the returned text
    form = DecodedStreamObject()
    form[NameObject("/Subtype")] = NameObject("/Form")
    form[NameObject("/Resources")] = DictionaryObject({
        NameObject("/XObject"): DictionaryObject({NameObject("/Chart"): image(512, 300)})
    })
    form.set_data(b"/Chart Do")
    add("One additional diagram", writer._add_object(form))
    add("See figure 2.\nStudy flow chart. Additional timing details follow.")
    add("Diagram 3 ......... 23")
    add("Fig. 3 - Flow", image(720, 400))
    raw = BytesIO()
    writer.write(raw)
    return raw.getvalue()


class FigureCandidates(unittest.TestCase):
    def test_optional_physical_page_hints_preserve_text_and_ignore_page_furniture(self):
        raw = sample()
        pages = extract_pages(raw)
        self.assertEqual(len(pages), 8)
        self.assertEqual(pages[3], "")
        with TemporaryDirectory() as tmp, TestClient(
            create_app(storage=Path(tmp)), base_url="http://127.0.0.1:8765"
        ) as client:
            result = client.post("/api/extract", content=raw, headers={"Content-Type": "application/pdf"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json(), {"pages": pages, "figurePages": [3, 4, 5, 8]})

    def test_unreadable_image_metadata_does_not_change_the_text_import(self):
        from unittest.mock import patch
        raw = sample()
        pages = extract_pages(raw)
        with patch("backend.extract._image_ids", side_effect=ValueError("broken resource")):
            self.assertEqual(extract_document(raw), {"pages": pages, "figurePages": [3, 8]})


class CombinedDocument(unittest.TestCase):
    def setUp(self):
        self.state = workspace()
        self.trial = self.state["trials"][0]
        self.trial["workflowProtocol"]["pdfSha256"] = "a" * 64
        self.sap = dict(name="SAP", sha256="a" * 64, pages=2)
        self.protocol = dict(self.sap, name="Protocol")

    def test_same_digest_allowed_when_both_labels_match_the_protocol(self):
        for sources in ([self.sap, self.protocol], [self.protocol, self.sap]):
            self.trial["sourceDocuments"] = sources
            self.assertEqual(Studio.model_validate(self.state).model_dump(), self.state)

    def test_sap_cannot_stand_in_for_unverified_or_mismatched_protocol(self):
        for sources in (
            [self.sap],
            [self.sap, dict(name="Protocol", pages=2)],
            [self.sap, dict(self.protocol, sha256="b" * 64)],
            [self.sap, dict(self.protocol, pages=3)],
            [self.sap, dict(self.protocol, pages=2.0)],
        ):
            with self.subTest(sources=sources):
                self.trial["sourceDocuments"] = sources
                with self.assertRaisesRegex(ValidationError, "SAP|bundled protocol"):
                    Studio.model_validate(self.state)
