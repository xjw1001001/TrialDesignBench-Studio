# Contributing to TrialDesignBench Studio

For software or documentation, open a pull request with a focused change. For a study question or rubric, use the [study submission workflow](src/contribute/README.md). Keep private grading material out of public issues and pull requests.

## What you can contribute

- By submitting original software or documentation for inclusion in Studio, you agree to make that contribution available under the [MIT license](LICENSE). Confirm that you have permission to do so, including any permission required by your employer or collaborators.
- Identify third-party material, its source, version, license and any changes you made. Preserve existing notices and update [third-party notices](THIRD_PARTY_NOTICES.md) when relevant.
- Follow [Data and study materials](DATA_LICENSE.md) for study content. Use fictional examples in public reports and tests. If rights are unclear, describe the issue with a source link and omit the material itself.

## Make a change

1. Read [AGENTS.md](AGENTS.md) and follow the [setup instructions](INSTALL.md). Use a disposable workspace and synthetic data.
2. For a bug, include reproduction steps, the expected result and the observed result. Add a regression test for behavior changes. Tests must run without credentials or paid calls.
3. For workflow changes, verify that the solver sees only the public task, that a reviewer can inspect proposed changes and that retesting preserves earlier results. Keep model requests subject to preview and confirmation.
4. Run the relevant [verification commands](INSTALL.md#verify-changes). For documentation changes, check links and compare the instructions with the current implementation. For browser changes, include the affected workflow checks.
5. In the pull request, summarize the change, the checks you ran and any gaps. Review the diff and screenshots for private data, local files and secrets.

## Changes to upstream imports

Record the upstream version and any schema differences. Recheck the [compiler pin](requirements-dev.txt), [gallery builder](scripts/public_progress.ts) and [source manifest](scripts/public_sources.lock.json) as applicable. Compare upstream notices with the versions being imported. Validate a synthetic intake and a scored task before releasing a compatibility change. [Issue #6](https://github.com/xjw1001001/TrialDesignBench-Studio/issues/6) tracks the release review.
