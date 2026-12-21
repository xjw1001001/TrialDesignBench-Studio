import { useState } from 'react'
import { CheckCircle2, Download, UsersRound, Loader2 } from 'lucide-react'
import { Modal, useApp, stamp, ErrorBox } from '../core'
import { request } from '../ai'
import { question } from './state'
import type { Props } from './Assist'
import { RChecks } from './RChecks.tsx'
import { verifiedProtocol } from './protocol'
import {
  checkedR,
  currentPanel,
  panelInput,
  pending,
  promptKey,
  reviewVersion,
  roles,
  snapshot,
  type Disposition,
  type Finding,
  type PanelResult,
  type PanelRun,
} from './panel'
import './reviewPanel.css'

type Preview = {
  ticket: string
  model: string
  requestHash: string
  maxTokens: number | null
  status: {
    kind: string
    host: string
    problem: string
    ready: boolean
    busy: boolean
    count: number
    ceiling: number
  }
  requests: {
    role: string
    system: string
    content: string
    schema: object
    characters: number
    requestHash: string
  }[]
}

function exportPacket({ requests, requestHash }: Preview) {
  const replies = Object.fromEntries(requests.map(({ role }) => [role, null]))
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify({ requestHash, requests, replies }, null, 2)], {
      type: 'application/json',
    }),
  )
  link.download = 'private-review-' + requestHash.slice(0, 10) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

function Inspect({
  preview,
  external,
  close,
  complete,
}: {
  preview: Preview
  external: boolean
  close: () => void
  complete: (delivery: object) => Promise<void>
}) {
  const [allowed, allow] = useState<string[]>([])
  const [busy, wait] = useState(false),
    [error, bad] = useState('')
  const { status, requests, model, ticket } = preview
  const ready =
    status.ready &&
    !status.problem &&
    !status.busy &&
    status.ceiling - status.count >= requests.length
  async function submit(file?: File) {
    wait(true)
    bad('')
    try {
      if (external) {
        if (!file || file.size > 8 * 1024 * 1024) throw Error('Choose a reply file up to 8 MiB.')
        const body = JSON.parse(await file.text())
        if (body?.requestHash !== preview.requestHash || !body.replies)
          throw Error(
            'Choose replies for this exact preview. Check the request hash and all roles.',
          )
        await complete({ requestHash: preview.requestHash, replies: body.replies })
      } else if (ready && requests.every((x) => allowed.includes(x.role))) {
        await complete({ ticket, confirm: true, approved: requests.map((x) => x.role) })
      }
    } catch (e) {
      bad(e instanceof SyntaxError ? 'Choose a valid panel JSON file.' : (e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <Modal
      title={external ? 'External panel · private handoff' : 'Confirm independent reviews'}
      close={() => {
        if (!busy) close()
      }}
      wide
    >
      <div className="wf stack rp" data-testid="panel-dialog">
        <p>
          {external
            ? 'Reviewers outside Studio receive the file you share. No API calls will be made.'
            : model +
              ' · ' +
              status.host +
              ' · ' +
              requests.length +
              ' independent requests. ' +
              (status.kind === 'chatgpt'
                ? 'Uses your ChatGPT allowance.'
                : 'API charges may apply.')}
        </p>
        <div className="warning">
          Private rubric and protocol excerpts included. Check the selected passages, numerical
          inputs and prior decisions before sharing. Keep this file out of public contributions.
        </div>
        <details className="rp-scope">
          <summary>Inspect shared input · {requests.length} roles</summary>
          <pre>{JSON.stringify(JSON.parse(requests[0].content), null, 2)}</pre>
        </details>
        {requests.map((r) => (
          <div key={r.role} className="rp-role">
            <details>
              <summary>
                {r.role} · {roles[r.role]} · {r.characters.toLocaleString()} characters
              </summary>
              <pre>{r.system}</pre>
              <details>
                <summary>Response schema</summary>
                <pre>{JSON.stringify(r.schema, null, 2)}</pre>
              </details>
            </details>
            {!external && (
              <label className="wf-check">
                <input
                  type="checkbox"
                  data-testid={'panel-allow-' + r.role}
                  disabled={!ready || busy}
                  checked={allowed.includes(r.role)}
                  onChange={(e) =>
                    allow(
                      e.target.checked ? [...allowed, r.role] : allowed.filter((x) => x !== r.role),
                    )
                  }
                />
                Allow {r.role}
              </label>
            )}
          </div>
        ))}
        {external ? (
          <>
            <p>
              Download the packet. Give each reviewer only their own request. Fill the matching
              entry in <code>replies</code> with the structured answer. Keep{' '}
              <code>requestHash</code> unchanged and import the completed file here. Studio checks
              its format and sources. Reviewer identity is unverified.
            </p>
            <div className="actions">
              <button
                className="btn"
                data-testid="panel-export"
                disabled={busy}
                onClick={() => exportPacket(preview)}
              >
                <Download size={15} />
                Download private packet
              </button>
              <label>
                Import replies
                <input
                  type="file"
                  accept=".json,application/json"
                  disabled={busy}
                  data-testid="panel-import"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void submit(file)
                  }}
                />
              </label>
            </div>
          </>
        ) : (
          <>
            {!ready && (
              <div className="info">
                {status.problem ||
                  (!status.ready
                    ? 'Connect an authoring model or choose the external panel.'
                    : status.busy
                      ? 'Another call is in progress.'
                      : 'Insufficient requests left in this session.')}{' '}
                <a className="link" href="#ai" target="_blank" rel="noreferrer">
                  AI settings
                </a>
              </div>
            )}
            <small>
              {status.count} of {status.ceiling} requests used
              {preview.maxTokens
                ? ' · Up to ' + preview.maxTokens + ' output tokens per request'
                : ''}
            </small>
          </>
        )}
        <ErrorBox error={error} />
        <div className="actions">
          <button className="btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          {!external && (
            <button
              className="btn brandbtn"
              data-testid="panel-send"
              disabled={busy || !ready || allowed.length !== requests.length}
              onClick={() => void submit()}
            >
              Send {requests.length} requests
            </button>
          )}
          {busy && (
            <span role="status">
              <Loader2 className="spin" />{' '}
              {external ? 'Checking all replies…' : 'Waiting for all reviewers…'}
            </span>
          )}
        </div>
      </div>
    </Modal>
  )
}

