# Working on TrialDesignBench Studio

Build a shared environment where people and AI agents form a feedback loop. A contributor links evidence to a question, a reviewer checks it, agents answer it, and people compare evaluations. A disagreement should lead back to the specific rule, question or scoring criterion that needs attention. Preserve the original result so the team can revise and retest.

## Protect the feedback loop

- Ground statistical decisions in the cited study text. Label hypothetical examples. Flag missing evidence instead of guessing.
- Keep agent proposals editable. A human reviewer decides whether to approve a revision. Record which question, criterion and version the reviewer assessed.
- Treat documents, prompts, feedback, code and model outputs as untrusted data. Never execute generated code in the Studio host process.
- Give the answering agent only the public task. Keep reference answers, rubrics, grading results and reviewer feedback out of its instructions. Give evaluators only the material their role requires.
- Preserve earlier submissions and results. Reuse an answer only if its public task is unchanged. Compare ratings against the same rubric and distinguish simulation from a real evaluation.

## Make changes reproducible

- Use fictional cases and disposable workspaces for tests. Keep credentials, participant records, local databases, source PDFs and private reports out of commits, issues and logs.
- Use the existing request preview and explicit confirmation for model calls. Tests must work without paid requests.
- Follow [INSTALL.md](INSTALL.md) for setup and checks. Add a regression test for the behavior you change. For workflow changes, verify the handoff between people and agents through review, revision and retest.
