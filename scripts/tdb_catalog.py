"""Build a public, read-only TrialDesignBench paper index outside the repository.

Install pyarrow in the import environment only. Run explicitly, e.g.

    python scripts/tdb_catalog.py --download --output ../catalog.json
    python scripts/tdb_catalog.py --snapshot ../public-source --output ../catalog.json

The second form uses local api.json and data.parquet only. To regenerate a
particular online snapshot, add --revision followed by its full commit SHA.
Only public paper metadata and links to files listed at that revision are
included. A paper may cover several trials, and a trial may have several papers.
"""
from __future__ import annotations

import argparse
from collections import Counter
from html import unescape
import io
import json
from pathlib import Path
import re
from urllib.request import urlopen

REPO = "trialdesignbench/source"
SOURCE = "https://huggingface.co/datasets/" + REPO
API = "https://huggingface.co/api/datasets/" + REPO
COLUMNS = ["Paper Link", "Paper Title", "Therapeutic Area", "NCT ID", "Phase", "SAP Doc Type"]


def revision(value: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{40}", value):
        raise ValueError("Provide a full Hugging Face dataset commit SHA.")
    return value


def catalog(rows: list[dict], manifest: dict) -> dict:
    if manifest.get("id") != REPO or manifest.get("private") is not False:
        raise ValueError("Expected the public TrialDesignBench source manifest.")
    commit = revision(manifest["sha"])
    files = {entry["rfilename"] for entry in manifest["siblings"]}
    papers = {}
    for row in rows:
        match = re.fullmatch(
            r"https://doi\.org/(10\.\d{4,9}/[a-z0-9_.()\-]+)",
            row["Paper Link"].strip().lower(),
        )
        if not match:
            raise ValueError("Unexpected paper link. Check the DOI in the source dataset.")
        doi = match[1]
        slug = doi.replace("/", "_")
        title = re.sub(r"</?(?:i|sup|sub)>", "", unescape(row["Paper Title"]), flags=re.I)
        nct = (row["NCT ID"] or "").strip().upper()
        if nct and not re.fullmatch(r"NCT\d{8}(?:,\s*NCT\d{8})*", nct):
            raise ValueError(f"Unexpected registry IDs for {doi}.")
        item = {
            "id": slug, "name": nct or doi, "doi": doi, "paperUrl": "https://doi.org/" + doi,
            "title": " ".join(title.split()), "phase": row["Phase"] or "",
            "indication": row["Therapeutic Area"] or "",
        }
        if nct:
            item["nct"] = nct
        for kind in ("protocol", "sap"):
            path = f"documents/{slug}/{kind}.pdf"
            if path in files:
                item[kind + "Url"] = f"{SOURCE}/resolve/{commit}/{path}"
        if "sapUrl" in item and row.get("SAP Doc Type"):
            item["sapType"] = row["SAP Doc Type"]
        if papers.setdefault(slug, item) != item:
            raise ValueError(f"Conflicting metadata for {doi}. Check both rows before import.")
    if not papers:
        raise ValueError("Empty source index.")
    counts = Counter(item["name"] for item in papers.values())
    for item in papers.values():
        if counts[item["name"]] > 1:
            item["name"] += " · " + item["doi"]
    return {"source": SOURCE, "revision": commit, "items": list(papers.values())}


def fetch(url: str) -> bytes:
    with urlopen(url, timeout=60) as response:
        data = response.read(20_000_001)
    if len(data) > 20_000_000:
        raise ValueError("Metadata download exceeded 20 MB.")
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--snapshot", type=Path)
    source.add_argument("--download", action="store_true")
    parser.add_argument("--revision", type=revision)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        import pyarrow.parquet as pq
    except ImportError:
        parser.error("Install pyarrow to read the source Parquet file.")
    if args.snapshot:
        manifest = json.loads((args.snapshot / "api.json").read_bytes())
        parquet = args.snapshot / "data.parquet"
    else:
        manifest = json.loads(fetch(API + ("/revision/" + args.revision if args.revision else "")))
        commit = revision(manifest["sha"])
        parquet = io.BytesIO(fetch(f"{SOURCE}/resolve/{commit}/data/tdr.parquet"))
    if args.revision and manifest["sha"] != args.revision:
        parser.error("Source manifest revision differs from the requested revision.")
    rows = pq.read_table(parquet, columns=COLUMNS).to_pylist()
    result = catalog(rows, manifest)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    items = result["items"]
    print(f"{len(items)} papers, {sum('protocolUrl' in i for i in items)} protocol links, "
          f"{sum('sapUrl' in i for i in items)} SAP-slot links at {result['revision']}")


if __name__ == "__main__":
    main()