function Evidence({ f }: { f: Finding }) {
  return (
    <>
      <b>
        {f.where} · {f.severity} · {f.reviewers.join(', ')}
        {f.reopened ? ' · New evidence' : ''}
      </b>
      <p>{f.summary}</p>
      {f.reports.map((r, i) => (
        <div key={i} className="rp-fix">
          <small>
            {r.reviewer} · {r.confidence} confidence{' '}
            {r.sourceIndex !== null ? ' · Passage ' + (r.sourceIndex + 1) : ''}{' '}
            {r.checkId ? ' · ' + r.checkId : ''}
          </small>
          {r.before && <p>Current wording · {r.before}</p>}
          {r.quote && <blockquote>{r.quote}</blockquote>}
          <p>{r.proposed_fix || r.question}</p>
          {r.rubric && (
            <details>
              <summary>Proposed criteria and challenge</summary>
              {r.rubric.map((c, j) => (
                <p key={j}>{c.criterion}</p>
              ))}
              <p>{r.likely_wrong_answer}</p>
            </details>
          )}
        </div>
      ))}
    </>
  )
}

function Decision({
  f,
  done,
  save,
  copy,
}: {
  f: Finding
  done?: Disposition
  save: (entry: Disposition) => void
  copy: () => void
}) {
  const { user } = useApp()
  const [reason, set] = useState(''),
    [source, locate] = useState(''),
    [busy, wait] = useState(false),
    [error, bad] = useState('')
  async function decide(action: Disposition['action']) {
    wait(true)
    try {
      const finding = await request<Finding>('panel-decision', {
        finding: f,
        reason: reason.trim(),
        verifiedBy: source.trim(),
        verdict:
          action === 'revise' ? 'confirmed' : action === 'dismiss' ? 'not confirmed' : 'unverified',
        decision: action === 'dismiss' ? 'not confirmed' : 'skipped',
        level: action === 'revise' ? 'Moderate' : 'Low',
      })
      save({ finding, by: user, at: new Date().toISOString(), action })
    } catch (e) {
      bad((e as Error).message)
    } finally {
      wait(false)
    }
  }
  if (done)
    return (
      <details className="wf-criterion">
        <summary>
          {done.action === 'dismiss'
            ? 'Dismissed'
            : done.action === 'revise'
              ? 'Revision needed'
              : 'Deferred'}{' '}
          · {f.summary}
        </summary>
        <Evidence f={f} />
        <p>
          {done.by} · {done.finding.reason} {done.finding.verified_by}
        </p>
        <button className="link" onClick={copy}>
          Copy finding to feedback
        </button>
      </details>
    )
  return (
    <div className="wf-criterion stack" data-testid="panel-finding">
      <Evidence f={f} />
      <div>
        <button className="link" onClick={copy}>
          Copy finding to feedback
        </button>
      </div>
      <label>
        What did you verify?
        <textarea
          data-testid="panel-reason"
          rows={2}
          value={reason}
          onChange={(e) => set(e.target.value)}
          placeholder="Explain your decision in your own words."
        />
      </label>
      <label>
        Evidence for a revision
        <input
          data-testid="panel-support"
          value={source}
          onChange={(e) => locate(e.target.value)}
          placeholder="Protocol page, prompt clause or R check ID"
        />
      </label>
      {f.needs_r && (
        <small>
          A proposed calculation needs an independent check. Defer it or dismiss the suggestion.
        </small>
      )}
      <div className="actions">
        <button
          className="btn"
          data-testid="panel-revise"
          disabled={busy || !reason.trim() || !source.trim() || f.needs_r}
          onClick={() => void decide('revise')}
        >
          Request revision
        </button>
        <button
          className="btn"
          data-testid="panel-dismiss"
          disabled={busy || !reason.trim()}
          onClick={() => void decide('dismiss')}
        >
          Dismiss
        </button>
        <button
          className="btn"
          data-testid="panel-defer"
          disabled={busy || !reason.trim()}
          onClick={() => void decide('defer')}
        >
          Defer
        </button>
      </div>
      <ErrorBox error={error} />
    </div>
  )
}

