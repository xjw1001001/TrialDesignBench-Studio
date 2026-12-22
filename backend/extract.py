"""Text extraction for user-supplied local PDFs. No originals are retained."""
from __future__ import annotations

from collections import defaultdict
from io import BytesIO
import re

from fastapi import HTTPException
from pypdf import PdfReader

MAX_PDF_BYTES = 25 * 1024 * 1024
MAX_PAGES = 800
MAX_TEXT = 4_000_000

# Advisory hints only. The text and page boundaries used by citation hashes
# must remain independent of both image detection and any future rendering.
_CONTENTS = re.compile(
    r"^(?:(?:table of )?contents|list of (?:tables and )?(?:figures|diagrams|charts)|目录|图目录)\b",
    re.I,
)
_CAPTION = re.compile(
    r"^(?:(?:fig(?:ure)?\.?|diagram|chart|scheme|flow ?chart|图|圖)\s*[:#]?\s*"
    r"(?:[a-z][.-]?)?\d+(?:[.-]\d+)*[a-z]?(?!\w)(?!\s+(?:shows?|presents?|displays?|illustrates?|is|was)\b)"
    r"|(?:study|trial|patient|participant)\s+(?:design\s+|flow\s+)?(?:diagram|schema|flow ?chart)"
    r"(?:\.?$|\s*[:–—-]))",
    re.I,
)
_LEADER = re.compile(r"(?:\.{3,}|…{2,})\s*\d+\s*$")


def _has_caption(text: str) -> bool:
    # A vector diagram may leave only its title in the selectable text.
    found = False
    leaders = 0
    for line in text[:32_768].splitlines():
        line = line.strip()
        if _CONTENTS.match(line):
            return False
        if _LEADER.search(line[-160:]):
            leaders += 1
            if leaders >= 2:
                return False
        elif _CAPTION.match(line):
            found = True
    return found


def _image_ids(page):
    """Look at bounded XObject metadata, including nested forms. Never decode pixels."""
    pending = [(page, 0)]
    seen = set()
    remaining = 96
    while pending and remaining:
        parent, depth = pending.pop()
        resources = parent.get("/Resources")
        objects = resources.get_object().get("/XObject") if resources else None
        if not objects:
            continue
        for ref in objects.get_object().values():
            if not remaining:
                break
            remaining -= 1
            obj = ref.get_object()
            key = id(obj)
            if key in seen or not isinstance(obj, dict):
                continue
            seen.add(key)
            if obj.get("/Subtype") == "/Form" and depth < 3:
                pending.append((obj, depth + 1))
            elif obj.get("/Subtype") == "/Image":
                width, height = obj.get("/Width"), obj.get("/Height")
                if not isinstance(width, int) or not isinstance(height, int):
                    continue
                if min(width, height) >= 128 and width * height >= 64_000:
                    yield key


def extract_document(raw: bytes) -> dict:
    figures = []
    pages = extract_pages(raw, figure_pages=figures)
    return {"pages": pages, **({"figurePages": figures} if figures else {})}


def extract_pages(raw: bytes, *, figure_pages: list[int] | None = None) -> list[str]:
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
            candidates = set()
            images = defaultdict(set)
            for page in reader.pages:
                text = (page.extract_text() or "").replace("\x00", "").strip()
                length += len(text)
                if length > MAX_TEXT:
                    raise HTTPException(413, "This text exceeds 4 million characters. Split the file into smaller selections.")
                # Preserve blank pages so a displayed page number is also usable in a citation.
                pages.append(text)
                if figure_pages is not None:
                    n = len(pages)
                    if _has_caption(text):
                        candidates.add(n)
                    try:
                        for key in _image_ids(page):
                            images[key].add(n)
                    except Exception:
                        # Malformed optional metadata must not break a valid text import.
                        continue
    except HTTPException:
        raise
    except Exception as exc:
        # Parsing errors sometimes include sensitive contents of the document.
        raise HTTPException(422, "Could not read this PDF. Try an unlocked, text-based copy.") from exc
    if not any(pages):
        raise HTTPException(422, "No selectable text found. Apply OCR to scanned pages or upload a text-based PDF.")
    if figure_pages is not None:
        # Ignore reused page furniture unless its page also has a caption.
        for occurrences in images.values():
            if len(occurrences) < 3:
                candidates.update(occurrences)
        figure_pages.extend(sorted(candidates))
    return pages
