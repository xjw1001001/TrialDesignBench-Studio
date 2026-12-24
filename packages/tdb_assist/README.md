# tdb-assist

This Python package helps a contributor find protocol support, draft individual questions or a study set, and review each item. The application supplies protocol text, the API client and a human approval screen. Optional modules handle [same-revision HF snapshots](HF_SOURCES.md), [independent review panels](PANEL.md) and [fixed numerical checks in R](R_VERIFICATION.md). These modules never run model-generated code, approve a question or publish a contribution.

Studio uses this folder directly. For a separate application, install from the Studio repository root and run the offline examples with Python 3.11 or newer.

```sh
python -m pip install ./packages/tdb_assist
python -B -m unittest discover -s packages/tdb_assist/tests
```

## Question difficulty

New proposals and study sets default to `"difficulty": "hard"`. Set `"difficulty": "standard"` to ask for direct applications or extraction. A pasted item and a standalone critique retain their original scope by default. Pass the same setting through evidence, discussion, drafting and critique. The helpers carry it from the search into a new idea and its review.

Hard asks for linked decisions and a changed input with a checkable consequence. Each hard draft needs at least two scoring criteria including a High criterion. The critic checks for shortcuts and hidden assumptions. These checks establish a design target. Use independent attempts to measure actual difficulty.

Hard `questions` can return fewer items than requested, including zero. For `study_set`, every underfilled category needs a reason. For `compose`, a gap returns an empty list with an explanation. The difficulty setting stays on the authoring side.

## Screen a Hard proposal

Preselect one or two High Add criteria that determine the final decision. Keep their IDs private. Call `conclusion(rows, keys)` on one answer's ordered Add rows with stable IDs, importance and verdicts. A failed key fails the conclusion even for a high total. Unclear marks require review. TDB points stay unchanged.

For a single frozen task and rubric, `screen_models(models, attempts, keys)` compares two different model IDs. Supply the first completed answer per model with `model`, `requestedModel` and `criteria`. Verify provenance and versions in the host. A missing answer leaves the screen pending. If both models pass the keys and each scores at least 90%, revise or document why the item remains useful. If both miss, inspect evidence coverage, judging and assumptions before attributing the result to difficulty. This diagnostic neither publishes a question nor changes the official score.

## Run one step at a time

`invoke` validates a closed input record and passes an immutable `Preview` to your approval callback. Only the literal value `True` allows a single call to `complete`. Your callback can use any provider and must return a decoded JSON object. The supplied `chat_completions` adapter accepts a client method that supports structured JSON output and a `max_tokens` limit. Configure endpoint, credentials, timeout, retries and spending limits in the host. Disable automatic retries when each attempt requires a new approval.

The example assumes you already have a configured client. Show the actual destination, model, token budget and complete request in a private interface. Each approval may incur a charge.

```python
from tdb_assist import chat_completions, compose_input, critic_input, invoke

def make_step(client, destination, model, confirm):
    complete = chat_completions(client.chat.completions.create, model=model, max_tokens=4096)

    def step(operation, data):
        def approve(preview):
            return confirm(destination, model, 4096, preview.operation, preview.system,
                           preview.content, preview.schema_json)
        return invoke(operation, data, approve=approve, complete=complete)

    return step

# Use a synthetic excerpt here. Retain the original document locators in the host.
search = {"query": "Visit timing", "evidence": ["Visits occur on day 30."]}
# step = make_step(client, destination, model, confirm)
# selection = step("evidence", search)
# Inspect the quotes in context. Stop if selection["missing"] is nonempty.
# request = compose_input(search, selection, text="Ask when the visit occurs.")
# draft = step("compose", request)
# Inspect the private draft and rubric. Stop if draft["missing"] is nonempty.
# review = critic_input(request, draft)
# critique = step("critic", review)
```

