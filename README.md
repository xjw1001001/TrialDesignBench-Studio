# TrialDesignBench Studio

**A shared environment where people and AI agents build and improve clinical trial design benchmarks together.** A reviewer can trace a disputed score to the original answer, the criterion and the source passage. The author can propose a change, ask an agent for alternative wording, and test the reviewed revision against a later answer.

This is an independent, local research prototype built around [TrialDesignBench](https://github.com/BBSW-org/TrialDesignBench). It runs on one trusted computer. Use public sources you have permission to process and fictional scenarios.

## Try the workflows

[English walkthroughs](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/en.html) · [中文工作流演练](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/zh.html)

Follow a fictional study from question drafting through feedback and contribution. Open [Review and Benchmark QA](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/en.html#review/1) to see the question and private rubric together, or [Try this draft](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/en.html#draft/1) to see how a model answer is graded while the author edits. The guides work without signing in or sending data to a model. The [local application](INSTALL.md) runs the actual workflows.

## Generate a question set for a new study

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
3. Edit the public question, private solution, decision rule and Add criteria. **Try this draft** previews a blind model answer and a separate grading request. The local TrialDesignBench Python package calculates points from the judge’s marks. A change to the question or protocol needs a fresh answer. A rubric edit lets you regrade the same answer. Retest any locked synthetic cases before submitting. For calculations, record an independent R check. Studio never runs generated R in the host process.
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

In Studio, choose **Overview → Coverage map → Full map**. Select a count to open a question, review or result. A **+** opens a drafting suggestion. Read the source and check whether the topic applies before starting a draft. **Next steps** lists questions that need attention. **Decision checks** opens the existing evidence and scoring checks.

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
| API-only solver | [Answer from a protocol and question](packages/tdb-solver/README.md) in six fixed API calls. [Compare a third submission](INSTALL.md#run-the-api-only-solver) against a saved pair in Feedback loop. |
| Feedback loop | Trace a disagreement, keep private notes, revise one criterion and link a follow-up result. |
| Coverage | See which decisions have evidence, questions, approvals and saved evaluations. Counts describe the local collection. |

The prototype supports optional, individually confirmed model requests. The answering role receives the public task. A separate judge can receive private criteria and the answer. The authoring role can receive selected excerpts, the target criterion and a review note when you explicitly request a suggestion. Harbor comparisons and feedback stay local. No automatic model training takes place.

## Boundaries and open work

- Local display names let you rehearse an author–reviewer handoff. They provide no authentication or access control. Keep the service on loopback and keep workspaces, exports, original PDFs, private answers and credentials out of Git.
- The offline lab uses static R inspection. The optional Harbor workflow runs R twice in each disconnected Docker container. It shows execution rewards separately from blind TDB Add grades. Use the same ChatGPT answering model for two individually confirmed Harbor calls and the six-step solver, or exchange JSON files with external solvers. Judge packets stay separate. This workflow cannot certify official closed-book compliance.
- The bundled example study notes are for exploration. Original documents and full-text caches are excluded. The synthetic workshop is self-contained. Check any real study interpretation against the original source with a qualified reviewer.
- See the [open issues](https://github.com/xjw1001001/TrialDesignBench-Studio/issues) for independent validation, isolated execution, collaboration, model budgets, training data governance and licensing. No project license has been selected. Third-party sources and dependencies retain their respective terms.

## Developing

See [INSTALL.md](INSTALL.md) for platform setup, verification commands and persistence. [AGENTS.md](AGENTS.md) describes how to preserve evidence, private grading boundaries and human review during changes. The React app lives in `src/`, the local FastAPI service in `backend/` and offline regression fixtures in `tests/`. Please use synthetic reproductions in public issues.
