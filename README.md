# TrialDesignBench Studio

[中文安装与使用](README.zh-CN.md) · [Installation and deployment](INSTALL.md) · [Interactive guides](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en) · [MIT license for code](LICENSE)

**Build and review an entire clinical trial design question set in one study workspace.** Start with a protocol or a submitted set. Check coverage, propose revisions, compare blind answers with the rubric and retest only the work affected by each edit.

This is an independent, local research prototype built around [TrialDesignBench](https://github.com/BBSW-org/TrialDesignBench). It runs on one trusted computer. Use public sources you have permission to process and fictional scenarios.

## Try it in your browser

| Interactive example | English | 中文 |
| --- | --- | --- |
| Review all eight public RATIONALE-302 questions. For P-007, compare a rubric-only regrade with a prompt rewrite. | [Review a set](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#review/1) | [审阅题库](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#review/1) |
| Start from the fictional VISIT-01 protocol, add a derivation through feedback, test the new item and freeze the candidate. | [Create from study](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#create/1) | [从零出题](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#create/1) |
| Compare two blind answers to N-06, select decisive criteria and decide whether to change the question. | [Compare models](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#compare/1) | [模型对比](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#compare/1) |
| Replay R, revise a four-day answer using the output, then compare both grades. | [R feedback](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#rfeedback/1) | [R 验证与反馈](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#rfeedback/1) |

The [gallery](https://xjw1001001.github.io/TrialDesignBench-Studio/) and [guides](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en) share a language selector. Switching languages keeps the active step and your choices. The original public prompts and rubrics stay in English. The examples use simulated answers, grades and R output. They require no sign-in and cannot read your workspace. Use the guide directory to open single-question checks, Critic Agent cases, peer review and submission, skill comparisons or rating disagreements.

## Install and run locally

Use Git, Python 3.12 and Node.js 22.x (22.13 or newer). Follow the [Windows PowerShell instructions](INSTALL.md#windows-powershell) or run these commands on macOS or Linux.

```sh
git clone https://github.com/xjw1001001/TrialDesignBench-Studio.git
cd TrialDesignBench-Studio
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements-dev.txt
npm ci
npm run build
python scripts/dev.py --check
```

The offline check uses TrialDesignBench **1.8.0** by default. Expect **87.5%** on a fictional two-question case. Choose a server below and leave its terminal open.

| Goal | Command | Open |
| --- | --- | --- |
| Try Studio with simulated models and temporary storage | `python -B tests/serve_paper_fixture.py` | [VISIT-01 on port 8940](http://127.0.0.1:8940/#workflow?mode=paper&trial=synthetic-visit) · [step-by-step exercise](INSTALL.md#practice-a-full-study) |
| Keep edits and optionally use a live model | `python scripts/dev.py` | [Studies on port 8765](http://127.0.0.1:8765/#workflow?mode=paper) · [connect a provider](INSTALL.md#connect-a-model) |

**Deployment.** One Python process serves the built UI and API on loopback. Use a single process per data directory. Set `STUDIO_DATA_DIR` before startup to choose private storage. Stop with Ctrl+C before backing up the whole directory. Rebuild after frontend changes and restart after backend changes. Keep this unauthenticated service off public networks. See [backups and upgrades](INSTALL.md#storage-backups-and-updates), [optional code replay](INSTALL.md#optional-code-replay) and [publishing the walkthroughs](INSTALL.md#publish-the-static-walkthroughs).

**Scoring.** In v2 a passed Add criterion earns credit. A failed Deduct criterion subtracts its weight. Each question has a floor of zero. Opening a frozen paper preserves its original score and any separate calculations. For legacy work, [use a separate 1.7.3 environment](INSTALL.md#scoring-versions-and-rollback) with `STUDIO_SCORING_V2=0`. [Validate private reports and plan a regrade](INSTALL.md#validate-private-reports-and-plan-a-regrade) without pooling different scoring versions.

**Live AI.** In **AI settings**, connect an eligible ChatGPT plan or configure an API endpoint. Inspect each outgoing request and its source scope. An initial five-item draft plus five answers and five grades takes 11 calls, above the default session allowance of eight. Start with one question or deliberately adjust your budget. Inspect disputed scores against the source. The same model in isolated sessions can still share blind spots.

## Create or review a study question set

Open [Studies](http://127.0.0.1:8765/#workflow?mode=paper) and select a study. **Recent studies** opens the latest multi-question set in the current project, falling back to a single question, an empty draft or the study page. **My reviews** lists unresolved test findings and peer reviews. Find the study library on the Studies page. Search with Ctrl K for a study, library question or earlier workflow.

1. Choose **Create from study** to preview a first draft from the pinned protocol. Confirmation authorizes one model call and saving supported questions as an editable local draft. By default, Studio requests one question for each of five design elements. Inspect reported gaps and quotations. Use **Design map** to explore the evidence and optionally map prerequisites. **Add questions** supports custom targets in separately confirmed batches of up to six.
2. Choose **Review existing questions** to resume the latest set. If there is no saved set, this imports the original questions from one submission. **Import original questions** starts a separate set when revisions already exist. Use **Sources** to inspect pages and manage SAP access. Check document rights and contents before sending anything.
3. In **Question set**, switch between **List** and **Coverage**. Expand a design element to inspect proposed protocol topics, quotes and matching rubric checks. **Unasked only** shows candidate gaps. **+ Feedback** appends an editable suggestion without sending it. You can also write overall feedback, such as “Add derivations and split broad criteria into individual checks.” Select **Propose changes**, compare the proposals and save the edits you accept. **Show changes** compares versions.
4. Choose **Test questions**. Each answering request contains one public prompt and approved document text. Inspect the preview for accidental disclosures. Preview and confirm independent grading after the answers are saved. The grader sees the prompt, answer, inert code and checks. Weights stay local. Eight questions can take 16 calls on the first pass. Check the session allowance or start with one item.
5. In **Test results**, use **Suggest adjustments** to have the author analyze graded results. Check the selected questions and outgoing context. The author sees the private set and sources, marks and, when space permits, answer excerpts and reasons for missed checks. Choose any suggested edits, inspect the differences and save a new version. Review unresolved findings separately and record decisions. A changed prompt requires a new answer. Rubric-only changes generally reuse the answer and trigger regrading. Weight-only changes recalculate the score locally.
6. **Finalize** shows what remains before freezing a candidate. Freezing saves the result locally without approving publication. Export the public question manifest separately from the private review record. Guided handoff and Harbor R verification require protocol-only tasks. Formal contribution checks the frozen edition and original submission. The quick test never executes generated R on the host.

Studio stores versions, jobs and receipts in separate SQLite tables. Cancel stops unsent work. Check provider usage before retrying interrupted requests. Set `STUDIO_PAPERS=0` before launching to use the earlier navigation and disable the paper API while retaining saved data.

**How to interpret coverage.** The five rows count questions under their assigned elements. A single question may test multiple topics, including ones in other elements. Local English text patterns and supported protocol entries from the optional design map provide a first pass. **Asked** links a matching prompt and scoring requirement. **Check** needs review. **Unasked** means no match was detected. Verify gaps against the original document, especially for scanned pages, tables and unusual wording.

## Optional checks in Test results

These checks are private to one question and one saved version. You can finish a set without either check. Their scores stay separate from the regular blind trial, the set average and the freeze decision.

| Decision | Where to start | Additional model calls |
| --- | --- | --- |
| Can two strong models solve the decisive part? | **Test results → Compare models** | 2 answers and 2 grades |
| Does actual R output change a written derivation? | Open a Protocol-only derivation → **Harbor · R verification** | 1 structured answer, then 1 revision and 2 grades. Replay itself uses no model calls. |

**Compare models.** Select a question, two different model IDs on the connected provider and one or two existing High criteria. Lock the comparison. Preview both blind answers, then both independent grades. The same judge sees only one answer per request, with the same rubric and no model names or key flags. The first completed answers are retained. If interrupted, preview only the remaining calls. Exact model IDs matter, especially when a provider resolves aliases.

Review the key decisions alongside the full scores. If both models pass the keys and each earns at least 90%, consider a harder case. If both miss, check the evidence and grading first. Save a note or use **Add to feedback** to draft a request for the author. You control when to send it. A question with no High criteria needs a rubric review before screening. Different model IDs do not guarantee independent reasoning.

**R feedback.** [Set up Harbor](INSTALL.md#optional-code-replay) on Linux or Windows with WSL2 and Docker. Preview the structured solver and confirm the isolated replay. After a passing replay, expand **R feedback → Preview revision**. The same solver receives the public task, its prior response and the script output. Studio retains the executed R script. **Preview paired grading** sends the two written answers separately to the same judge. Inspect the changed fields and marks. The difference can reflect another attempt or grading variation as well as execution feedback. The [standalone six-call solver experiment](packages/tdb-solver/README.md#optional-r-feedback-experiment) has a separate integration API.

## Advanced workflows

The following sections cover the earlier standalone tools. Use **Ctrl K** to find them or use the links below with the local server running. For the study workspace, follow [Create or review a study question set](#create-or-review-a-study-question-set) above.

### Generate a question set with the earlier batch tool

1. Open [Guided workflows → Generate a question set](http://127.0.0.1:8765/#workflow?mode=set). Select **Add new study** or choose an existing trial, then confirm the protocol version. Set the page range and check that the extracted text contains the relevant methods.
2. Request 0–10 drafts for each design element. The four standard categories default to one each. **Others** defaults to zero and covers additional, specifically named rules. Zero skips a category. These are upper limits. When evidence is insufficient, Studio records the gap for that category and moves on. It can return no drafts.
3. Preview the selected source pages and confirm each request. Up to six drafts fit in a batch. Every new batch resends the selected page range. Existing prompts stay local unless you opt to include them for duplicate checks. The queue retains earlier batches and notes across reloads.
4. In **Review the set**, compare the number generated with each target. Set aside or restore individual drafts. **Review draft** opens the linked protocol evidence, private answer, criteria and optional Critic. A human verifies the evidence, edits the question and sends it for independent peer review. No generation step approves, publishes or uploads anything.

Keep completed benchmark materials, private answers, rubrics, evaluations and workspace snapshots out of public repositories and websites. Use only the authorized contribution channel after approval.

## Browse the public questions

Open the [read-only question gallery](https://xjw1001001.github.io/TrialDesignBench-Studio/) to explore three public submissions. Select a trial, read the source, and try a question before expanding its scoring rubric. Each question has a shareable link. The gallery contains only published material.

The [optional local collection](INSTALL.md#add-the-public-collection) adds editable drafts and a searchable source catalog. In Overview, Questions and Review queue, **By trial** expands from trial to decision to question. **Latest** lists questions by the most recent update to their decision. **By status** groups them by workflow stage. The choice carries across these views.

## Propose or review one question

Open **Guided workflows** in Studio. With the public collection installed, start from [RATIONALE-302 P-003 · Propose](http://127.0.0.1:8765/#public/workflow?trial=tdb-rationale-302&mode=propose&find=P-003) or [P-007 · Review](http://127.0.0.1:8765/#public/workflow?trial=tdb-rationale-302&mode=review&find=P-007). Use the full trial filter to see the other questions.

1. Pick a design element and an untested case, or make an independent assessment of the original question. A new proposal gets its own draft. Review preserves the original question ID.
2. Pin the protocol and verify the linked quotations. For an existing question, **Evidence & feedback** has four checkpoints. Verify evidence, assess Critic findings, try the optional rubric stress test and record feedback. Lock the expected outcomes for synthetic answers before scoring. Keep the original if the checks pass, pause or proceed to revision.
3. Edit the public question, private solution, decision rule and Add criteria. **Try this draft** previews a blind model answer and a separate grading request. For a Hard proposal, optionally expand **Strong-model screen**. Lock two distinct model IDs and one or two decisive High Add criteria. Confirm each request, switching the answer model in preview settings as prompted. Practice answers remain separate. A changed prompt or protocol needs a fresh answer. A rubric edit lets you regrade an ordinary answer. Retest locked synthetic cases and record an independent R check for calculations. Studio never runs generated R in the host process.
4. Switch to a different local reviewer. Compare both versions, verify the source, inspect the retest and check rubric coverage. Requesting changes reopens the draft. Approval closes the QA review and preserves the evidence and ratings in **Feedback loop**. Harbor comparisons are optional after approval.
5. Inspect the full question set in **Contribute**, including every unchanged original. Resolve flagged rows before submitting to HF. [Handoff and operator settings](src/contribute/README.md) cover local export, manual submission and the optional confirmed direct upload.
6. Check the receipt. A local file remains pending HF submission. A user-supplied record is matched locally. A direct upload requires a readback at the committed revision.

Use **Save & pause** at any step and wait for **Saved locally** before closing Studio. Resume in the same project. **Checkpoints** lists prior confirmations, including reopened steps. Approval uses local display names on a trusted computer. Human comments stay in **Feedback loop** with links to matching scorecards when available. Retesting is a separate action.

AI assistance is optional. Each call has its own preview and confirmation. The [standalone Python package](packages/tdb_assist/README.md) contains the prompts, response schemas, quotation checks, API adapter and offline examples. Studio adds the reader, workflow state, reviewer profiles and contribution UI.

### Recheck a question with R and independent reviewers

1. In **Evidence & feedback**, link exact protocol passages. In **R verification**, choose a criterion, method, inputs, expected value and absolute tolerance. **Run in R** uses only [bundled methods](packages/tdb_assist/R_VERIFICATION.md) via local `Rscript`. The sequential and survival methods require `gsDesign`. For a required whole event count choose **Schoenfeld · whole events (ceiling)** and tolerance zero. Check the raw estimate separately if needed.
2. Preview five independent requests. Each uses its own context with the configured authoring model. Inspect each role and explicitly allow every request before sending the batch. The input contains one question, its private criteria, linked text and any rechecked results. A case-wide coverage claim needs a separate review. **External panel** lets you download a private packet and import matching JSON replies without a provider connection. Keep both files outside source control.
3. Check each finding. Record the reason and source for a revision. Dismiss unsupported claims or defer separate follow-ups. Copy useful suggestions into your own feedback. Suggested changes never edit the original. A failed calculation can go back for corrections and blocks approval while unresolved.
4. Rerun the numerical checks after edits. In **Peer review** a different profile checks the revision. A previous panel triggers three fresh reviewers or a documented manual review. Inspect earlier reports in **Checkpoints**. Only approved changes move into the contribution bundle. That bundle contains grading criteria and must stay separate from answering agents.

## Use the coverage map

Open the [public map](https://xjw1001001.github.io/TrialDesignBench-Studio/#coverage) to browse the snapshot by study and intake design element. Select a number to share a group of questions. A dash means that no public question appears there. Whether the topic applies requires a source check.

For cross-study coverage, open the [local library map](http://127.0.0.1:8765/#map). Select a count to open a question, review or result. A **+** opens a drafting suggestion. Read the source and check whether the topic applies before starting a draft. **Next steps** lists questions that need attention. **Decision checks** opens the existing evidence and scoring checks.

The map counts each nonempty prompt once under its primary decision. **Agent tested** counts approved questions with a saved agent response and a human or model score for the current version and criteria. A failed answer still counts. Pasted answers, practice exercises and simulations are excluded. The [local public collection](http://127.0.0.1:8765/#public/map) starts with drafts. Private feedback, local approvals and agent results stay in Studio.

**Browse source papers** opens the catalog with coverage filters by DOI. Different papers for the same trial can have different coverage.

## Plan questions with an agent

For a new study, select **Plan questions with Agent** in **Add trial**. For an existing study, select **Work with Agent** in its reader or a coverage map cell. With the public collection installed, try [RATIONALE-302 · Interim analyses](http://127.0.0.1:8765/#public/agent/tdb-rationale-302/interim).

1. Choose topics. Studio searches the current indexed source locally and checks for related prompts. Open the cited pages to verify the wording. An explicit negative finding, insufficient evidence and conflicting passages are separate outcomes.
2. Pick one or more question directions or **Record finding only**. A recorded finding has its own label in an empty map cell. It does not increase the question count.
3. Optionally use **Suggest options** without typing, or enter a question and choose **Ask agent**. Preview the excerpts, recent discussion and existing prompts before sending. Select a response and choose **Add direction** to apply it. Only directions you add are included as instructions for drafting.
4. Select **Review plan**. Use **Draft with AI** for a previewed request per question or **Prepare local drafts** for editable templates. Templates may require completion and do not apply free-text instructions automatically.
5. Open **Review draft** to edit the draft and check its evidence, placement and scoring criteria. After rejecting a proposal, tick **Use my feedback in the next AI draft** to include your requested change in the next preview. Saving a question and submitting it for human review are explicit author actions. Use **Back to agent plan** to continue.

Plans and discussion stay in the local project. Check AI previews before sending any content. The local scan works on the indexed text of one attached document. It cannot rule out a design described elsewhere or recover information from unparsed pages.

## Try a complete loop

Follow [the installation guide](INSTALL.md) to install Python and JavaScript dependencies. Then run the following from the project directory.

For a guided comparison, run `python scripts/dev.py --walkthrough` after building and open the [practice feedback queue](http://127.0.0.1:8767/#feedback). Inspect a disagreement between a fictional judge and reviewer over the same answer. No live model calls are needed.

To try scoring the study yourself, start with an empty score history.

```sh
npm run build
python scripts/dev.py --check
python scripts/dev.py --demo
```

Open the [fictional VISIT-01 study](http://127.0.0.1:8766/#exports/synthetic-visit). This workshop uses a disposable database. No model account or external trial document is required.

1. **Score a response.** Choose **Build & test task → Test rubric**. In manual scoring, give the first question a correct but incomplete answer, such as “Yes”. Pass its high-weight criterion and fail its low-weight explanation. Pass both criteria on the second question. **Score & save** yields 87.5% in this exercise.
2. **Investigate the miss.** Select **Review feedback**. Read the question, response, evidence and verdict together. Decide whether the answer missed a requirement, the prompt was unclear, or the grading rule was ambiguous. A miss alone is no reason to lower the standard.
3. **Decide what changes.** Record the reasoning. For a rubric problem choose **Revise criterion**, edit the wording and select **Create revision**. Only the selected criterion is replaced in the new draft. The original scorecard and submitted version stay available. Optional AI suggestions require a separate request preview and a human choice.
4. **Review and retest.** Submit the new draft. Switch to a different local display name for review and approve only after checking the source and differences. Rebuild and score again. In **Feedback loop**, select the original finding, inspect the follow-up and record a conclusion before resolving it. A reviewer can reopen the finding.

A changed prompt needs a new answer. With identical public instructions, a saved model answer can be rescored against a revised rubric. Studio labels these paths separately. A higher score after changing the rubric does not establish an improvement in model ability.

## What belongs in the environment?

| Workspace | What people and agents do |
| --- | --- |
| Trial library | Add PDF, text or Markdown sources. Inspect the original page, search and select exact evidence. |
| Questions | Write an item, paste structured material or preview a model draft. Connect related questions to a shared decision rule. |
| Review queue | Inspect a versioned submission against its evidence, request changes or approve. |
| Exports | Build an approved task with the upstream Python compiler. Inspect public instructions separately from private scoring material. |
| Evaluation lab | Compare compatible saved responses and human and model ratings. [Run a Harbor pair](INSTALL.md#compare-a-solving-skill-in-harbor) on one approved question with and without a solving skill. |
| Judge calibration | [Prepare variants and collect two blind reviews](planning/calibration-review.md). Export the agreed set to TDB 1.8.0 and check its report locally. |
| API-only solver | [Answer from a protocol and question](packages/tdb-solver/README.md) in six fixed API calls. [Compare a third submission](INSTALL.md#run-the-api-only-solver) against a saved pair in Feedback loop. |
| Feedback loop | Trace a disagreement, keep private notes, revise one criterion and link a follow-up result. |
| Coverage | See which decisions have evidence, questions, approvals and saved evaluations. Counts describe the local collection. |

The prototype supports optional, individually confirmed model requests. The answering role receives the public task. A separate judge can receive private criteria and the answer. The authoring role can receive selected excerpts, the target criterion and a review note when you explicitly request a suggestion. Harbor comparisons and feedback stay local. No automatic model training takes place.

## Boundaries and open work

- Local display names let you rehearse an author–reviewer handoff. They provide no authentication or access control. Keep the service on loopback and keep workspaces, exports, original PDFs, private answers and credentials out of Git.
- The offline lab uses static R inspection. The optional Harbor workflow runs R twice in each disconnected Docker container. It shows execution rewards separately from blind TDB grades. Use the same ChatGPT answering model for two individually confirmed Harbor calls and the six-step solver, or exchange JSON files with external solvers. Judge packets stay separate. This workflow cannot certify official closed-book compliance.
- The bundled example study notes are for exploration. Original documents and full-text caches are excluded. The synthetic workshop is self-contained. Check any real study interpretation against the original source with a qualified reviewer.
- See the [open issues](https://github.com/xjw1001001/TrialDesignBench-Studio/issues) for independent validation, isolated execution, collaboration, model budgets and training data governance.

## License and contributions

Studio’s original software and accompanying documentation are available under the [MIT license](LICENSE). Keep the copyright and permission notice when redistributing copies or substantial portions. See [third-party notices](THIRD_PARTY_NOTICES.md) for upstream TrialDesignBench and the components bundled with Studio.

Public questions and rubrics retain their [upstream notice](docs/LICENSE.txt). Contributor-created metadata in TrialDesignBench Source generally uses [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Protocols, SAPs and quoted passages follow their own source terms. Check [data and study materials](DATA_LICENSE.md) before sharing a set or export. [Issue #6](https://github.com/xjw1001001/TrialDesignBench-Studio/issues/6) tracks the remaining rights and compatibility review.

See [Contributing](CONTRIBUTING.md) for code and documentation changes. Use the [study submission workflow](src/contribute/README.md) for questions and rubrics.

## Developing

See [INSTALL.md](INSTALL.md) for platform setup, verification commands and persistence. [AGENTS.md](AGENTS.md) describes how to preserve evidence, private grading boundaries and human review during changes. The React app lives in `src/`, the local FastAPI service in `backend/` and offline regression fixtures in `tests/`. Please use synthetic reproductions in public issues.