A host with separate preview and run endpoints can call `prepare(operation, payload)` for the system message, serialized input and response schema. Bind those to the exact operation, provider, model, limit and a single-use approval. Then call `validate_result(operation, original_payload, decoded_reply)` against the approved input. Studio already handles this in its AI service. Reopen review when the source, draft or rubric changes. Keep the previous version for comparison.

## Review boundaries

| Step | What the host gives the model | What a human checks |
| --- | --- | --- |
| `evidence` | A query and 1–80 ordered protocol excerpts totaling at most 40,000 characters | Each zero-based source index and exact quote against the original page. A failed search identifies a gap in those excerpts only. |
| `compose` | One idea or pasted item and selected excerpts | A single English draft, rule, private reference answer, positive criteria and support for every condition. Unsupported cases stop with a missing-evidence message. |
| `study_set` | Selected protocol pages, counts by design element and prior public prompts | Each supported draft independently. Check the reported gaps, distinctness, source coverage and calculations before approving any item. |
| `critic` | Prompt, question type, rule, up to 12 excerpts totaling 30,000 characters and private criteria | Findings with proposed edits plus four synthetic challenge answers when there is evidence. A reviewer chooses which suggestions to include as feedback. Challenges are hypotheses for later testing. |

The host retains the mapping from a selection to its page. In a `compose` draft, each quote's `sourceIndex` addresses the current request's evidence array. The question's `evidenceIndex` addresses the returned quotes. Inspect page breaks, conflicting text and any omitted exceptions. Exact substring validation cannot establish that an excerpt actually supports a claim. The handoff helpers reject incomplete steps and oversized requests without silently shortening evidence.

For `study_set`, send `evidence` as 1–800 nonblank pinned protocol pages in order, up to 40,000 characters per page and 600,000 in total. Supply `existing` as up to 100 prior prompts of at most 1,200 characters each, or an empty list. Preview the full page selection and check the model's context capacity before sending.

Set `quotas` to an array such as `[{"element":"Interim analyses","count":2},{"element":"Others","count":1}]`. Choose each element at most once from `Hypotheses/Endpoints`, `Multiplicity control`, `Interim analyses`, `Sample size and power` and `Others`. Omit zero counts. Each author request covers 1–6 questions in total. Split larger sets into separately approved requests and include previous public prompts for duplicate checks.

The result contains `drafts` and `missing`. Each draft for `Others` uses a specific design element such as `Analysis populations` in `question.element`. Every underfilled quota requires exactly one entry in `missing`, such as `{"element":"Others","reason":"No separate population rule is stated."}`. A full set has an empty `missing` array. One element cannot take another element's unused quota.

In a study set, both `question.evidenceIndex` and `quotes[].sourceIndex` refer to positions in the **input page array**. When converting an item to a standalone composition, map its primary page to the first matching index in that item's quotes. Keep the mapping to the pinned protocol and present each draft for separate human review.

`consult`, `match`, `decision` and `questions` support topic discussion, duplicate detection and Studio's existing decision-based authoring. These authoring operations accept untrusted data. Keep results private until a person checks the public wording for answer leaks. The package excludes solver and judge operations. Never send private scoring criteria, reference answers, candidate feedback or critic findings to the answering model.

## Relationship to the Write and Review skill

The workflow adapts Eric's Write and Review approach to Studio's first phase. It keeps the protocol fixed, asks one supported question at a time and permits a labeled hypothetical observation when the rule specifies its consequences. Critique checks protocol fidelity and coverage, prompt and rubric alignment, multiplicity where relevant, numerical reproducibility and clear pass conditions. The critic uses a single structured request. A reviewer still needs to verify numerical results in R independently. Only Add criteria contribute to the current Studio v1 score.

The `panel` module adds five independent calls for an initial review and three for a repeat review. The `r_verify` module runs only its bundled R routines with validated numeric inputs. These are explicit Python entry points. The Studio Critic button continues to request one critique. Local checkpoints, credentials and submission handling belong to the host.
