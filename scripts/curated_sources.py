"""Recreate the five pinned public sources for the three curated submissions.

    python scripts/curated_sources.py --download --output ../curated
    python scripts/curated_sources.py --snapshot ../curated --output ../reproduced
    python scripts/curated_sources.py --snapshot public/tdb-docs --check

Use a new directory outside the checkout. Offline snapshots may also contain
the SHA-named files from tdb-docs/. This command does not touch Studio state.
"""
from __future__ import annotations

import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from backend.extract import MAX_PDF_BYTES, extract_pages

LOCK = json.loads(Path(__file__).with_name("public_sources.lock.json").read_bytes())
REVISION = LOCK["revision"]
BASE = f"https://huggingface.co/datasets/trialdesignbench/source/resolve/{REVISION}/documents"

# Registry identifiers and titles come from the NCT records. The publication
# names and identifiers can be checked at the corresponding PubMed links.
STUDIES = {
    "10.1056/nejmoa2505669": dict(
        nct="NCT05971940", name="ACHIEVE-1", studyId="18564",
        paperUrl="https://pubmed.ncbi.nlm.nih.gov/40544435/",
        title="A Phase 3, Randomized, Double-Blind Study to Investigate the Efficacy and Safety "
              "of Once Daily Oral LY3502970 Compared With Placebo in Adult Participants With "
              "Type 2 Diabetes and Inadequate Glycemic Control With Diet and Exercise Alone",
    ),
    "10.1056/nejmoa2511478": dict(
        nct="NCT04078568", name="KD-3-01", studyId="KD-3-01",
        paperUrl="https://pubmed.ncbi.nlm.nih.gov/41985133/",
        title="Efficacy of Immunoglobulin Plus Prednisolone in Reducing Coronary Artery "
              "Lesion in Patients With Kawasaki Disease: A Multicentre Randomised Controlled Trial",
    ),
    "10.1200/jco-24-01818": dict(
        nct="NCT03430843", name="RATIONALE-302", studyId="BGB-A317-302",
        paperUrl="https://pubmed.ncbi.nlm.nih.gov/40179324/",
        title="A Randomized, Controlled, Open-label, Global Phase 3 Study Comparing the Efficacy "
              "of the Anti-PD-1 Antibody Tislelizumab (BGB-A317) Versus Chemotherapy as Second "
              "Line Treatment in Patients With Advanced Unresectable/Metastatic Esophageal "
              "Squamous Cell Carcinoma",
    ),
}

def fetch_pdfs(doi: str, kinds: tuple[str, ...]) -> dict[str, bytes]:
    from packages.tdb_assist.hf_sources import fetch_documents, REPO
    if REPO != LOCK["dataset"]:
        raise ValueError("Unexpected source repository.")
    _, pdfs = fetch_documents(doi, revision=REVISION, kinds=kinds)
    return pdfs


def read_snapshot(folder: Path, filename: str, digest: str) -> bytes:
    path = folder / filename
    if not path.exists():
        path = folder / (digest + ".pdf")
    with path.open("rb") as handle:
        return handle.read(MAX_PDF_BYTES + 1)


def build(output: Path | None, snapshot: Path | None) -> None:
    if output is not None:
        output = output.resolve()
        if output.is_relative_to(ROOT) or output.exists():
            raise ValueError("Choose a new output directory outside the Studio repository.")
    rows = []
    files = {}
    for doi, documents in LOCK["documents"].items():
        study = STUDIES[doi]
        nct = study["nct"]
        slug = doi.replace("/", "_")
        pdfs = {} if snapshot else fetch_pdfs(doi, tuple(documents))
        for kind, pin in documents.items():
            if pin["nct"] != nct:
                raise ValueError(f"Study identifier changed for {doi}.")
            digest = pin["pdfSha256"]
            url = f"{BASE}/{slug}/{kind}.pdf"
            registry = f"https://cdn.clinicaltrials.gov/large-docs/{nct[-2:]}/{nct}/{pin['registryFile']}"
            filename = f"{slug}-{kind}.pdf"
            raw = read_snapshot(snapshot, filename, digest) if snapshot else pdfs[kind]
            if len(raw) > MAX_PDF_BYTES or sha256(raw).hexdigest() != digest:
                raise ValueError(f"{filename} does not match the pinned HF SHA-256.")
            pages = extract_pages(raw)
            page_data = json.dumps(pages, ensure_ascii=False, separators=(",", ":")).encode()
            text_digest = sha256(page_data).hexdigest()
            if text_digest != pin["textSha256"]:
                raise ValueError(f"{filename} extracted text changed. Check the pinned PDF reader version.")
            print(f"{study['name']} {kind}  {len(pages)} pages  SHA-256 {digest}")
            if output is None:
                continue
            pdf = output / filename
            text = pdf.with_suffix(".pages.json")
            files[pdf] = raw
            files[text] = page_data
            rows.append(dict(
                **study, doi=doi, type=kind, preferred=kind == "sap", phase="Phase III",
                dataset=LOCK["dataset"], revision=REVISION, url=url, publicPdfUrl=registry,
                registryUrl=f"https://clinicaltrials.gov/study/{nct}",
                retrievedFrom="snapshot" if snapshot else url, sha256=digest, size=len(raw),
                path=str(pdf), textPath=str(text), pages=len(pages), nonBlankPages=sum(map(bool, pages)),
                textChars=sum(map(len, pages)), pagesSha256=text_digest,
            ))
    print(f"Verified {LOCK['dataset']} at {REVISION}.")
    if output is None:
        return
    output.mkdir(parents=True)
    for path, data in files.items():
        path.write_bytes(data)
    manifest = output / "manifest.json"
    manifest.write_text(json.dumps(rows, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(rows)} verified PDFs, {sum(row['pages'] for row in rows)} pages. {manifest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--snapshot", type=Path)
    mode.add_argument("--download", action="store_true")
    result = parser.add_mutually_exclusive_group(required=True)
    result.add_argument("--output", type=Path)
    result.add_argument("--check", action="store_true", help="Verify PDF and page hashes without writing files.")
    args = parser.parse_args()
    build(args.output, args.snapshot)
