# Contribute

The final guided step assembles a single trial for a single contributor. It runs locally unless the operator enables direct submission and the contributor confirms the write.

## Handoff

1. Open a saved, independently approved revision. Inspect the added, revised and unchanged questions and their rubrics. Compare revised prompts with the original. A proposal appends to the latest imported submission for that DOI. A revision stays in the original prompt's slot. Earlier submissions remain intact.
2. Check the contributor name and confirm the complete set. An untouched upstream question retains its original content and review status. Explicitly check inherited questions against the protocol before forwarding them to HF. A conflicting version, unspecified “Others” or a rubric dimension without an Add criterion blocks submission. Scoring v1 also blocks Deduct. In an explicitly enabled and verified scoring v2 installation, new and inherited rubrics may also include Deduct criteria. Each describes a specific error that incurs a penalty on fail. Review the wording and polarity before contributing.
3. Choose a handoff method below. Keep grading criteria away from solving agents. Only the authoring team and the intake service should receive this data.

| Path | Action | Receipt |
| --- | --- | --- |
| Local | Download the full questions JSON, then choose **Finish with local export**. Reopen Contribute for later handoff. | `downloaded` records the browser download request. No HF write occurred. |
| Manual | Open [HF Intake](https://huggingface.co/spaces/trialdesignbench/tdb-intake), enter the matching DOI and username, import the JSON and check every question before submitting. Return to attach the resulting saved submission record. | `manual` compares the supplied trial, author, version and prompts locally. Remote status remains unverified. |
| Direct | Review the submission preview and explicitly choose **Confirm new submission**. | `uploaded` requires the stored record to match at the returned HF commit. Upstream review and promotion remain separate. |

A questions file contains only `{"prompts":[...]}`. Direct submission adds the DOI, contributor and version metadata in the [intake storage format](https://huggingface.co/spaces/trialdesignbench/tdb-intake/blob/main/lib/storage.py). No raw protocol, Studio notes, internal evidence links, separate reference answer fields, review events or model logs are copied. Inspect user-authored question and criterion text for sensitive details before sharing.

## Operator configuration

Direct submission uses the fixed private dataset `trialdesignbench/intake_form_data`, branch `main`. Confirm the destination and obtain authorized dataset read and write access before enabling it. Set both environment variables **on the local FastAPI process only** and restart Studio.

- `STUDIO_HF_AUTHOR` is the exact intake contributor name shown in the UI. It starts with a letter or digit and allows up to 80 ASCII letters, digits, spaces, underscores, hyphens or periods.
- `STUDIO_HF_TOKEN` is a fine-grained HF token scoped to the intake dataset. Keep it out of Vite variables, workspace files, forms and commits. Leave either variable unset for local and manual use only.

The configuration endpoint returns the enabled flag and contributor label. The upload endpoint takes a confirmed selection and digest. It reconstructs the bundle from saved Studio state, checks the protocol and independent approval against the guided checkpoints, and compares the digest. Studio reviewer profiles are local labels. Access to the server should be limited to the trusted operator.

The server checks the latest upstream source at a pinned Hub commit. Only an additional version under `submissions/<trial>__<user>/` can be created. The conditional commit fails if the branch moved. A retry with the same latest content recovers the existing receipt. Refresh the upstream snapshot before preparing a further change. A conflicting destination version or a source missing from HF requires reconciliation. No reviews, promotions, deletions or overwrites are requested.

## Tests

`tests/contribute.test.ts` and `tests/backend_contribute.py` use fictional data, a shared digest fixture and a simulated Hub transport. They require no HF credentials and perform no live writes.
