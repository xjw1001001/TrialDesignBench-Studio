# Install and run TrialDesignBench Studio

Start with the interactive guides in [English](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en) or [中文](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh) on GitHub Pages. These examples use simulated results. To work with your own protocol, build Studio once and start its local server.

| Goal | Command after installation | Storage |
| --- | --- | --- |
| [Practice a full study](#practice-a-full-study) with simulated models | `python -B tests/serve_paper_fixture.py` | Temporary, port 8940 |
| [Keep your work](#keep-your-work) and optionally connect a model | `python scripts/dev.py` | Persistent, port 8765 |
| Check the compiler and scoring offline | `python scripts/dev.py --check` | Temporary, no server |

## Install

Use Git, Python 3.12 and Node.js 22.x (22.13.0 or newer) with npm. Run from a terminal on a trusted computer. Installation downloads npm and Python dependencies, including the [pinned TrialDesignBench 1.8.0 compiler and scorer](https://github.com/BBSW-org/TrialDesignBench/commit/1e44f0a024c29d842b143dec7ae5442df983d52f). Leave `STUDIO_SCORING_V2` unset for the default scoring v2 environment. If upgrading, [back up your workspace](#storage-backups-and-updates) and keep [1.7.3 in a separate environment](#scoring-versions-and-rollback). The study exercise needs no model credentials, R, Docker or trial downloads.

### macOS and Linux

```bash
git clone https://github.com/xjw1001001/TrialDesignBench-Studio.git
cd TrialDesignBench-Studio
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-dev.txt
npm ci
npm run build
python scripts/dev.py --check
```

### Windows PowerShell

```powershell
git clone https://github.com/xjw1001001/TrialDesignBench-Studio.git
Set-Location TrialDesignBench-Studio
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
npm.cmd ci
npm.cmd run build
.\.venv\Scripts\python.exe scripts/dev.py --check
```

The check should print **Two questions, four criteria, one low-weight miss, mean 87.5%**. If the compiler is missing, verify the Python interpreter and install `requirements-dev.txt` in that environment. Installing only `requirements.txt` omits the pinned scoring dependency.

Run the remaining commands from the repository root. Activate the virtual environment in each new shell with `. .venv/bin/activate` or `.\.venv\Scripts\Activate.ps1`. On Windows you can instead keep using `.\.venv\Scripts\python.exe` for `python` and `npm.cmd` for `npm`.

## Practice a full study

```shell
python -B tests/serve_paper_fixture.py
```

Open [VISIT-01](http://127.0.0.1:8940/#workflow?mode=paper&trial=synthetic-visit) in your browser. Leave the terminal open. This disposable server runs the real Studio interface, uses scripted model responses and disables external model sign-in, contribution and Docker replay. Use only the included fictional study. Stop with Ctrl+C to discard the database. Downloaded files stay on disk.

**Review an existing set.** On a fresh practice server, follow this example to see why a rubric can need revision even when an answer is correct.

1. Select **Review existing questions** to import two questions. Select **Test questions → Preview blind answers**, inspect the two public requests, then confirm. After the answers finish, select **Grade answers → Preview grading** and confirm the two separate grading requests.
2. The average is **87.5%**. Open **My reviews** and select the day 30 question. The protocol includes day 30. The answer agrees, but one scoring criterion excludes it. Use **Check answer against sources**, confirm the preview, then **Review findings**. Record a decision explaining why to change the criterion.
3. Reopen **VISIT-01 → Test results**. Select **Suggest adjustments** and confirm. Choose both proposed changes, inspect **Review selected changes** and save them. The new version fixes the criterion and adds a question about the number of eligible days.
4. **Show changes** should report two reused answers, one answer still needed and two grades still needed. Repeat the answer and grade steps for the pending items. The simulated average becomes **100%**. Open **Finalize → Freeze candidate** and confirm to inspect the export options.

**Start from zero.** On the study page, choose **Create from study → Send request & save draft**. Inspect five draft questions, switch to **Coverage** and expand an element. Try “Add a numerical question” in the feedback box and review the proposed edit. These examples illustrate the workflow and scoring arithmetic. Scripted replies cannot measure model quality.

## Keep your work

```shell
python scripts/dev.py
```

Open [Studies](http://127.0.0.1:8765/#workflow?mode=paper). The Python process serves both the built interface and the API. Check [server health](http://127.0.0.1:8765/api/health) if the page fails to load. To choose a different port, run `python scripts/dev.py --port 8770` and use that port in local links.

Studio runs on loopback. Use **one server process per workspace**, with one worker. A second process can mark the first process’s active jobs as interrupted. Keep it on a trusted computer. All tabs on that server share the model connection, budget and local data. Display names support review exercises and provide no authentication or role isolation. Do not expose this service to a shared network or deploy a live workspace to GitHub Pages.

### Storage, backups and updates

- The default data directory is `%LOCALAPPDATA%\TrialDesignBenchStudio` on Windows or `~/.local/share/TrialDesignBenchStudio` on macOS and Linux. To use another private folder, set `STUDIO_DATA_DIR` **before starting the server**. For example, run `export STUDIO_DATA_DIR="$HOME/studio-data"` in Bash or `$env:STUDIO_DATA_DIR = Join-Path $HOME 'studio-data'` in PowerShell. Changing the path opens a separate workspace. Changing only the port still uses the same data.
- Wait for jobs and saves to finish, stop the server with Ctrl+C, then back up the **entire data directory** privately. `studio.sqlite3` holds versioned question sets, source text, results and the editable workspace in separate tables. A workspace JSON export alone cannot restore them all. Preserve any Harbor job directories and original PDFs separately. A PDF remembered in browser storage belongs to that browser and origin.
- Opening a frozen paper verifies the saved scores, rubric and receipts without running the current scorer. Older freezes without a saved score still show it as unavailable. **Recompute separately** requires confirmation in the matching scoring environment and preserves the original.
- To check a backup, point `STUDIO_DATA_DIR` at a separate restored copy, start Studio and verify the version history. To upgrade an unmodified checkout after backing up, run `git pull --ff-only`, repeat the dependency installation, build and check commands, restart the server and reload the page. Reconnect any session-only model credentials.
- If you still see the older dashboard, check the port, restart the updated Python process and reload after a fresh web build. The study workspace is enabled by default. `STUDIO_PAPERS=0` explicitly disables it.

### Scoring versions and rollback

Use a fresh virtual environment for 1.8.0. Keep the original Git installation metadata so Studio can verify the scorer. For a legacy draft, pending replay or separate v1 calculation, open a new terminal and install [1.7.3](https://github.com/BBSW-org/TrialDesignBench/commit/9363ac36aadb6b91d6eecedf87c7194797f3c4e2) separately. Run the offline check after building the interface.

```bash
python3.12 -m venv "$HOME/tdb-studio-v1"
"$HOME/tdb-studio-v1/bin/python" -m pip install -r tests/scoring_v2/requirements-legacy.txt
export STUDIO_SCORING_V2=0
"$HOME/tdb-studio-v1/bin/python" scripts/dev.py --check
```

In PowerShell use `py -3.12 -m venv "$HOME\tdb-studio-v1"`, invoke Python with `& "$HOME\tdb-studio-v1\Scripts\python.exe"` and set `$env:STUDIO_SCORING_V2 = '0'` in that shell.

For [rollback](planning/scoring-provenance.md), set `STUDIO_DATA_DIR` to a separate restored copy of the matching pre-upgrade backup before starting a server. Keep the v2 workspace intact. Never let an older writer update it. Use a fresh shell with the default environment to return to v2.

## Connect a model

Skip this section for the simulated study. For live work, open [AI settings](http://127.0.0.1:8765/#ai) on the persistent server and choose one connection.

| Connection | Setup |
| --- | --- |
| ChatGPT plan | At `127.0.0.1`, select **Continue with ChatGPT**. Choose an eligible account and workspace, approve usage and verify **Using ChatGPT plan**. Sign-in tokens stay in server memory. A local registration record persists. A failed plan call does not switch to API billing. |
| OpenAI API | Enter a temporary API key in **AI settings** or set `OPENAI_API_KEY` in the server environment for the official Responses endpoint. The UI key expires on clearing it or stopping the process. API charges may apply. |
| OpenAI-compatible service | Before startup set `STUDIO_AI_BASE_URL` to the provider's API base, `STUDIO_AI_MODEL` to a supported ID and `STUDIO_AI_API_KEY` if needed. Use HTTPS or loopback HTTP. The provider must support Chat Completions and strict JSON schemas. |

Choose models for authoring, answering and judging. Select **Apply settings**. For API connections, the server also accepts `STUDIO_AI_AUTHOR_MODEL`, `STUDIO_AI_ANSWER_MODEL` and `STUDIO_AI_JUDGE_MODEL`. Keep secrets outside the repository.

**Budget before sending.** The default limit is **8 calls per server session**. Set a total from 0 to 100 under **Call limit per server session**. Zero pauses calls. Failed attempts count. Drafting five questions in one call, answering each and grading each takes **11 calls** in total. A revision proposal or design map takes another call each. Inspect the preview for the exact batch size, destination, selected model and outgoing content. Confirmation covers every listed request. After a timeout or interruption, check **History** and provider usage before retrying.

## Work with a study

### Choose the sources

1. In **Studies**, switch to an existing study or choose **Add study**. Enter a trial identifier and upload a permitted PDF, TXT or Markdown document, or paste synthetic protocol text. The public checkout contains study notes. Original third-party PDFs and full-text caches are excluded.
2. Verify the study and document version. Choose **Use indexed protocol**, **Use bundled protocol** or attach the matching protocol PDF. Check extraction quality, then pin the protocol. Wait for the save to complete.
3. Under **Source settings**, optionally attach the statistical analysis plan (SAP) as a PDF. The initial study draft uses the protocol. Authoring tools such as revision proposals can read the attached SAP. Blind answering defaults to protocol only. Review the SAP permission for each question in **Sources**, particularly if its answer depends on SAP details.

### Draft, review and retest

1. Choose **Create from study** for a new, empty question set. The first request asks for one question per supported design element using the protocol, without sending other sets. Leave the initiating tab open to save the draft automatically. For different targets cancel the preview and choose **Customize targets**. A batch requests up to six drafts. You can also **Add manually**.
2. Choose **Review existing questions** to resume a saved set or import library questions. Recent studies favor the latest full set over a one-question review. **History** opens earlier versions. **Import original questions** starts a separate set.
3. In **Question set**, use **List** for individual prompts or **Coverage** for the whole edition. Expand an element and a topic to inspect a passage and matching rubric. **Asked**, **Unasked** and **Check** are suggestions based on English text patterns and cited design map entries. Verify omissions against the protocol. **Unasked only** narrows the list. **+ Feedback** adds a request to the editable feedback box. The optional **Design map** can request a separate analysis.
4. Write overall feedback and select **Propose changes**. Review differences and sources. Save only the changes you want in a new version.
5. **Test questions** sends one public task per blind answer, with the permitted source text. After answers are recorded, **Grade answers** uses separate requests with the prompt, answer, inert code and scoring criteria. Studio calculates weighted scores locally. Separate contexts limit disclosure. Using the same model can still produce correlated errors, so inspect the evidence and consider a different judge.
6. Resolve findings under **My reviews**. In **Test results**, ask for adjustments, select suggestions, review the differences and retest. A rubric-only correction can reuse a matching answer and require a new grade. A changed prompt or visible document requires a new answer. Changed model settings can also invalidate reuse.
7. **Finalize** requires graded, scored questions with no unresolved findings. Freezing saves a local candidate for review. Peer approval and publication remain separate. **Export files** separates the public question manifest from the private review record. The manifest references source identifiers. Supply permitted source files separately and keep the review record private.

### Compare two strong models

From **Test results**, select **Compare models**. Choose one question and one or two decisive High criteria. Pick two different model IDs offered by the same connected provider. ChatGPT uses the account catalog. For an API endpoint use the exact model IDs the provider returns, including the judge ID. If a call reports a different ID, Studio stops that comparison batch. Review **History** and correct the connection or the unanswered slot before retrying. A different ID alone cannot establish that two models are independent.

Select **Lock comparison**, inspect both outgoing prompts, then confirm the two calls. The two public requests have the same permitted source scope as an ordinary blind answer. Inspect the grading preview and confirm a second batch of two independent calls. Each grade sees the same rubric and only one submission. Key flags and the other response stay private. The first completed answer for a slot is fixed. Interrupted batches resume only missing work. You can change unanswered slots. Once an answer is recorded the keys stay fixed for that version.

Review the overall score, key outcomes and reasons. A score of at least 90% for both models with every key passed is a suggestion to review difficulty. A shared miss warrants checking the evidence and judging. **Save note** records your decision locally. **Add to feedback** appends a summary to the editable feedback draft without sending a request. No comparison is required to freeze a candidate. Earlier results remain in **History** under their original version.

## Review figures before pinning a protocol

Check figures, tables and missing pages against the original. Scans without selectable text need OCR. Use **Review a figure first** when available. Enter visible text yourself or preview a page for transcription. Each confirmed transcription sends a JPEG of the page to the author model and uses one request. Check permission first, verify labels, numbers and arrows, and mark only verified transcriptions as checked.

The pinned text includes checked transcriptions. Keep private answers and scoring instructions out of them. A changed transcription requires a new copy of the study and a new evaluation. The protocol and SAP previews are text based.

## Optional workflows

Use **Search** (Ctrl+K) for **Guided workflows** or **Evaluation lab**. The following links assume the default port.

- In 1.8.0, open **Evaluation lab → Calibrate judges** or **Develop calibration** on an approved question. Follow the [local rehearsal and private review instructions](planning/calibration-review.md). Keep the private links and `judge-calibration.sqlite3` safe. The 1.7.3 rollback environment leaves this database untouched.
- `python scripts/dev.py --demo` starts a separate [manual scoring workshop](http://127.0.0.1:8766/#exports/synthetic-visit).
- `python scripts/dev.py --walkthrough` opens practice data for the [feedback queue](http://127.0.0.1:8767/#feedback), including a disagreement between a reviewer and a simulated judge.
- Both practice servers discard their temporary databases on shutdown. For a synthetic workspace JSON example, run `python scripts/dev.py --print-demo`.

## Add the public collection

The [gallery](https://xjw1001001.github.io/TrialDesignBench-Studio/) works without installation. To add the same 18 questions to Studio, prepare a separate checkout of the [public intake snapshot](https://github.com/BBSW-org/TrialDesignBench/tree/084391c1765dfb93534a951f31ceba70b5c8279f/data/json). Keep the Python compiler dependency installed above. The checkout below supplies data only.

Run once from the Studio repository with the Python environment active. Choose new sibling directories. The scripts download the [paper index](https://huggingface.co/datasets/trialdesignbench/source) and five source PDFs for the three published submissions. Other papers link to documents on demand. Check the source terms before reusing documents.

The [source lock](scripts/public_sources.lock.json) fixes one HF dataset commit, each DOI and document type, the PDF digest and a digest of the extracted pages including blanks. A failed HF download stops the build. ClinicalTrials.gov links are retained for reading. To prepare just one DOI for an author or reviewer, use the [standalone snapshot command](packages/tdb_assist/HF_SOURCES.md).

```shell
git clone https://github.com/BBSW-org/TrialDesignBench.git ../tdb-public-input
git -C ../tdb-public-input checkout --detach 084391c1765dfb93534a951f31ceba70b5c8279f
python -m pip install pyarrow
python scripts/tdb_catalog.py --download --revision 8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b --output ../tdb-public/catalog.json
python scripts/curated_sources.py --download --output ../tdb-public/curated
node --import tsx scripts/public_progress.ts --upstream ../tdb-public-input --sources ../tdb-public --check
node --import tsx scripts/public_progress.ts --upstream ../tdb-public-input --sources ../tdb-public
npm run build
```

To audit a checkout offline without changing its files, run `python scripts/curated_sources.py --snapshot public/tdb-docs --check`. Use `--download --check` for a fresh check against HF. A new release needs a deliberate review of all file and text hashes and the matching source catalog. Never change the revision alone to make a mismatched import pass.

Save any open work. With the persistent server running on port 8765, use another terminal in the Studio repository to install the project.

```shell
node --import tsx scripts/public_progress.ts --upstream ../tdb-public-input --sources ../tdb-public --apply
```

The first install writes a private backup to `.local/` and adds an independent project. Repeating the same import preserves edits. Refresh Studio and open [TrialDesignBench · Public](http://127.0.0.1:8765/#public). Each question starts with its own draft because the public files omit reviewed decision boundaries and precise passages. Verify the source and rule before submitting. Two imported deduction criteria require human review before local scoring.

In [Study library](http://127.0.0.1:8765/#trials), open **Public source catalog** to find papers by DOI, NCT number or title. A paper can share a trial with other papers. Choose **Add trial** to prefill its metadata and supply a permitted source.

## Check the guided workflows

Use [Guided workflows](http://127.0.0.1:8765/#workflow) for detailed authoring and peer review. A frozen, protocol-only question can go to **Open guided review** when eligible. The host imports the authoring package from this checkout. To use it separately, run `python -m pip install ./packages/tdb_assist`. See [Contribute](src/contribute/README.md) for optional server-side Hugging Face settings. Leave them unset to keep direct publishing disabled.

## Draft a study set with AI

The separate [guided set builder](http://127.0.0.1:8765/#workflow?mode=set) supports a selected page range, per-element targets and individual guided drafts. Confirm each batch of up to six drafts and resume from **Saved question sets**. The [English example](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#create/1) and [中文示例](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#create/1) explain the default Studies targets and the separate Guided settings. For an entire versioned set and blind trials use [Studies](http://127.0.0.1:8765/#workflow?mode=paper).

## Optional code replay

Ordinary blind answers and rubric grading keep generated code as text. To verify execution, configure the [Harbor runtime](scripts/harbor_pair/README.md#set-up-the-studio-runtime-on-windows) on Linux or Windows with WSL and Docker, then restart Studio. Native macOS can run the text workflow. Never run model-generated code directly on the host.

In an editable set, open a protocol-only question and select **Harbor · R verification → Preview structured solver**. The separate solver request needs confirmation. Inspect its response and choose **Confirm isolated replay**. Harbor runs the script twice in a disconnected container. Replay status measures execution and reproducibility. It leaves the text trial and the question set grade unchanged.

### Revise a derivation after R execution

A passing Protocol-only derivation with nonempty verifier output offers **R feedback → Preview revision**. Confirm one call to the original solver. Inspect the exact public task, original submission and R output before sending. The solver receives no marks or key flags. Studio ignores any suggested script changes and retains the executed script. Keep the original provider available.

**Preview paired grading** prepares two independent calls, one per written answer, with the same judge, rubric and original script. Compare the changed fields and expand any criterion for reasons. The difference can include effects from the extra revision opportunity and judge variability. The experiment never replaces the original replay or the regular grade. A new experiment after editing requires a new version and a fresh replay. The full path takes four model calls including the structured solver. The R execution itself takes none.

## Compare a solving skill in Harbor

[Harbor comparisons](http://127.0.0.1:8765/#harbor) compare two solvers on an approved, protocol-backed question with verified evidence. Review both public packets and the [solving skill](solver-skills/trial-design-reproduction/SKILL.md). Only the treatment receives the skill. Confirm each answer within 15 minutes of release. A matched plan comparison needs two answering calls from the same session. External solvers can exchange JSON packets.

Inspect both isolated replays, give the shuffled private packets to separate authorized judges, import the replies, and compare criterion-level results and notes in [Feedback loop](http://127.0.0.1:8765/#feedback). Keep jobs, grade files and solver records private. An optional end-to-end replay check with fictional inputs is available via `python -B tests/harbor_live.py`.

## Validate private reports and plan a regrade

Use the 1.8.0 environment. For one Harbor job or standalone grades directory, obtain the private manifest from the grading process and its SHA-256 from an independent trusted record. Keep the manifest outside the job. Replace the uppercase arguments with your own paths and digest.

```shell
python -I -B scripts/check_scoring_report.py SOURCE --manifest PRIVATE_JSON --manifest-sha256 TRUSTED_SHA256
```

Studio checks the expected trials, version markers, weights, hashes and Harbor network canary before aggregation. A rejected batch exits with code 2 and no mean. Keep unverifiable grades as history. Do not combine scoring versions or bypass these checks with upstream `tdb report`.

To **plan only** for a trusted completed Harbor job, keep the original task bundle beside the job, rebuild the tasks separately and choose an unused output path. The command checks the public instructions and canary, then prints a private plan without starting Harbor, calling a judge or changing the source job.

```shell
python -I -B scripts/plan_regrade.py JOB --tasks REBUILT_TASKS --output NEW_OUTPUT
```

## Run the API-only solver

The [standalone solver](packages/tdb-solver/README.md) also runs in the [API-only solver](http://127.0.0.1:8765/#solver) view. Allow six confirmed model calls. To compare against a scored Harbor pair, choose **Add API-only solver**, use the same model and public task, replay the new submission and import its independent grade. **Open three-way feedback** compares execution and scoring. The six-step solver sends ranked excerpts and the single-call solvers receive the full protocol.

## Import private progress

Open [Study library](http://127.0.0.1:8765/#trials) in the intended project and choose **Import progress**. First add the matching trial by DOI or identifier. Select versioned submission JSON files and any matching reviews. Check the preview before confirming. Duplicate versions are skipped. Imported reviews remain historical feedback and do not grant local approval.

The public website is a fixed snapshot served from `docs/`. To regenerate gallery data and the upstream license, use the public collection preparation command with `--pages` and omit `--apply`. Keep private workspaces, backups, full text, source PDFs and credentials out of Git and the published directory.

## Publish the static walkthroughs

For a fork, enable **Settings → Pages → Deploy from a branch**, choose **main** and **/docs**, then save. The gallery lives at the site root. Open `workflows/` for the guide directory. The top bar switches both views between `?lang=en` and `?lang=zh`. The site remembers the language and exercise choices in session storage when available. The first visit defaults to the browser language.

Share a specific step with a URL such as `workflows/?lang=zh#review/4`, `workflows/?lang=en#compare/1` or `workflows/?lang=en#rfeedback/3`. The old `study/`, `tutorial/` and language-specific workflow pages redirect to the closest current lesson. When forking, update the repository and live test links to your own owner and repository.

Publish only the curated static files in `docs/`. Keep databases, PDFs, credentials, local answers, review records and model receipts outside that folder. The local app requires Python and private storage. Uploading its `dist/` folder to Pages cannot provide the Studio API.

After `npm ci`, use Chrome to check the gallery, navigation, deep links and exercises. Each script serves local fixtures by default. Add `--live` to each command to check a Pages deployment.

```shell
node tests/gallery_coverage_smoke.cjs
node tests/guide_hub_smoke.cjs
node tests/workflow_guides_smoke.cjs
node tests/study_guide_smoke.cjs
node tests/focused_guides_smoke.cjs
node tests/experiment_guides_smoke.cjs
```

## Verify changes

Use a disposable `STUDIO_DATA_DIR` for tests. From the activated environment in the repository root, run

```shell
npm test
npm test --prefix packages/tdb-solver
npm run build
python -B -m unittest discover -s tests -p "backend*.py"
python -B scripts/dev.py --check
```

For the authoring package tests, set `PYTHONPATH` to `packages` for the command with `PYTHONPATH=packages python -B -m unittest discover -s packages/tdb_assist/tests` in Bash. In PowerShell set `$env:PYTHONPATH = 'packages'` first, then run `python -B -m unittest discover -s packages/tdb_assist/tests`.

Run the [two-environment compatibility suite](tests/scoring_v2/README.md) to check 1.7.3 → 1.8.0 → 1.7.3 with disposable data. Verify that the original frozen scores and separate calculations survive restart and rollback, and that a pending v1 reply still works in the v1 environment. Never point these tests at an existing workspace.

Browser checks use Chrome and the Playwright dependency installed by `npm ci`. Run the two columns in separate terminals. Start a **fresh** fixture for each row and leave it untouched before starting the browser check.

| Terminal 1 | Terminal 2 |
| --- | --- |
| `python -B tests/serve_paper_fixture.py` | `node tests/paper_smoke.cjs` |
| `python -B tests/serve_paper_fixture.py --harbor` | `node tests/paper_smoke.cjs --harbor` |
| `python -B tests/serve_guided_fixture.py` | `node tests/guided_smoke.cjs` |
| `python -B tests/serve_guided_fixture.py` | `node tests/guided_stress_smoke.cjs` |

Stop each fixture with Ctrl+C. For a busy port, set the same `STUDIO_TEST_PORT` in both shells before starting. The study test checks creation, feedback, Coverage, blind answers, grading, revision, selective retesting, model comparison, freezing and guided handoff. Only the optional `--harbor` row requires a working Harbor runtime. It uses real isolated execution with simulated model replies and checks a four-day answer revised to five, paired grading and unchanged regular scores. See [Studio checks](.github/workflows/checks.yml) for continuous integration.

### R integration checks

The [R verification workflow](.github/workflows/r-verification.yml) runs on relevant pull requests and supports manual runs. The numerical job exercises the bundled checks with R and gsDesign and fails on skipped tests. The Harbor job runs `tests/harbor_live.py` and the `--harbor` browser exercise above with synthetic data and simulated model replies. It runs each submitted script twice in a disconnected container and checks the saved grades after restart or reload.

The CI image uses Ubuntu 24.04 and base R 4.3.3 on a disposable GitHub-hosted runner. It does not test Windows or WSL provisioning. For a local installation, use the [dedicated runtime](scripts/harbor_pair/README.md) and keep private job files outside the checkout.
