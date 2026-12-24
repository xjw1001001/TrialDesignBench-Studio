import { useRef, useState } from 'react'
import { ArrowUpRight, Loader2, Send } from 'lucide-react'
import { ErrorBox, Modal } from '../core'
import '../ai.css'

type PaperRequest = {
  key: string
  versionId: string
  stage: string
  operation: string
  model: string
  system: string
  content: string | object
  schema: object
  maxTokens: number | null
  requestHash: string
  characters: number
}

export type Preview = {
  ticket: string
  requestHash: string
  versionId: string
  stage: string
  count: number
  warning: string
  requests: PaperRequest[]
  status: {
    kind: 'chatgpt' | 'openai' | 'compatible'
    host: string
    busy: boolean
    ready: boolean
    count: number
    ceiling: number
    plan: { email: string }
  }
}

export const experimentLabels: Record<string, string> = {
  screen_answer: 'Compare models · Blind answers',
  screen_judge: 'Compare models · Independent grades',
  r_feedback: 'R feedback',
  r_compare: 'R feedback · Compare answers',
}

const labels: Record<string, string> = {
  answer: 'Blind answers',
  judge: 'Independent grading',
  study_set: 'Draft questions',
  study_map: 'Study design map',
  plan_revision: 'Revision proposal',
  evidence_review: 'Evidence review',
  solver: 'Executable answer',
}

const format = (n: number) => n.toLocaleString('en-US')

export function RunPreview({
  preview,
  firstDraft,
  refinement,
  confirm,
  close,
}: {
  preview: Preview
  firstDraft: boolean
  refinement: boolean
  confirm: () => Promise<void>
  close: () => void
}) {
  const [index, select] = useState(0)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const submitted = useRef(false)
  const { status, requests, count } = preview
  const selected = requests[index] || requests[0]
  const plan = status.kind === 'chatgpt'
  const offline = ['offline-fixture', 'offline-fixture-b'].includes(selected.model)
  const models = [...new Set(requests.map((r) => r.model))]
  const remaining = Math.max(0, status.ceiling - status.count)
  const reason = !status.ready
    ? 'Connect a model in AI settings, then reopen this preview.'
    : status.busy
      ? 'Another model call is active. Reopen this preview when it finishes.'
      : remaining < count
        ? `This batch needs ${count} calls. Only ${remaining} remain. Adjust the session limit or preview fewer questions.`
        : ''
  const dismiss = () => {
    if (!sending) close()
  }

  async function submit() {
    if (submitted.current || reason) return
    submitted.current = true
    setSending(true)
    try {
      await confirm()
      close()
    } catch (e) {
      // The ticket may have been consumed even when Studio lost the response.
      setError(e instanceof Error ? e.message : 'Could not confirm the batch.')
      setSending(false)
    }
  }

  return (
    <Modal
      title={
        (refinement
          ? 'Suggest adjustments'
          : experimentLabels[preview.stage] || labels[selected.operation] || 'Model request') + ' · Preview'
      }
      wide
      close={dismiss}
    >
      <div className="stack ai-preview">
        {firstDraft && (
          <p>
            After confirmation, Studio will save supported questions from this batch as a local draft. Review
            and edit the set before testing.
          </p>
        )}
        {refinement && (
          <p>
            The author will see the question set, private rubrics, study documents and selected test results.
            You choose which edits to save.
          </p>
        )}
        <div className="ai-connection">
          <div>
            <b>{models.join(' · ') || 'Choose a model'}</b>
            <p>{status.host || 'Endpoint unavailable'}</p>
            {plan && <p>ChatGPT plan · {status.plan.email || 'Selected account'}</p>}
          </div>
          <a className="link" href="#ai" target="_blank" rel="noreferrer">
            AI settings <ArrowUpRight size={14} />
          </a>
        </div>
        <div className="ai-metrics">
          <div>
            <small>Calls needed / left</small>
            <b>
              {count} / {remaining}
            </b>
          </div>
          <div>
            <small>Total input characters</small>
            <b>{format(requests.reduce((n, r) => n + r.characters, 0))}</b>
          </div>
          <div>
            <small>Max output tokens per call</small>
            <b>{selected.maxTokens == null ? 'Plan limits' : format(selected.maxTokens)}</b>
          </div>
        </div>
        {count > 1 && (
          <label>
            Inspect a request
            <select value={index} onChange={(e) => select(Number(e.target.value))}>
              {requests.map((r, i) => (
                <option key={r.key} value={i}>
                  {i + 1} of {count} · {experimentLabels[preview.stage] ? r.model : r.key.slice(0, 24)} ·{' '}
                  {format(r.characters)} characters
                </option>
              ))}
            </select>
          </label>
        )}
        <details>
          <summary>Outgoing content · {selected.operation}</summary>
          <div key={selected.requestHash}>
            <p className="hint">System instructions</p>
            <pre>{selected.system}</pre>
            <p className="hint">Input data</p>
            <pre>
              {typeof selected.content === 'string'
                ? selected.content
                : JSON.stringify(selected.content, null, 2)}
            </pre>
            <p className="hint">Response schema</p>
            <pre>{JSON.stringify(selected.schema, null, 2)}</pre>
            <p className="hint">
              Version {preview.versionId} · Request {selected.requestHash}
            </p>
          </div>
        </details>
        <p className="hint">
          {offline
            ? 'Practice session with simulated model responses.'
            : plan
              ? 'This uses your ChatGPT plan or available credits.'
              : 'API charges may apply.'}{' '}
          Review document permissions before sending. Character counts are not token estimates.
          {count > 1 && ' Confirmation covers every request listed above.'}
        </p>
        {preview.warning && (
          <div className="warning" role="alert">
            {preview.warning}
          </div>
        )}
        <ErrorBox error={reason || error} />
        {error && <p className="hint">Check run history and usage before opening a new preview.</p>}
        <div className="modalfoot">
          <button type="button" className="btn" disabled={sending} onClick={dismiss}>
            {error ? 'Close' : 'Cancel'}
          </button>
          <button
            type="button"
            className="btn brandbtn"
            data-testid="paper-confirm"
            disabled={!!reason || sending || !!error}
            onClick={submit}
          >
            {sending ? <Loader2 className="spin" /> : <Send />}
            {sending
              ? 'Starting…'
              : firstDraft
                ? 'Send request & save draft'
                : `Send ${count} request${count === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </Modal>
  )
}