export function PanelHistory({ runs }: { runs?: PanelRun[] }) {
  if (!runs?.length) return null
  return (
    <details className="wf-criterion rp">
      <summary>Previous panel reports · {runs.length}</summary>
      {runs.map((r) => (
        <details key={r.id}>
          <summary>
            v{r.revision} · {r.by} · {stamp(r.at)} · {r.value.reviewers.length} reviewers ·{' '}
            {r.value.findings.length} findings
          </summary>
          <small>
            {r.external ? 'Imported replies' : r.receipts[0]?.model} · {r.requestHash}
          </small>
          {r.value.findings.map((f) => (
            <div key={f.id} className="wf-finding">
              <Evidence f={f} />
              <p>
                {r.decisions[f.id]?.by} · {r.decisions[f.id]?.action || 'No decision'} ·{' '}
                {r.decisions[f.id]?.finding.reason}
              </p>
            </div>
          ))}
        </details>
      ))}
    </details>
  )
}

export function Numbers({ s, trial, update, locked = false }: Props & { locked?: boolean }) {
  const { user } = useApp()
  return (
    <RChecks
      question={question(s)}
      promptId={promptKey(s)}
      evidence={s.draft.evidence}
      trial={trial}
      revision={reviewVersion(s)}
      reviewer={user}
      readOnly={locked}
      value={s.rChecks}
      onChange={(rChecks) => update({ rChecks, checked: false, checks: [] })}
      onFeedback={
        locked || s.step === 2
          ? undefined
          : (text, criterionId) =>
              update({ note: [s.note, text].filter(Boolean).join('\n'), target: criterionId })
      }
    />
  )
}

