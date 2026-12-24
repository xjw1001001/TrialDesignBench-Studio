# Protocol solver

A standalone browser client and JavaScript library for answering **one public question from a protocol**. The browser runs a fixed six-step workflow. Each stage makes one structured model request after confirmation. No agent harness, Skill installation, Python, R, Studio or Docker is needed for answering.

## Try the Web Client

Use Node.js 22.12+ and a Chat Completions endpoint that accepts JSON Schema. Run these commands from this directory. The built-in development defaults expect a loopback model server on port 18944. The model, model server and credentials are not included.

```sh
npm install
npm start
```

Open [the local Web Client](http://127.0.0.1:18945/). For another endpoint, set `SOLVER_BASE_URL` (including `/v1`), `SOLVER_MODEL` and, if required, `SOLVER_API_KEY` in the **server** environment before starting. Use the credential intended for that provider. A remote endpoint must use HTTPS. The server binds only to loopback.

1. Choose a searchable PDF, text or Markdown file and type a question. Select derivation or extraction. Alternatively import **Public solver input** exported by Studio for exact page boundaries and the original question ID.
2. Inspect each request, confirm once, then inspect the saved reply. The endpoint receives protocol excerpts when the request contains them. Each failed attempt stops at its current step and can incur provider charges.
3. Use **Save checkpoint** before leaving a tab. To resume, open the same source and question with the same model and use **Resume from file** before the first call. Restoring validates the recorded sequence and previous outputs without contacting the model.
4. Download the final `output.json`, `output.R`, receipts and private checkpoint. To evaluate in Studio, return to the same scored Harbor pair, choose **Add API-only solver** and restore the sixth checkpoint. Only the separate Harbor verifier runs the R script.

Keep inputs, checkpoints, outputs and diagnostics private. Do not upload finished cases, grading materials, model credentials or patient data. The solver accepts only a blank question skeleton and ordered page strings. Text embedded in the document is untrusted.

### Review a diagram before starting

Open **Review PDF figures** when a question might depend on a diagram. The suggested pages are hints. Inspect any physical page, transcribe its visible labels, units and directed arrows, then choose **Include reviewed text**. Discard unfinished edits or remove a transcription before continuing. The standalone client performs these steps locally. For an optional AI draft, review the PDF in Studio before pinning it and export **Public solver input**. Imported packets stay fixed.

The reviewed text becomes part of its original page and changes the protocol hash. Both runs of a comparison must use the same pages. Keep the public input with the checkpoint so that restoring it uses exactly the same text. A diagram is searchable like other text and can still fall outside the selected pages. Check the evidence preview. The client skips a transcript that cannot fit intact at the end of a request.

In a custom client, import `withFigureText` from `@tdb/protocol-solver/figures`. Pass the raw page strings and an array of `{page, text}` entries approved by the reviewer. Page numbers start at one. Each page accepts up to 4,800 characters of transcript.

## Workflow

| Call | Purpose | Inputs beyond the question |
| --- | --- | --- |
| 1. Plan | Identify quantities and search terms | None |
| 2. Evidence | Extract facts and source pages | Plan and locally ranked protocol text |
| 3. Method | Identify formulas and checks | Evidence and selected text |
| 4. Draft | Write the answer and R script | Evidence and method |
| 5. Audit | Review the draft as text | Selected text, method and draft |
| 6. Final | Complete the TDB output | Selected text, evidence, draft and audit |

`stages.json` contains the fixed stage definitions. A deterministic term ranking scans all physical pages, preserving blank pages. The evidence request takes up to 32,000 characters across at most 45 pages, with at most 6,400 characters per page. Later calls that include source text use up to 13,500 characters, prioritizing pages named in the evidence response. Scanned documents require prior text extraction. Tables, long pages, relevant passages outside the selection and incorrect model citations require reviewer attention.

Version 1.1.0 requires a nonblank string for every field. When the model returns a blank string in the plan, the client can recover `requirements` from the first 1,000 characters of the public question and `search_terms` from its first 12 distinct terms. An extraction question can also use the fixed text “Not applicable for extraction.” for a blank `method.formulas`. The receipt lists any locally filled fields under `fallback`. The browser independently checks them and includes the list in the response hash. A missing key, wrong type, blank answer or missing script stops the step. There are no automatic retries.

The API returns text fields only. The package assembles the output skeleton locally. Both question types require a runnable R script that prints the reported values. The audit examines text only. The client rejects obvious placeholders such as comments alone or `invisible(NULL)` alone. Inspect the actual R output separately before relying on the result. A checkpoint verifies consistency with its inputs and recipe. It cannot authenticate the origin of a model response, attest to token usage or prove closed-book compliance. Existing 1.0.0 checkpoints restore and resume with the original `stages-v1.json` recipe and its original validation.

## Optional R feedback experiment

For a derivation question, compare a completed six-call answer with one more answer from the same model after it sees the output of its own R code. The original answer and checkpoint stay unchanged. The host must provide an approved isolated execution service and a provider that supports Studio's `solver` operation with `stage: "single"`. This experiment is opt-in and requires a separate model call.

```js
import { prepareRFeedback } from '@tdb/protocol-solver/r-feedback'

const revision = await prepareRFeedback(input, {
  model, checkpoint,
  execute: answer => approvedSandbox.runOnce(answer),
})
const { answer, trace } = await revision.revise(provider, confirm)
```

Use a trusted runner with networking disabled, read-only inputs, resource limits and no credentials. Never execute untrusted scripts on the host. The host handles authorization before preparing the revision. Return a validated receipt with `status: "passed"`, `promptId`, `codeHash` (SHA-256 of the UTF-8 script), `answerHash` (SHA-256 of the compact UTF-8 output JSON with sorted object keys) and full `stdout` up to 64,000 characters. The hashes check consistency only. The host is responsible for authenticating the receipt and binding it to the selected trial.

The final excerpts, evidence notes, prior submission and execution output go to the model. Keep rubric, grade, reference answers and other submissions private. Inspect the request with `revision.preview()`. The provider must return the original model ID and structured fields. Only the written answer changes. The original script is reattached even if the model echoes a different script. Check `trace.echoedCodeIdentical` and retain the raw provider reply for audit.

Grade both answers independently with the same criteria. This comparison measures the combined effect of execution feedback and another revision opportunity. An extra revision without execution feedback is needed to isolate the effect of execution alone.

## Embed in another Web Client

Import the ESM entry from the installed package. The host supplies a confirmation dialog and a transport calling an approved server. A transport receives `{version,stage,system,content,schema}` and returns `{value,model,inputTokens,outputTokens}`, where `value` is a parsed object. If the server fills a local field, forward its `fallback` list too. The included server builds system instructions and schemas from the selected recipe.

```js
import { publicQuestion, solve } from '@tdb/protocol-solver'

export async function answerProtocol(pages, questionText, model, confirmRequest, save) {
  return solve({ pages, question: publicQuestion(questionText) }, {
    model,
    confirm: confirmRequest,
    onCheckpoint: save,
    provider: async ({ version, stage, content }) => {
      const response = await fetch('/api/complete', {
        method: 'POST', mode: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Solver-Client': 'local' },
        body: JSON.stringify({ model, version, stage, content, confirm: true })
      })
      if (!response.ok) throw Error('Check the API connection and request.')
      return response.json()
    }
  })
}
```

Use `createSolver` for single-step control. The shared UI is available as `mountSolver` from `@tdb/protocol-solver/web`. `npm test` runs synthetic checks with mocked transport. `npm pack` creates a local distribution without the model or any study data.
