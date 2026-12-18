"""Text extraction for user-supplied local PDFs. No originals are retained."""
from __future__ import annotations

from io import BytesIO

from fastapi import HTTPException
from pypdf import PdfReader

MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_PAGES = 800
MAX_TEXT = 4_000_000


def extract_pages(raw: bytes) -> list[str]:
    if b"%PDF-" not in raw[:1024]:
        raise HTTPException(422, "The file does not have a PDF header. Choose a PDF document.")
    try:
        with PdfReader(BytesIO(raw), strict=False) as reader:
            if reader.is_encrypted:
                raise HTTPException(422, "This PDF is encrypted. Choose an unlocked PDF.")
            if len(reader.pages) > MAX_PAGES:
                raise HTTPException(413, "This PDF exceeds 800 pages. Upload a shorter selection.")
            pages = []
            length = 0
            for page in reader.pages:
                text = (page.extract_text() or "").replace("\x00", "").strip()
                length += len(text)
                if length > MAX_TEXT:
                    raise HTTPException(413, "This text exceeds 4 million characters. Split the file into smaller selections.")
                # Preserve blank pages so a displayed page number is also usable in a citation.
                pages.append(text)
    except HTTPException:
        raise
    except Exception as exc:
        # Parsing errors sometimes include sensitive contents of the document.
        raise HTTPException(422, "Could not read this PDF. Try an unlocked, text-based copy.") from exc
    if not any(pages):
        raise HTTPException(422, "No selectable text found. Apply OCR to scanned pages or upload a text-based PDF.")
    return pages