export function ReviewPanel(props: Props & { locked?: boolean }) {
  const { s, trial, update, locked } = props
  const { user } = useApp()
  const [pendingPreview, show] = useState<{
    external: boolean
    preview: Preview
    payload: { context: string }
  }>()
  const [busy, wait] = useState(false),
    [error, bad] = useState('')
  const r = checkedR(s, trial),
    run = currentPanel(s, trial)
  const prior = s.panels?.length
  const [selected, select] = useState('')
  const [seeDecisions, setSeeDecisions] = useState(false)
  const waiting = run ? pending(run) : []
  const active = waiting.find((f) => f.id === selected) || waiting[0]
  const inputReady = verifiedProtocol(trial, s.draft.evidence)
  const q = question(s)
  const reasons = !inputReady
    ? 'Select protocol passages above.'
    : s.rChecks?.rows.length && !r
      ? 'Run the current R inputs before starting the panel.'
      : ''
  async function contextHash() {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(snapshot(s, trial)))
    return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  async function prepare(external = false) {
    wait(true)
    bad('')
    try {
      const payload = { ...panelInput(s, trial), offline: external, context: await contextHash() }
      const preview = await request<Preview>('panel-preview', payload)
      show({ external, preview, payload })
    } catch (e) {
      bad((e as Error).message)
    } finally {
      wait(false)
    }
  }
  async function finish(delivery: object) {
    const { payload, external, preview } = pendingPreview!
    if (payload.context !== (await contextHash()))
      throw Error('The question or checks changed. Close and prepare a fresh preview.')
    const result = await request<PanelResult>(external ? 'panel-import' : 'panel-run', {
      ...payload,
      ...delivery,
    })
    const record: PanelRun = {
      ...result,
      external,
      id: crypto.randomUUID(),
      by: user,
      at: new Date().toISOString(),
      revision: s.revision,
      requestHash: preview.requestHash,
      snapshot: snapshot(s, trial),
      decisions: {},
    }
    update({
      panels: [record, ...(s.panels || [])],
      manualPanel: undefined,
      checked: false,
      checks: [],
    })
    show(undefined)
  }
  return (
    <section className="wf-card rp stack" data-testid="review-panel" tabIndex={-1}>
      <div className="between">
        <h2>
          <UsersRound size={20} /> Review checks · {promptKey(s)} · v{s.revision}
        </h2>
        <span className="rp-count">
          {s.draft.evidence.length} passages ·{' '}
          {r ? r.checks.length + ' R checks' : 'No current R report'}
        </span>
      </div>
      <div className="wf-cols">
        <div className="stack">
          <h3>1 · Recalculate in R</h3>
          <p>
            {q.kind === 'derivation_required'
              ? 'Check each calculated value against an independently entered target and tolerance.'
              : 'For extraction only, skip this unless a number needs checking.'}
          </p>
          <Numbers {...props} />
        </div>
        <div className="stack">
          <h3>
            2 ·{' '}
            {(run ? run.value.reviewers.length === 3 : prior)
              ? 'Re-review with 3 agents'
              : 'Review with 5 agents'}
          </h3>
          <p>
            Each reviewer sees this question, its private rubric, linked excerpts and any R results.
            They check evidence, coverage, testing paths, calculations and grading. You decide which
            findings matter.
          </p>
          {prior && !run ? (
            <small>
              Fresh contexts revisit open issues. A dismissed finding returns only with new
              evidence. Earlier reports remain in your checkpoints.
            </small>
          ) : null}
          {!locked && !run && (
            <>
              <div className="actions">
                <button
                  className="btn brandbtn"
                  data-testid="panel-preview"
                  disabled={!!reasons || busy}
                  onClick={() => void prepare()}
                >
                  Preview {prior ? 3 : 5} requests
                </button>
                <button
                  className="btn"
                  data-testid="panel-external"
                  disabled={!!reasons || busy}
                  onClick={() => void prepare(true)}
                >
                  External panel
                </button>
              </div>
              {busy && <p role="status">Rechecking inputs and preparing requests…</p>}
              <small>
                {reasons ||
                  'Optional. Check the full preview before sending. Use External panel to export a private packet or load completed replies.'}
              </small>
              {prior ? (
                <label>
                  Manual review instead · record your reason and independent checks
                  <textarea
                    value={
                      s.manualPanel?.snapshot === snapshot(s, trial) ? s.manualPanel.reason : ''
                    }
                    onChange={(e) =>
                      update({
                        manualPanel: {
                          reason: e.target.value,
                          snapshot: snapshot(s, trial),
                          by: user,
                        },
                        checked: false,
                      })
                    }
                  />
                </label>
              ) : null}
              <ErrorBox error={error} />
            </>
          )}
          {locked && <p>Switch to an independent reviewer to run checks.</p>}
          {run && (
            <div className="stack" data-testid="panel-results">
              <div className="rp-status">
                <CheckCircle2 size={17} /> {run.value.reviewers.length} reviews ·{' '}
                {run.external ? 'Imported replies' : run.receipts[0]?.model} · {pending(run).length}{' '}
                pending
              </div>
              <small>
                Roles · {run.value.reviewers.join(' / ')} · {run.value.findings.length} findings ·{' '}
                {run.value.suppressed.length} previously dismissed
              </small>
              {!!run.value.missing_checks.length && (
                <p className="warning">Missing R checks · {run.value.missing_checks.join(', ')}</p>
              )}
              {!!run.value.failed_checks.length && (
                <p className="warning">Outside tolerance · {run.value.failed_checks.join(', ')}</p>
              )}
              <h3>3 · Verify findings and write feedback</h3>
              <p>
                {run.value.findings.length
                  ? 'Request a revision for confirmed defects. Dismiss unsupported claims. Defer a separate follow-up with a reason.'
                  : 'No new findings. Independently check the wording, evidence and calculations before deciding.'}
              </p>
              {active && !locked && (
                <label>
                  Next finding · {run.value.findings.length - waiting.length} of{' '}
                  {run.value.findings.length} decided
                  <select
                    data-testid="panel-queue"
                    value={active.id}
                    onChange={(e) => select(e.target.value)}
                  >
                    {waiting.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.reviewers.join('/')} · {f.severity} · {f.summary.slice(0, 68)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!locked && Object.keys(run.decisions).length > 0 && (
                <button
                  className="link"
                  aria-expanded={seeDecisions}
                  onClick={() => setSeeDecisions(!seeDecisions)}
                >
                  {seeDecisions ? 'Hide' : 'Show'} recorded decisions ·{' '}
                  {Object.keys(run.decisions).length}
                </button>
              )}
              {run.value.findings
                .filter((f) => locked || f === active || (seeDecisions && run.decisions[f.id]))
                .sort((a, b) => Number(b === active) - Number(a === active))
                .map((f) =>
                  locked ? (
                    <Evidence f={f} key={f.id} />
                  ) : (
                    <Decision
                      f={f}
                      key={run.id + f.id}
                      done={run.decisions[f.id]}
                      save={(entry) => {
                        const decisions = { ...run.decisions, [f.id]: entry }
                        select('')
                        update({
                          panels: [{ ...run, decisions }, ...s.panels!.slice(1)],
                          checked: false,
                          checks: [],
                        })
                      }}
                      copy={() => {
                        const report = f.reports[0]
                        const match = q.criteria.find(
                          (c) => report.before && c.text.includes(report.before),
                        )
                        const text = [f.summary, report.proposed_fix || report.question]
                          .filter(Boolean)
                          .join(' ')
                        update({
                          note: s.note.includes(text)
                            ? s.note
                            : [s.note, text].filter(Boolean).join('\n'),
                          target: match?.id || 'prompt',
                        })
                      }}
                    />
                  ),
                )}
            </div>
          )}
          <PanelHistory runs={run ? s.panels?.slice(1) : s.panels} />
        </div>
      </div>
      {pendingPreview && (
        <Inspect {...pendingPreview} close={() => show(undefined)} complete={finish} />
      )}
    </section>
  )
}
