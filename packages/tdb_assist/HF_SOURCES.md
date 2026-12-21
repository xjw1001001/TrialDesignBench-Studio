# Reproducible protocol and SAP snapshots

The [trialdesignbench/source dataset](https://huggingface.co/datasets/trialdesignbench/source) holds the source documents. The helper pins the protocol and statistical analysis plan (SAP) to the same dataset commit. It reads public files without credentials. Running `hf_sources.py` directly needs only Python 3.11+ and the standard library.

## Prepare a snapshot

From this directory, choose a new folder outside the source checkout. The default commit is `8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b`.

```sh
python hf_sources.py --doi 10.1200/jco-24-01818 --output ../rationale-302-8d3ef7d
```

Use `python -m tdb_assist.hf_sources` in place of `python hf_sources.py` after installing the package. A canonical DOI, DOI URL or TrialDesignBench ID is accepted. Use `--revision` with a full 40-character commit SHA for another release. The default requires both files. If the task explicitly calls for only one document, pass `--kind protocol` or `--kind sap` on both download and verification. Missing documents never trigger a fallback to another repository, revision or document type.

The helper checks the dataset identity and exact revision, then reads the file list at that commit. Each PDF must have the expected size, PDF signature and matching Hugging Face LFS SHA-256 or Git blob identifier. The per-file limit is 100 MiB. Once all checks pass, it creates `protocol.pdf`, `sap.pdf` and `sources.lock.json`. The lock records the dataset, revision, normalized DOI, repository paths, versioned URLs, sizes and SHA-256 values. Keep the printed lock digest in a trusted review record separate from the snapshot. Keep PDFs out of source control.

## Verify before writing or reviewing

```sh
python hf_sources.py --doi 10.1200/jco-24-01818 --verify ../rationale-302-8d3ef7d
```

This runs offline. Supply `--lock-sha256` with the digest recorded on download to detect replacement of the lock itself. Without that external digest, offline verification assumes a trusted lock. Every requested document, DOI and commit must match. A mismatch exits with a nonzero status. For an update, download the new revision to another directory and review the evidence again. A shared dataset commit does not establish that two documents have the same amendment date.

For the [RATIONALE-302 pair at the default commit](https://huggingface.co/datasets/trialdesignbench/source/tree/8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b/documents/10.1200_jco-24-01818), the expected lock digest is `66df8e244d08f6d2b547ead6e1d49684b2f29adf04f5b8a07fa3d07c5f336300`.

## Python entry points

```python
from pathlib import Path
from tdb_assist.hf_sources import download, verify

doi = "10.1200/jco-24-01818"
folder = Path("../rationale-302-new")
lock = download(doi, folder)
checked = verify(doi, folder, revision=lock["revision"])
protocol_hash = checked["documents"]["protocol"]["sha256"]
```

For hosts that already manage storage, `fetch_documents(doi, revision=..., kinds=("protocol", "sap"))` returns the lock and a dictionary of verified bytes keyed by document type. The caller chooses which passages become evidence. The downloader never sends text to a model or writes to Hugging Face.
