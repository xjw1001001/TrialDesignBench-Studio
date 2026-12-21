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

The API returns text fields only. The package assembles the output skeleton locally. A fluent explanation can disagree with its script. The audit does no execution. Inspect the actual R output separately before relying on the result. A checkpoint verifies consistency with its inputs and recipe. It cannot authenticate the origin of a model response, attest to token usage or prove closed-book compliance.

## Embed in another Web Client

Import the ESM entry from the installed package. The host supplies a confirmation dialog and a transport calling an approved server. A transport receives `{stage,system,content,schema}` and returns `{value,model,inputTokens,outputTokens}`, where `value` is a parsed object. The included server builds system instructions and schemas from the fixed recipe.

```js
import { publicQuestion, solve } from '@tdb/protocol-solver'

export async function answerProtocol(pages, questionText, model, confirmRequest, save) {
  return solve({ pages, question: publicQuestion(questionText) }, {
    model,
    confirm: confirmRequest,
    onCheckpoint: save,
    provider: async ({ stage, content }) => {
      const response = await fetch('/api/complete', {
        method: 'POST', mode: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Solver-Client': 'local' },
        body: JSON.stringify({ model, stage, content, confirm: true })
      })
      if (!response.ok) throw Error('Check the API connection and request.')
      return response.json()
    }
  })
}
```

Use `createSolver` for single-step control. The shared UI is available as `mountSolver` from `@tdb/protocol-solver/web`. `npm test` runs synthetic checks with mocked transport. `npm pack` creates a local distribution without the model or any study data.
