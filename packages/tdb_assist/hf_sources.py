"""Fetch a DOI's protocol and SAP from one immutable TrialDesignBench HF revision.

Run directly with Python 3.11+ and the standard library. No credentials are required.
Use --output for a new snapshot or --verify for a strictly offline check.
"""
from __future__ import annotations

import argparse
from hashlib import sha1, sha256
from http.client import HTTPException
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

REPO = "trialdesignbench/source"
DEFAULT_REVISION = "8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b"
KINDS = ("protocol", "sap")
LOCK = "sources.lock.json"
_API = f"https://huggingface.co/api/datasets/{REPO}"
_DATA = f"https://huggingface.co/datasets/{REPO}"
_MAX_PDF = 100 * 1024 * 1024
_MAX_METADATA = 4 * 1024 * 1024


class _HubRedirect(HTTPRedirectHandler):
    """HF's resolve endpoint redirects to a short-lived CDN URL."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urlsplit(newurl)
        host = url.hostname or ""
        if (url.scheme != "https" or url.port not in (443, None) or url.username is not None
                or not (host == "huggingface.co" or host.endswith((".huggingface.co", ".hf.co")))):
            raise ValueError("Unexpected redirect from Hugging Face.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _read(url: str, limit: int) -> bytes:
    try:
        with build_opener(_HubRedirect()).open(url, timeout=60) as response:
            raw = response.read(limit + 1)
    except (OSError, HTTPException) as exc:
        # Never expose signed, redirected URLs in a failure message.
        raise ValueError(f"HF request failed ({getattr(exc, 'code', 'network')}) for {url}") from None
    if len(raw) > limit:
        raise ValueError(f"HF response exceeds the expected size for {url}")
    return raw


def _request(doi: str, revision: str, kinds) -> tuple[str, tuple[str, ...]]:
    doi = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", doi.strip().lower())
    if "/" not in doi:
        doi = doi.replace("_", "/", 1)
    if not re.fullmatch(r"10\.[0-9]{4,9}/[a-z0-9_.()\-]+", doi) or doi.endswith(("/.", "/..")):
        raise ValueError("Supply a trial DOI, DOI URL or TrialDesignBench ID.")
    if not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Pin one full 40-character HF dataset commit SHA.")
    kinds = tuple(kinds)
    if not kinds or any(k not in KINDS for k in kinds) or len(set(kinds)) != len(kinds):
        raise ValueError("Choose protocol, sap or both, once each.")
    return doi, kinds


def _document(path: str, revision: str, raw: bytes) -> dict:
    if not raw.startswith(b"%PDF-"):
        raise ValueError(f"Expected PDF bytes for {path}.")
    return dict(path=path, url=f"{_DATA}/resolve/{revision}/{quote(path)}",
                size=len(raw), sha256=sha256(raw).hexdigest())


def fetch_documents(doi: str, *, revision: str = DEFAULT_REVISION, kinds=KINDS) -> tuple[dict, dict[str, bytes]]:
    """Return a lock and the verified PDF bytes. All comparisons finish before any file is saved."""
    doi, kinds = _request(doi, revision, kinds)
    info = json.loads(_read(f"{_API}/revision/{revision}?expand=sha", _MAX_METADATA))
    if not isinstance(info, dict) or info.get("id") != REPO or info.get("sha") != revision:
        raise ValueError("HF dataset or revision differs from the requested release.")
    folder = "documents/" + doi.replace("/", "_")
    tree = json.loads(_read(f"{_API}/tree/{revision}/{quote(folder)}", _MAX_METADATA))
    if not isinstance(tree, list) or not all(isinstance(row, dict) for row in tree):
        raise ValueError("Unexpected HF directory metadata.")
    documents, pdfs = {}, {}
    for kind in kinds:
        path = f"{folder}/{kind}.pdf"
        matches = [entry for entry in tree if entry.get("path") == path and entry.get("type") == "file"]
        if len(matches) != 1:
            raise ValueError(f"Expected exactly one {path} at {revision}. Check the available document types.")
        item = matches[0]
        size = item.get("size")
        if type(size) is not int or not 0 < size <= _MAX_PDF:
            raise ValueError(f"Invalid or oversized HF file for {path}.")
        raw = _read(f"{_DATA}/resolve/{revision}/{quote(path)}", size)
        doc = _document(path, revision, raw)
        if len(raw) != size:
            raise ValueError(f"HF size mismatch for {path}.")
        if "lfs" in item:
            lfs = item["lfs"]
            if not isinstance(lfs, dict) or lfs.get("size") != size or lfs.get("oid") != doc["sha256"]:
                raise ValueError(f"HF LFS SHA-256 or size mismatch for {path}.")
        else:
            # Small non-LFS files use the Git blob object identifier.
            blob = sha1(f"blob {size}\0".encode("ascii"), usedforsecurity=False)
            blob.update(raw)
            if blob.hexdigest() != item.get("oid"):
                raise ValueError(f"HF Git blob mismatch for {path}.")
        documents[kind], pdfs[kind] = doc, raw
    return dict(dataset=REPO, revision=revision, doi=doi, documents=documents), pdfs


def download(doi: str, output: Path, *, revision: str = DEFAULT_REVISION, kinds=KINDS) -> dict:
    """Materialize a complete, new snapshot. Refuse to update a directory in place."""
    output = Path(output)
    if output.exists() or output.is_symlink():
        raise ValueError("Choose a new output folder to keep prior snapshots intact.")
    lock, pdfs = fetch_documents(doi, revision=revision, kinds=kinds)
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".tdb-", dir=output.parent) as temp:
        folder = Path(temp) / "snapshot"
        folder.mkdir()
        for kind, raw in pdfs.items():
            (folder / f"{kind}.pdf").write_bytes(raw)
        (folder / LOCK).write_bytes((json.dumps(lock, indent=2, sort_keys=True) + "\n").encode())
        folder.rename(output)
    return lock


def _local(path: Path, limit: int) -> bytes:
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise ValueError(f"Missing, linked or oversized snapshot file {path.name}.")
    return path.read_bytes()


def verify(doi: str, folder: Path, *, revision: str = DEFAULT_REVISION, kinds=KINDS,
           lock_sha256: str | None = None) -> dict:
    """Recheck identity and content offline. Pin the lock digest externally to detect lock replacement."""
    doi, kinds = _request(doi, revision, kinds)
    folder = Path(folder)
    raw = _local(folder / LOCK, _MAX_METADATA)
    if lock_sha256 is not None and sha256(raw).hexdigest() != lock_sha256:
        raise ValueError("Snapshot lock SHA-256 differs from the trusted digest.")
    lock = json.loads(raw)
    if (not isinstance(lock, dict) or lock.get("dataset") != REPO or lock.get("doi") != doi
            or lock.get("revision") != revision):
        raise ValueError("Snapshot dataset, DOI or revision differs from the requested release.")
    docs = lock.get("documents")
    if (not isinstance(docs, dict) or set(docs) != set(kinds)
            or {p.name for p in folder.glob("*.pdf")} != {f"{k}.pdf" for k in kinds}):
        raise ValueError("Snapshot does not match the requested document set.")
    for kind in kinds:
        # Never read a path supplied by the lock.
        path = f"documents/{doi.replace('/', '_')}/{kind}.pdf"
        if docs[kind] != _document(path, revision, _local(folder / f"{kind}.pdf", _MAX_PDF)):
            raise ValueError(f"Snapshot path, size or SHA-256 mismatch for {kind}.pdf.")
    return lock


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--doi", required=True)
    parser.add_argument("--revision", default=DEFAULT_REVISION, help="Full dataset commit SHA.")
    parser.add_argument("--kind", choices=KINDS, action="append", help="Repeatable. Defaults to both.")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path, help="Download to a new folder.")
    mode.add_argument("--verify", type=Path, help="Verify an existing folder offline.")
    parser.add_argument("--lock-sha256", help="Expected lock digest from a trusted record, with --verify.")
    args = parser.parse_args()
    if args.lock_sha256 and not args.verify:
        parser.error("--lock-sha256 requires --verify.")
    folder = args.verify or args.output
    kinds = args.kind or KINDS
    try:
        if args.verify:
            lock = verify(args.doi, folder, revision=args.revision, kinds=kinds, lock_sha256=args.lock_sha256)
        else:
            lock = download(args.doi, folder, revision=args.revision, kinds=kinds)
        print(f"{REPO} @ {lock['revision']} | {lock['doi']}")
        for kind, item in lock["documents"].items():
            print(f"{kind}.pdf  {item['sha256']}  {item['size']} bytes")
        print(f"{LOCK}  {sha256((folder / LOCK).read_bytes()).hexdigest()}")
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
