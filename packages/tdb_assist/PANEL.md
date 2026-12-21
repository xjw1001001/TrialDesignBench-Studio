# Independent case review

Use `tdb_assist.panel.review_panel` for an entire private case. The single-item Critic remains useful while writing a question. A lead reviews the panel's proposals and collects the author's decisions separately.

| Pass | Independent calls | Focus |
| --- | --- | --- |
| First review | AF, B, C, D, E | A checks source fidelity, F inventories gaps, B compares questions with criteria, C traces multiplicity, D audits numerical checks and E checks whether grading decisions are clear. |
| Re-review | AF, BE, CD | The same checks with three fresh contexts. Supply prior decisions or set `rereview=True`. |
| Complex case | Choose `reviewers=4`, `5` or `6` | Four splits C and D on re-review. Six gives every lens its own call. |

## Prepare the requests

1. Validate the submission wrapper with the skill's case validator. Supply the Python dictionary loaded from `benchmark.json`, including `trial_id` and `comparison.prompts`. Reviewers receive a projection of the prompts and rubrics. Fields such as the wrapper username, reference answers and arbitrary annotations stay local.
2. Use the [same source revision](HF_SOURCES.md) throughout the review. Supply ordered excerpts as a list of exact strings. Keep an index to the original pages. Include the statistical sections, amendments and table notes. Review images and graphs separately against the PDF. Coverage is limited to supplied text.
3. For calculations use [independent R checks](R_VERIFICATION.md). Prefix each check ID with the question ID, for example `P-002:events`. For a new question use `NEW:events`. Passing `r_checks=[...]` runs the bundled routines once before preview. To reuse saved inputs, pass `r_reports=[saved_report]`. The adapter checks the report, recomputes the results in R and stops before preview if any numerical row differs. Resolve discrepancies, including version differences, before proceeding.
4. Configure separate model adapters or a single thread-safe stateless callback. Show each preview privately with role, model, destination and cost limits. The requests contain the hidden rubrics, selected protocol text, numerical checks and summaries of previous decisions. Review permissions before approving.

```python
from tdb_assist import chat_completions
from tdb_assist.panel import FIRST, REVIEW_AGAIN, review_panel

def review(case, excerpts, models, create, confirm, prior=(), checks=None):
    roles = REVIEW_AGAIN if prior else FIRST
    adapters = {role: chat_completions(create, model=models[role], max_tokens=4096)
                for role in roles}

    def approve(preview):
        role = preview.operation.removeprefix("review_")
        return confirm(role, models[role], preview.system, preview.content, preview.schema_json)

    return review_panel(case, excerpts, approve=approve, complete=adapters,
                        prior=prior, r_checks=checks)
```

Here `create` is a configured chat-completions method. Disable client retries and configure a timeout. Each preview requires a literal `True`. A refusal cancels the batch before the first provider call. Approved requests run concurrently, with no conversation history shared across reviewers. Each receives a distinct role brief. If one call fails, other calls may already have incurred charges. Check usage before retrying.

## Verify and record

Each model returns an object with `findings` and `gaps` lists. Each list may be empty. The adapter checks prompt IDs, original wording, exact indexed quotations, references to R checks and draft rubric dimensions. It groups issues by prompt, location, severity, original span and summary, ignoring case and whitespace differences. Gap matching includes both the feature and proposed question. Each reviewer’s report and proposed fix remain visible in `reports`. Reconcile paraphrases and conflicting suggestions by hand.

Check `missing_checks` and `failed_checks` even if all reviewers report no findings. A prompt with one check may have additional numerical criteria. Verify each calculation, its assumptions and its tolerance. Inspect every proposed change, including alternatives and likely wrong answers for new questions. A quote match proves only that the text exists.

```python
from tdb_assist.panel import adjudicate, ranked, remember

# After the lead has independently checked this specific proposal.
row = adjudicate(finding, verdict="confirmed", verified_by="Protocol p. 2, visit table",
                 level="Highly", reason="Current boundary rejects a correct answer.")
proposals = ranked([row])

# Only after receiving the author's actual decision.
entry = remember(row, decision="declined", reason="The author plans a separate question.")
history = [*previous_entries, entry]
```

The lead can mark each item `confirmed`, `unverified` or `not confirmed`. Unverified proposals stay Low. The latter verdict records a rejected claim and excludes it from the sorted proposals. Return the full proposal table to the author, including before/after text, verification, priority reason and draft rubrics. Record a separate decision for each new question. Use `applied` only after a confirmed edit has actually been approved and applied. Other dispositions are `declined`, `skipped` and `not confirmed`.

Keep the full JSON entries locally alongside the dated review record. Pass them back in `prior` on the next review. The adapter omits private decision reasons from requests, suppresses matched settled issues without new quoted or numerical support, and caps reopened proposals at Moderate. Inspect `suppressed` and check earlier records for paraphrases. Re-run the case validator and R checks after editing. The panel never writes a case, publishes, or grants approval.
