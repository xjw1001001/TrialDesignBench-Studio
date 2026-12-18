# TrialDesignBench Studio

**A shared environment where people and AI agents build and improve clinical trial design benchmarks together.** A reviewer can trace a disputed score to the original answer, the criterion and the source passage. The author can propose a change, ask an agent for alternative wording, and test the reviewed revision against a later answer.

This is an independent, local research prototype built around [TrialDesignBench](https://github.com/BBSW-org/TrialDesignBench). It runs on one trusted computer. Use public sources you have permission to process and fictional scenarios.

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
| Evaluation lab | Compare compatible saved responses and inspect per-question differences. Pair human and model ratings of the same response and rubric. |
| Feedback loop | Trace a disagreement, keep private notes, revise one criterion and link a follow-up result. |
| Coverage | See which decisions have evidence, questions, approvals and saved evaluations. Counts describe the local collection. |

The prototype supports optional, individually confirmed model requests. The answering role receives the public task. A separate judge can receive private criteria and the answer. The authoring role can receive selected excerpts, the target criterion and a review note when you explicitly request a suggestion. Nothing is submitted to GitHub or Hugging Face from the app. Feedback is recorded locally. No automatic model training takes place.

## Boundaries and open work

- Local display names let you rehearse an author–reviewer handoff. They provide no authentication or access control. Keep the service on loopback and keep workspaces, exports, original PDFs, private answers and credentials out of Git.
- The offline score uses the upstream rubric scorer. R review is a static inspection. Studio does not execute model-generated code, launch Harbor or report its runtime reward. Simulations are excluded from feedback and model comparisons.
- The bundled example study notes are for exploration. Original documents and full-text caches are excluded. The synthetic workshop is self-contained. Check any real study interpretation against the original source with a qualified reviewer.
- See the [open issues](https://github.com/xjw1001001/TrialDesignBench-Studio/issues) for independent validation, isolated execution, collaboration, model budgets, training data governance and licensing. No project license has been selected. Third-party sources and dependencies retain their respective terms.

## Developing

See [INSTALL.md](INSTALL.md) for platform setup, verification commands and persistence. [AGENTS.md](AGENTS.md) describes how to preserve evidence, private grading boundaries and human review during changes. The React app lives in `src/`, the local FastAPI service in `backend/` and offline regression fixtures in `tests/`. Please use synthetic reproductions in public issues.
