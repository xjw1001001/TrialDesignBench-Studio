# Calibration Development & Review

Open **Develop calibration** on an approved question or in Critic Agent. **Evaluation lab → Calibrate judges** also opens the authoring workspace at `/judge-calibration`. Local suggestions work offline. An optional Critic request uses Studio's existing preview and explicit confirmation. Studio treats R as text and leaves ordinary scorecards unchanged. The upstream CLI owns judge execution.

## Run in a disposable workspace

Use Studio's default pinned TDB 1.8.0 environment for both the server and the CLI. See [installation and rollback](../INSTALL.md). In the separate 1.7.3 environment the entry points are hidden and calibration requests return HTTP 409 before touching the review store. The calibration workflow never imports into scorecards or recalculates frozen grades. Keep the original database, receipts and any separate recomputations when switching versions.

For a rehearsal, use PowerShell with Python 3.12 and Node 22 from the repository root. If the pinned environment and build already exist, start at the data directory step. Use a fresh directory for a separate rehearsal.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm ci
npm run build

$env:STUDIO_DATA_DIR = (New-Item -ItemType Directory -Force .local/calibration-demo).FullName
if (!(Test-Path "$env:STUDIO_DATA_DIR/studio.sqlite3")) {
  .\.venv\Scripts\python.exe -c "from backend.app import WorkspaceStore,data_dir; from scripts.dev import synthetic_workspace; WorkspaceStore(data_dir()/'studio.sqlite3',synthetic_workspace).read()"
}
.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8786
```

Open [the local workspace](http://127.0.0.1:8786/judge-calibration). The dedicated `judge-calibration.sqlite3` lives under the selected storage directory. Back up the database and private links separately. Anyone with a link can act in that role. The coordinator sees all three links at creation only. The server stores their hashes. No access recovery, account authentication or legal digital signatures are provided. Never expose the server to a network or treat local aliases as proof of reviewer independence. Use only public or synthetic material.

## Develop from an approved question

1. Try [VISIT-01](http://127.0.0.1:8786/judge-calibration#develop?project=synthetic-workshop&decision=window&question=q-window&revision=1) in the fictional workshop above. In your local Studio workspace, open a saved approved question, the Guided approval step or its Critic dialog. Save any critique and wait for Studio to finish saving first. Choose the split and click **Generate answers**. This reserves the family and normalized question in that split before generating suggestions, even if you discard the draft.
2. Inspect the approved rule, source passages, rubric and reference. Suggested citations use word and number overlap. Check them and annotate each criterion with its evidence basis, permitted assumptions and tolerances. Without a saved reference the rule is a starting draft. For derivations the editor understands explicit Inputs used, Method, Result and R code headings and fenced R. Complete missing fields by hand and verify the computation independently.
3. Compare each replacement with its reference field. Local rules propose omissions, boundary changes, adjacent numbers and some method or R substitutions. Check whether a claimed equivalence holds and whether a single semantic change was made. Edit the text, target criterion and private rationale, duplicate or remove the suggestion and preview the complete answer. Regeneration preserves edited variants. Unfrozen author edits live only in this tab.
4. **Critic Agent** offers saved test answers for matching question and rubric versions, including active cases from a matching locked Guided round. Choose individual suggestions. For a derivation select one prose field and trim the suggestion to that field. Original votes, expected outcomes and review notes stay out of the suggestions. **Ask Critic Agent** previews the prompt, kind, decision rule, excerpts and criteria. Confirming can send those fields to the configured provider. Never send restricted material. The private reference and draft replacements are excluded.
5. The server checks independent approval, submitted content and exact quotations at load and freeze. Changed questions or rubrics need fresh approval and a new import. The calibration editor writes only to its own edition store. Practice templates and optional JSON imports are separate from linked approvals. See [the examples](../backend/judge_calibration/examples.json) for the optional import format.

## Generate and check local variants

In Critic Agent, open **Test answers → Generate local variants**. Inspect the private working reference and the proposed replacement. **Edit as test answer** copies the full synthetic response into a draft. Pick a diagnostic hypothesis before adding it. The existing Critic diagnostic looks only at Add criteria. The hypothesis and rationale never populate calibration ballots. Save the critique to reuse an edited response. For a structured derivation, calibration can recover one changed field if the other three still match. When two fields differ, review the reference instead of importing the whole response as a method.

In Calibration Development, **Regenerate local answers** applies the same rules to the current reference and source. Check each candidate before freezing. Regeneration keeps edited variants. Generated references are editable drafts. The two fictional three-date safety examples can start from explicit dates, study notes and the recording rule when no saved answer is available. Verify the listing obligation in the [SAP, §6.5.2, p.28](https://cdn.clinicaltrials.gov/large-docs/43/NCT03430843/SAP_001.pdf#page=28) because the brief Studio excerpts omit that sentence.

| Contrast | Review question |
| --- | --- |
| Same number with a different method | Would the earlier and later cutoff disagree at a different onset date? Is a fraction inferred from counts being presented as a design assumption? |
| R and explanation disagree | Does the script reverse eligibility or the direction of a ratio while the written answer stays unchanged? Check whether the rubric covers the discrepancy. |
| Equivalent calculation | Are the intersection of two limits and their minimum interchangeable for these complete scalar dates? Is the denominator positive for a complementary fraction? |
| Penalty boundary | Compare the unmodified reference with an affirmative claim, a denial and a quoted correction. Only an existing Deduct may be targeted as a penalty. Exploratory examples leave the rubric untouched. |

The generator recognizes limited English wording and simple R statements as text. It never runs R. Unsupported scripts or ambiguous evidence may yield only generic suggestions. Do not infer a failure solely from a small change to an approximate number. A different result on a counterfactual day is an author check and does not change the patient in the submitted question.

The [dev regression fixture](../tests/fixtures/rationale302.ts) covers 24 original edits across the two Studio scenarios and public P-002, P-005 and P-008. Expected strings describe transformations only. Both Studio approvals are examples, and the upstream items have no Deduct. The three public prompts are test inputs, separate from approved Studio decisions. Keep the related TEAE examples in the same family. These cases supply no human labels, holdout evidence or estimates of judge performance.

## Verify independence before a pilot

The coordinator checks each person's identity and role separately outside Studio. Confirm that the two reviewers are distinct from one another and the author, have the needed expertise and have no disqualifying conflicts or prior exposure to the cases, draft labels or judge output. Replace a conflicted reviewer. Keep a dated record of these checks and the alias mapping privately, outside the ZIP.

Give each person only their own link in a separate trusted browser profile on the local machine. Do not share the coordinator session. Confirm that each person worked alone until both ballots locked and personally inspected the final edition before signing. A local user can still open the general Studio author interface. These links separate the review screens within a trusted pilot. They cannot authenticate a person or enforce independence on a shared computer.

## Freeze and review

1. Confirm the edition and split. Questions under one Studio trial decision share a family across revisions. The first reservation fixes the split. Custom family imports and practice templates declare their own split and are checked against reservations at freeze. Keep all cases seen during development out of a real holdout.
2. Choose the split before augmentation. One edition contains one question, its reference answer and one to nineteen replacements. Each replacement changes a single field of the reference. Check the semantic change manually. The server blocks cross-split reuse of a family ID and normalized prompts including numeric substitutions within this database. Check paraphrases, related trial decisions, training overlap and previous exposure manually. Both shipped families are public, including the simulated holdout. Do not use them to estimate generalization.
3. Inspect the evidence and every difference. Check numerical solutions independently in a trusted environment. Treat R as inert text. Verify the scope and choose two independent aliases distinct from the author. Freeze the edition. Save all three links before reloading. Use separate trusted local browser profiles for the reviewers. The URLs contain secret fragments. Keep them out of tickets, logs and screenshots.
4. Reviewers see one neutral case at a time. Save drafts privately or lock each decision with a rationale. Add passes when satisfied. Deduct passes when the specific error is absent. A missing requirement alone does not trigger a penalty. Selecting **Needs clarification** blocks release and returns the edition once both reviews finish. A manual return can close a round early.
5. Refresh the coordinator page after both rounds lock. Discuss differences with reviewers and record agreed resolutions. The original marks remain unchanged. If a penalty mirrors a requirement or lacks positive and negative examples, revise the cases. Both reviewers independently inspect the final rows and sign the same digest. A returned or signed edition can seed a new revision. Preserve its old link. Rubric-only revisions permit answer reuse with fresh reviews. A changed public task requires fresh answers.
6. The coordinator downloads the signed ZIP. Only `question.json`, single-question `output.json`, derivation `output.R` and `labels.json` are exported. The release includes reviewer aliases. Agreements use the verdict and criterion evidence for the release rationale. Disagreements use the explicitly recorded resolution. Both reviewers see these final texts before signing. Keep private notes out of them. Ballots, private hypotheses and link hashes stay local. Never send the ZIP to an answering model.

The experimental branch used a different approval fingerprint and copied individual comments into consensus rationales. Start fresh from the current approval for those drafts. Old prototype signatures remain available for local inspection and cannot authorize a new handoff.

## Verify the handoff

Extract one signed ZIP into an empty directory, keeping results outside it. Run the upstream CLI in the isolated environment. Use the matching split.

```powershell
.\.venv\Scripts\tdb.exe calibrate .local/set --judge fake --fake-verdict pass --repeats 3 --split dev --out .local/results
```

Select `.local/results/calibration.json` on the coordinator page. The read-only preview accepts a single edition up to 2 MiB. It checks the signed directory digest, split, TDB 1.8.0, schema and scoring v2, exact answer and criterion IDs, expected labels, rationales, repeats and native upstream counts. Each signed round has its own directory ID. A new round requires a new report even for identical inputs. Checking consistency cannot authenticate the external runner. Keep the original report separately. Studio does not persist it. An all-pass FakeJudge tests the handoff only. It supplies no evidence of judge accuracy or human agreement.

## Offline regression checks

Run from the repository root after building. Use installed Chrome on Windows, set `STUDIO_CHROME` to a Chromium executable, or use Playwright Chromium.

```powershell
$env:STUDIO_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
npm test
& $env:STUDIO_PYTHON -B -m unittest discover -s tests -p 'backend*calibration*.py' -v
node tests/judge_calibration_smoke.cjs
```

The browser check first exercises the public Studio example in a disposable workspace and stops before freezing it. It then starts a fresh fictional workspace for the two signatures, ZIP and FakeJudge checks.

The API test uses a disposable database and simulated ballots across two six-answer families. It tests both splits, the combined set and a single-edition report. With these fixtures and three all-pass repeats the expected counts are 120/144 agreement, 24/24 false acceptance, 0/120 false rejection and 0/48 unstable labels. Six missed penalties are included in the 24 false accepts. The browser exercise runs the actual ZIP download through FakeJudge and reopens the report. These test identities never represent human approval.
