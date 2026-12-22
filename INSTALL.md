# Run Studio locally

Studio is a shared environment for humans and agents to develop a benchmark. Start with one fictional task, grade an answer, inspect the miss and revise the task before another attempt.

## Install

Use Python 3.12, Node.js 22 with npm, and Git. Run the commands from the repository root. Initial installation downloads dependencies from the Python and npm registries and the [pinned TrialDesignBench source](https://github.com/BBSW-org/TrialDesignBench/commit/8eb1ba3e3d988e1eb93ebd2bf9f1b9cf8674f634). The workshop and automated checks need no model account, Docker, R or trial downloads.

On macOS or Linux, create the Python environment with

```bash
python3.12 -m venv .venv
. .venv/bin/activate
```

On Windows in PowerShell, use

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
```

In the activated environment, run

```shell
python -m pip install -r requirements-dev.txt
npm ci
npm run build
python scripts/dev.py --check
```

If PowerShell blocks activation, use `.\.venv\Scripts\python.exe` for each Python command and `npm.cmd` for npm. The check runs the real Python compiler and scorer against a temporary workshop and expects 87.5%. It starts no listening server.

## Review figures before pinning a protocol

In **Guided workflows**, open a study and select its protocol. If Studio flags possible figures, inspect the pages before pinning. Use **Review a figure first** or attach a matching PDF to check other pages. Captions and image detection can miss diagrams. A scanned file with no selectable text still needs OCR.

Zoom in and compare the extracted text with the original. Enter the visible figure text manually or preview one page for the author model. Each confirmed transcription sends that page as a JPEG and uses one model request, separate from the six solver calls. Check permission to share the whole page before sending. Compare labels, decimals and arrowheads with the PDF. Editing a draft clears its checkmark. Only checked text is pinned, and old checkpoints stay tied to the earlier pages.

Review the included pages in **Reviewed figure text** before comparing runs. The Skill and API solvers use the same frozen page strings. The API workflow retrieves a subset of those pages. Keep answers, interpretations and scoring instructions out of transcriptions. A changed transcription requires a new copy of the study and a new evaluation.

For ChatGPT plan solvers, Studio allows up to five minutes for an active response stream. A silent connection still times out after 90 seconds without data. There are no automatic retries. If a request times out, check usage and resume from the last successful checkpoint.

## Explore a disagreement first

Run `python scripts/dev.py --walkthrough` and open the [practice feedback queue](http://127.0.0.1:8767/#feedback). Two fictional agents answer the same questions. A sample reviewer and judge disagree about the explanation of the day 30 boundary. Expand **Source evidence**, compare their verdicts and decide what you would change. Use **Evaluation lab** to compare both attempts. The practice service stores data separately and discards edits on shutdown.

## Try a complete synthetic case

```shell
python scripts/dev.py --demo
```

Open [the VISIT-01 workshop](http://127.0.0.1:8766/#exports/synthetic-visit). This demo creates two approved, fictional questions and a separate temporary database. It ignores API keys inherited from the shell. Stop with Ctrl+C to discard the workshop. A trial you import, a backup you download or a PDF you ask your browser to remember can leave separate copies on your computer.

1. Keep both decisions selected and choose **Build & test task**. In **Agent view** check the two public questions and the source. Give an agent only the public instructions.
2. Open **Test rubric**. Under **Manual scoring**, use fictional answers such as “Yes” for the first question and “Day 29, because both dates are one day from day 28 and ties go to the later day” for the second.
3. Mark the first question's **High** criterion Pass and its **Low** criterion Fail. “Yes” gives the right conclusion but omits the boundary explanation. Mark both criteria on the second question Pass. **Score & save** should report 75% and 100%, with a mean of 87.5%. These marks illustrate the arithmetic and are not measured model performance.
4. Inspect the missed criterion and the saved evidence. Decide whether the answer omitted a requested detail or the prompt needs clarification. To change the task, open **Visit eligibility** in **Decision library**, create a revision, make a targeted edit and submit it. Use a different local reviewer profile to inspect the differences and approve the revision before rebuilding. These profiles simulate roles on one computer.
5. After a public prompt change, collect a new answer. If only the rubric changes, an answer saved through **AI run** can be graded again against the unchanged public task. Manually pasted answers do not qualify for automatic human–judge pairing.

For the synthetic input alone, `python scripts/dev.py --print-demo` prints the generated workspace JSON to stdout. It does not read a saved workspace. The workshop uses real compilation and rubric scoring. It does not execute generated R code or run a Harbor evaluation.

## Keep your work

```shell
python scripts/dev.py
```

Open [the persistent local workspace](http://127.0.0.1:8765/). Set `STUDIO_DATA_DIR` before starting to choose a private data folder outside the repository. Without an override Studio uses the user's local application data directory on Windows, or `~/.local/share/TrialDesignBenchStudio` on macOS and Linux. To change the loopback port, add `--port 8770`. Use one server process per workspace.

- The public checkout includes example study notes. It omits third-party PDFs and full-text caches. Building a source-backed example requires its original text. For a self-contained trial choose **Trial library → Add trial** and upload a permitted public document or paste a complete synthetic source. The portable workshop is ready to build as shipped.
- Keep private rubrics, saved workspaces, model responses and reports out of the repository. Use public documents and synthetic cases only. Run the service on a trusted personal computer.
- Live model calls are optional. Review the content, endpoint and account in the preview before explicitly sending a request. Answering can include the entire source document.
- Rebuild with `npm run build` after frontend changes. Restart the server for Python changes. Save local work before restarting, as model sessions can require sign-in again.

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

In **Trial library**, open **Public source catalog** to find papers by DOI, NCT number or title. A paper can share a trial with other papers. Choose **Add trial** to prefill its metadata and supply a permitted source.

## Check the guided workflows

Rebuild the frontend and restart the Studio backend after updating both. The host imports the authoring package directly from this checkout. To use it separately, install the local package and run its offline tests.

```shell
python -m pip install ./packages/tdb_assist
python -B -m unittest discover -s packages/tdb_assist/tests
```

After a build, run `python -B tests/serve_guided_fixture.py` and, in another terminal, `node tests/guided_smoke.cjs` with Playwright and Chrome installed. The test uses a synthetic protocol, temporary SQLite storage, mock model responses and local downloads. It checks draft trials, the four QA checkpoints, pause and resume, revision, feedback and independent approval on the way to contribution. Restart the disposable server and run `node tests/guided_stress_smoke.cjs` to verify locked cases, local TDB scoring, manual ratings and revision retests. Set `QA_SHOTS` for optional screenshots of the first test. No HF credentials are needed.

The public source PDFs live outside version control. Prepare the public collection as above or supply the matching protocol through the picker. See [Contribute](src/contribute/README.md) for optional server-side HF settings. Leave them unset to keep direct publishing disabled.

## Draft a study set with AI

Start the local server and open [Generate a question set](http://127.0.0.1:8765/#workflow?mode=set). Configure an authoring model under **AI settings**. In an existing installation, restart Studio after updating the code. Follow the [English](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/en.html#set/1) or [Chinese](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/zh.html#set/1) guide.

Choose a maximum for each design element and pin the study protocol. Each confirmed batch requests up to six drafts from the same page range. If the model cannot accept the full document, narrow the range. Review the page text and destination before sending. A response with insufficient evidence can leave some or all categories empty. Continue from **Saved question sets** after a pause. No automatic uploads or approvals take place.

## Compare a solving skill in Harbor

Install the [private WSL runtime](scripts/harbor_pair/README.md#set-up-the-studio-runtime-on-windows) once, then build Studio and restart the server. With Studio's Python environment active, run `python -B tests/harbor_live.py` for an optional end-to-end check. It starts two local Docker containers and uses fictional answer and grading files. Expect two execution passes and unequal rubric scores. The ordinary unit tests need no Docker.

1. Open **Evaluation lab → Harbor · Compare skills**. Select a peer-approved question with a pinned protocol, verified evidence and Add criteria. Enter the solver and judge settings for your records. Preview the complete public task and the [solving skill](solver-skills/trial-design-reproduction/SKILL.md). Check the public text for private information before starting.
2. Start the pair when both solvers are ready. Confirm both answers within 15 minutes of packet release. Only the treatment receives the skill injected by Harbor.
   - For a matched ChatGPT run, connect your plan in **AI settings** and use the exact answering model ID as the solver label. Reserve eight answer calls if you also want the six-step comparison. During **Collect answers**, preview and confirm each full-document call separately. Submit the original results in the same server session. Studio checks both requests, answers and model IDs against the recent call receipts.
   - For external solvers, match their settings, context allowances and time budgets. Give each fresh session only its own JSON packet. Import each reply with its original `requestHash`, full `output` object and `code` string. Files selected but not submitted stay in the browser tab.
3. Follow the saved attempt through R replay. Each script must run twice and produce identical nonempty output. Inspect stdout and both scripts. An execution pass alone says nothing about numerical correctness. If either trial fails, inspect the error and start a fresh pair.
4. Hand each shuffled private packet to a separate authorized judge session. Keep it away from solvers and public repositories. Import the ordered verdicts, exact quotes and rationales. Studio checks both packet identities and uses the upstream TDB Add scorer. This scoring step runs locally.
5. Follow **Review in Feedback loop**. Compare the two verdicts and answer excerpts for each criterion, inspect the protocol evidence and leave a note for either or both arms. **Review question** returns to the source workflow. **New attempt** uses a new run ID and keeps the old scores, source version and notes.

Return to a saved checkpoint through [Harbor comparison history](http://127.0.0.1:8765/#harbor). Leaving the tab does not pause the answer deadline. External solver settings are self-reported. Repeat across independent sessions and several questions before drawing conclusions. Keep the workspace, its sibling `harbor/` directory, runner jobs, downloads and private grade files out of Git and HF.

## Run the API-only solver

The [standalone package](packages/tdb-solver/README.md) also runs in **Evaluation lab → API-only solver**. In Studio's **AI settings**, connect your ChatGPT plan or a direct API provider, select the answering model and allow six calls. To compare workflows, choose the same model used for both Harbor arms. To practice, pick a pinned protocol and enter a public question.

Check the model, endpoint and selected connection before confirming each request. With **Using ChatGPT plan** displayed, each call uses your plan or available credits. If you switch accounts, providers or models, reopen the solver and review the new settings before sending another request.

To add a third result, open a scored Harbor comparison and select **Add API-only solver**. Download **Public solver input** to use the Web Client or answer directly inside Studio. Resume from the matching private checkpoint to avoid duplicate calls. When no model connection is available, a completed external checkpoint can still be imported using the original model ID.

Confirm replay of the new submission. Studio verifies the original task, protocol, scoring criteria and image. It submits only the new files to a single skill-free Harbor trial. Give the private packet to an independent judge, import the ordered verdicts and choose **Score and save**. **Open three-way feedback** shows the saved scores, per-criterion differences, replay output and notes. Grade and execution reward stay separate. Keep the original workspace and both adjacent directories `harbor/` and `harbor-single/` together when backing up privately.

In three-way feedback, check the requested and recorded model IDs for all eight calls. A match covers the model only. Each single-call solver reads the full protocol, while the six-step solver ranks pages locally and sends excerpts. Token totals include all six stages. Imported checkpoints report their own usage and model IDs. Missing receipts leave identity unverified.

## Import private progress

Use **Trial library → Import progress** in the intended project. First add the matching trial by DOI or identifier. Select versioned intake submission JSON files and any matching review files together. A review can be added later if its exact submission is already present. Check the preview before confirming. Duplicate versions are skipped. Imported reviews remain historical feedback and never grant local approval. Local backups can include private notes.

The public website is a fixed snapshot served from `docs/`. To regenerate the gallery data and upstream license, run the preparation command with `--pages` and omit `--apply`. This reads only the public inputs. Keep workspace exports, backups, full-text caches and source PDFs out of the published directory.

## Verify changes

```shell
npm test
npm run build
python -B -m unittest discover -s tests -p "backend*.py"
npm test --prefix packages/tdb-solver
node tests/figure_review_smoke.cjs
node packages/tdb-solver/tests/figure_review_smoke.cjs
python -B scripts/dev.py --check
```

GitHub Actions also runs `node tests/feedback_smoke.cjs` and `node tests/lab_smoke.cjs` with Chrome installed. They exercise a complete review and retest, compare paired ratings, and check desktop and mobile layouts using only synthetic data. Other browser scripts can require a local source document. If a native build fails, confirm that the Python interpreter used to launch Studio is the one that installed `requirements-dev.txt`.
