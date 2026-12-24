# Data and study materials

The [Studio MIT license](LICENSE) covers the original software and its documentation. Study materials can have several rights holders, even within one question. Use the source and terms for each part when sharing an export, screenshot, tutorial or dataset.

## Public questions and rubrics

The [gallery snapshot](docs/submissions.json) records the upstream revision and a source link for each study. Studio selects and reformats the questions and scoring criteria from [TrialDesignBench submissions at `084391c1`](https://github.com/BBSW-org/TrialDesignBench/tree/084391c1765dfb93534a951f31ceba70b5c8279f/data/json). Keep the [upstream MIT notice](docs/LICENSE.txt), source links and any contributor credits with reused material. Check separate terms for embedded third-party content, including passages quoted in questions or rubrics.

The [interactive walkthrough](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=en#review/1) uses RATIONALE-302 P-007 from the public set. Keep the public item distinguishable from the example edits, answers and scores. The [Chinese walkthrough](https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/?lang=zh#review/1) follows the same example.

## Source metadata

Use the following credit when redistributing the corresponding metadata, preserving any additional notices supplied with the records.

> [TrialDesignBench Source](https://huggingface.co/datasets/trialdesignbench/source/tree/8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b), revision `8d3ef7db`. Copyright (c) 2026 TrialDesignBench contributors. Contributor-created metadata, manifests, annotations, schemas and documentation are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) unless otherwise indicated. Studio selects and reformats study fields and source links for the gallery and records integrity hashes in its [source manifest](scripts/public_sources.lock.json).

The [source collection’s mixed license notice](https://huggingface.co/datasets/trialdesignbench/source/blob/8d3ef7db7ff1627f282d55bee9b2dbf0e2fd493b/LICENSE) explains which materials it covers. Keep attribution and license links, retain earlier change notices and describe any further changes you make.

## Protocols, SAPs and excerpts

Original protocols, statistical analysis plans (SAPs), articles, figures and other third-party documents remain subject to their original terms. Neither the metadata license nor Studio’s MIT license grants additional rights to them. Public access alone does not establish permission to redistribute a document or its text.

Check source-specific rights for short matching passages, references and study summaries in [seed data](data/seed.json), [study records](data/trials.json) and tutorial images. Record the original source and the basis for reuse. If rights are unclear, share a citation or a fictional example while the material is under review.

## Local work and submissions

Working in Studio does not automatically license your uploads, drafts, answers, scores or reviewer notes to others. Confirm the intended use and permissions separately before sending materials to a model provider, submitting to a benchmark, publishing a dataset or using it for training. Follow the destination’s terms and the [submission guide](src/contribute/README.md).

## Before sharing

1. Identify the source, revision, author credits and applicable terms for every included item. Keep source links and distinguish your changes from the original.
2. Inspect exports and screenshots for private content. Keep source PDFs, extracted full text, private rubrics, answers, review notes, credentials and participant records out of Git and the public site.
3. Check the files you will actually publish. A local build can include downloaded documents under `public/tdb-docs/` or `dist/` even when Git ignores them. Include the [applicable notices](THIRD_PARTY_NOTICES.md).
4. Track unresolved questions about study references, matching passages and example summaries in [issue #6](https://github.com/xjw1001001/TrialDesignBench-Studio/issues/6). Maintainer review of these materials and contribution terms remains open.
