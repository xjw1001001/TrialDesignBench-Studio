# Scoring provenance for frozen papers

New work uses TrialDesignBench 1.8.0 with scoring and schema v2. The [separate 1.7.3 environment](../INSTALL.md#scoring-versions-and-rollback) handles legacy work. No automatic upgrades, rescoring jobs or database migrations run on startup.

## What freezes

Earlier builds saved a manifest of item revisions and receipt IDs, then calculated the displayed mean with the installed scorer every time a paper opened. Only drafts now calculate their ordinary grade on open.

On freeze, the server saves the event and original score together in one SQLite transaction. It adds a private `paper_scores` table on the first score write. The event points to the snapshot by hash. Each record carries a checksum. The original binds the edition, events, rubric and ordered checks, marks, answer and judge receipts and results, item weights and scores, dimensions and mean. It records the scorer and schema versions, package version and Git revision when known. Comparison screens and R feedback retain their own results.

Opening a frozen edition verifies its records without invoking the scorer or writing scores. A broken reference or checksum blocks display with HTTP 409. Restore a verified backup in that case. Checksums detect inconsistencies. A person with write access to the entire database could change both the data and checksums.

Older freezes without a snapshot show the original answers and judgments with the original score and scoring version marked unknown. Model comparisons and R feedback retain their recorded judgments. Studio leaves missing scores and conclusions unknown.

**Recompute separately** requires confirmation and uses the saved judgments locally. The server checks the source hash, edition channel and recorded scoring contract before appending a calculation with its own operator, time and policy. For legacy grades it also verifies the link between the saved answer, judge request and ordered checks. Repeating the same request for the same result returns the existing record. No model is called. The original stays unchanged even when the weights differ.

New derivations use Inputs used, Method, Calculated value in the compiler, contribution exports and Harbor adapter. Preserve the order of existing raw rubrics and private reviews. Verify pending replay packets against their recorded hashes and map judgments back to the original criterion IDs.

## Scoring contracts

The installed distribution, import path, Git source and commit, package, schema, scoring version and config must agree. Only the pinned 1.8.0 interpreter can issue a v2 score. Leave `STUDIO_SCORING_V2` unset for v2. Use `0` with the legacy pin. A mismatch blocks new scoring. A client may require a matching version via `X-Studio-Scoring-Version`. It cannot switch engines. Existing PR3 editions omit the channel and stay on v1. A new v2 edition carries `scoreChannel: "2"`. An incompatible draft, freeze, revision or separate calculation is refused. Reopen it in the original environment.

The unbound `/api/score` endpoint remains Add-only. For new v2 tasks `/api/compile` saves exact rubric bytes in private `compiled-rubrics.sqlite3`. The task ID, instruction hash and rubric hash select the record. `/api/score-compiled` accepts verdicts by ID. Keep the registry with the workspace when backing up. Old scorecards display their saved fields without using the registry. Guided scores describe a draft and cannot create a scorecard. Private `score_rubric` accepts an upstream v2 RubricSet plus verdicts by exact ID. The server owns polarity, importance and dimensions. Each question needs Add credit. A failed Deduct removes weight, the result floors at zero, and the raw penalty and actual mean loss are recorded separately. Unclear and error verdicts provide no Add credit and trigger no deduction. A missing verdict is invalid. The adapter does not turn an unanswered submission into a scored question.

New v2 papers with explicit criterion kinds use `paper.mixed.v2`. The private judgment identity binds the ordered criteria, polarity, checks and import mapping. A change invalidates the judgment even when the public answer can be retained. A deduction must remain a single check. A model comparison selects High Add conclusions and uses the net score. Existing implicit Add editions keep their old packets, scorer identity and snapshots. A legacy edition that lost private criteria is read-only.

Completed outputs retain their saved scores. Pair, single and Paper Harbor replays bind pending judgments to their private scoring contract. A pending reply from another channel must wait for its original environment. The [report and regrade tools](../INSTALL.md#validate-private-reports-and-plan-a-regrade) keep the original job intact. The native upstream report command does not enforce Studio’s checks. Comparisons and new retest links require compatible scorecards. V1 historical cards lack explicit weights, so comparison checks their saved possible points and criterion mappings. Never infer an exact historical weight table from those totals.

## Acceptance and rollback

Run the [offline paired matrix](../tests/scoring_v2/README.md) with both optional clean checkouts. Require `adapterPassed`, identical original archive bytes after the candidate and rollback, independent calculations, and successful consumption of the original pending reply on v1. Require `--require-ready` to pass before upgrading. Before any operational rollout, stop writes and preserve a verified workspace backup with its artifacts and original environment. Restore the matching backup into a separate location for rollback. Inspect v2 test data separately. Never resume a v2 draft or regrade a v2 snapshot in a pre-PR4 writer, which lacks the channel guard.

Run the usual offline checks in [INSTALL.md](../INSTALL.md), including the paper browser walkthrough. Run the following PR3 recovery check with the legacy 1.7.3 interpreter and a separate trusted, unmodified Studio checkout at `0dc6961c` as the baseline.

```sh
python -B tests/paper_rollback.py --baseline /path/to/pre-PR3-checkout
```

- `tests/backend_paper_provenance.py` covers read-only legacy display, changed weights, idempotency, corruption, clock changes, concurrent reads, failed and concurrent freezes, version rejection and solver isolation. The comparison, R feedback, Harbor, contribution and upgrade tests cover the other score paths and historical criterion order.
- `tests/paper_smoke.cjs` checks cancellation, confirmation, reload, narrow screens and public export using the disposable browser fixture.
- `tests/paper_rollback.py` uses temporary data in fresh processes. Check the 87.5% original and the separate 75% calculation after reopening a copy with the old build and returning to PR3. Check the original backup independently. Each writer uses its own criterion order. The old build still computes its own display and cannot show PR3 provenance. Its R feedback viewer may reject the new rubric order.

For an operational rollback, retain a complete pre-upgrade backup and a separate PR3 backup. Restore the earlier build and pinned environment against a separate copy of the earlier backup. Do not share a database between builds, drop the score table or treat an old build's calculated display as proof of the original score.
