# Scoring provenance for frozen papers

Studio pins TrialDesignBench 1.7.3 and supports scoring and schema v1 for paper snapshots. Scoring v2 remains out of scope.

## What freezes

Earlier builds saved a manifest of item revisions and receipt IDs, then calculated the displayed mean with the installed scorer every time a paper opened. Only drafts now calculate their ordinary grade on open.

On freeze, the server saves the event and original score together in one SQLite transaction. It adds a private `paper_scores` table on the first score write. The event points to the snapshot by hash. Each record carries a checksum. The original binds the edition, events, rubric and ordered checks, marks, answer and judge receipts and results, item weights and scores, dimensions and mean. It records the scorer and schema versions, package version and Git revision when known. Comparison screens and R feedback retain their own results.

Opening a frozen edition verifies its records without invoking the scorer or writing scores. A broken reference or checksum blocks display with HTTP 409. Restore a verified backup in that case. Checksums detect inconsistencies. A person with write access to the entire database could change both the data and checksums.

Older freezes without a snapshot show the original answers and judgments with the original score and scoring version marked unknown. Model comparisons and R feedback retain their recorded judgments. Studio leaves missing scores and conclusions unknown.

**Recompute separately** requires confirmation and uses the saved judgments locally. The server checks the source hash and the v1 contract before appending a calculation with its own operator, time and policy. For legacy grades it also verifies the link between the saved answer, judge request and ordered checks. Repeating the same request for the same result returns the existing record. No model is called. The original stays unchanged even when the weights differ.

New derivations use Inputs used, Method, Calculated value in the compiler, contribution exports and Harbor adapter. Preserve the order of existing raw rubrics and private reviews. Verify pending replay packets against their recorded hashes and map judgments back to the original criterion IDs.

## Acceptance and rollback

Run the usual offline checks in [INSTALL.md](../INSTALL.md), including the paper browser walkthrough. Run the following command in the PR3 source directory with its pinned environment and a separate trusted, unmodified Studio checkout at `0dc6961c` as the baseline.

```sh
python -B tests/paper_rollback.py --baseline /path/to/pre-PR3-checkout
```

- `tests/backend_paper_provenance.py` covers read-only legacy display, changed weights, idempotency, corruption, clock changes, concurrent reads, failed and concurrent freezes, version rejection and solver isolation. The comparison, R feedback, Harbor, contribution and upgrade tests cover the other score paths and historical criterion order.
- `tests/paper_smoke.cjs` checks cancellation, confirmation, reload, narrow screens and public export using the disposable browser fixture.
- `tests/paper_rollback.py` uses temporary data in fresh processes. Check the 87.5% original and the separate 75% calculation after reopening a copy with the old build and returning to PR3. Check the original backup independently. Each writer uses its own criterion order. The old build still computes its own display and cannot show PR3 provenance. Its R feedback viewer may reject the new rubric order.

For an operational rollback, retain a complete pre-upgrade backup and a separate PR3 backup. Restore the earlier build and pinned environment against a separate copy of the earlier backup. Do not share a database between builds, drop the score table or treat an old build's calculated display as proof of the original score.
