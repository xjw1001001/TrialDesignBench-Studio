# Studio scoring compatibility tests

Run these tests from a separate checkout of Studio after #17. The normal environment stays on TrialDesignBench 1.7.3. The 1.8.0 environment is for tests only. Do not point a running Studio at that environment or at a test database.

## Reproduce

Use Python 3.12 or 3.13, Git and Node 22. Install the two pins into distinct virtual environments outside the checkout. The installation step needs network access. The matrix uses synthetic workspaces, fake model responses, stub R output and simulated Harbor artifacts. It has no paid steps.

```powershell
$lab = Join-Path ([IO.Path]::GetTempPath()) ("studio-score-" + [guid]::NewGuid())
python -m venv "$lab\v1"
python -m venv "$lab\v2"
$v1 = "$lab\v1\Scripts\python.exe"
$v2 = "$lab\v2\Scripts\python.exe"
& $v1 -m pip install -r requirements-dev.txt
& $v2 -m pip install -r tests/scoring_v2/requirements-candidate.txt
npm.cmd ci --no-audit --no-fund
& $v1 -I -B tests/scoring_v2/run.py --v2-python $v2
```

On Linux or macOS use the corresponding `bin/python` interpreters and `npm ci`. Each Python worker checks the imported package, installed distribution, pinned Git revision, schema and scoring version. It runs in a new interpreter with a disposable data directory and no inherited model environment variables. Python workers reject network connections, server startup and subprocess launches. The Windows asyncio socket pair is allowed. The Node test imports the production comparison and Guided functions and receives the synthetic intake on stdin.

The runner sets `STUDIO_SCORING_V2=1` only inside each candidate worker. Leave the flag unset in your normal shell. The separate CI job also checks the opt-in API and scorecard persistence with temporary data. The normal Studio test suite still targets 1.7.3.

The default run generates a manifest-only legacy example in its own scratch directory. For a real pre-PR3 writer, add `--legacy-studio PATH` with a trusted, clean Studio checkout at `0dc6961c5d28133dcd254dad33b16ee18875459b`. Add `--pr3-studio PATH` with a second clean checkout at `124491a6f6703661f5578fcb00485bccddc6d1cb` to check the old reader after rollback. These options execute trusted checkout code in the 1.7.3 environment. No argument accepts an existing workspace database.

## Read the result

- Normal exit 0 with `adapterPassed: true` means the tested adapter assertions passed. Check `candidateRestartIdentical`, `rollback`, and both database hashes. A passing adapter can still have `ready: false`.
- With `--require-ready`, a completed matrix with known blockers exits 2 and still emits the JSON report. A traceback means the test did not finish. Do not treat an incomplete run as evidence of compatibility.
- Treat any `blockers` as reasons to keep 1.7.3 as default. `v2.report` records the native reporter's behavior, including unsafe aggregates. `v2.reportGuard` tests the supported Studio entry point against both valid and invalid batches. Never update expected hashes automatically.

## Private preview and verified reports

In the isolated 1.8.0 shell set `STUDIO_SCORING_V2=1`. Run `python -I -B scripts/preview_scoring.py` and repeat with `--all-add`. Changing polarity keeps the public task and IDs stable but changes the private rubric hash. Custom verdicts require the hash from `--list-ids` and one `--verdict ID=VALUE` for every listed ID.

For new private reports record the grading policy, task, exact artifact hashes and expected trial roster at production time with `backend.report_validation`. Keep the manifest digest in a separate trusted record. Use `python -I -B scripts/check_scoring_report.py SOURCE --manifest PRIVATE_JSON --manifest-sha256 TRUSTED_SHA256`. Do not derive trust from a digest supplied alongside an untrusted upload. Old grades without verifiable policy metadata remain readable as historical artifacts. They cannot be enrolled by guessing weights. Direct upstream `tdb report` lacks these Studio checks.

## Coverage

| File | Scope |
| --- | --- |
| `run.py` | Real paired installs, 64 Studio Add verdict combinations per release, candidate restart, report assembly and promotion check |
| `history.py` | Frozen paper, original receipts and rubric, separate calculation, draft, legacy record, corrupted snapshot, model comparisons, R feedback, pending and completed replays, rollback |
| `../backend_paper_mixed.py` | Real v2 mixed Paper flow with fictional replies, penalty, screen, a polarity change that invalidates the grade, a separate result and read-only recovery |
| `arithmetic.py` | 4,096 native Add and Deduct combinations per release, verdicts, unanswered items, score floor, signed display weights, invalid configuration weights, dimensions, reward and schema |
| `intake.py` | Public instruction and solver payload, private rubric bytes, criterion mapping, import, judge packet and local contribution checks |
| `studio_reports.ts` | Actual Guided handoff from Python intake, grouping, direct comparison, agreement and feedback on synthetic scorecards |
| `reporting.py` | Upstream report with real v1/v2 grades, missing versions, mismatched schema marker and weights, network-canary dry run and FakeJudge calibration |

The original v1 paper retains 87.5% and a separate 75% calculation. The test also creates an independent v2 paper with those same numeric values. Each calculation is bound to its own edition, policy and source hash. Only test processes vary the High weight. Reopening an edition must never invoke scoring. A pending v1 reply must remain usable with the original packet after rollback.

For mixed arithmetic, the trusted rubric sets Add and Deduct polarity. The 4,096 six-verdict combinations check raw credit, penalty, floor, mean loss and counts against independent arithmetic and the native scorer. Public previews remain Add-only. A scorer preview is independent of upstream judge and reward handling. For example, a Deduct error incurs no arithmetic deduction but the upstream task reward is zero. An unanswered upstream response fails Add and passes Deduct. The internal adapter rejects missing verdict IDs.
