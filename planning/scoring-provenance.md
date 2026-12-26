# Follow-up proposal for scoring provenance

Status: deferred. The 1.7.3 upgrade leaves the storage schema and historical results unchanged.

## Why this matters

`Workbench.freeze` records item digests and answer and grade receipt IDs. When a paper is opened, `Workbench.view` calls `grade_summary` with the installed scorer. A future scoring rule change could change the displayed mean for an already frozen paper.

## Proposed changes

- Save the score at freeze time with the item scores, criterion weights, scoring version, TDB package version and source revision when known. Bind this snapshot to the existing manifest and the exact rubric and receipt IDs.
- Keep the original snapshot immutable. Show a later recomputation separately with its own provenance. Label legacy editions with missing provenance explicitly. Never infer the historical scorer from the currently installed package.
- Agree on one dimension order for new derivation exports. The compiler currently expects inputs, method, value. The Harbor adapter uses inputs, value, method. Preserve historical order, hashes and criterion mappings when reading existing artifacts.

## Acceptance checks

1. Freeze a synthetic edition and load it with a deliberately changed weight policy. The original score remains unchanged and a separate recomputation explains the difference.
2. Open a legacy freeze without rewriting its records or triggering a model call. Verify that rollback preserves the original workspace.
3. Round-trip a derivation with shuffled criteria through compilation and a simulated replay. Verify every original criterion ID and reject mismatched judgments.
4. Keep comparison and R feedback scores separate from the ordinary grade. Exclude private scoring metadata from solver requests and public exports.
