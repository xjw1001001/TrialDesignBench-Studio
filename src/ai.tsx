import { useState, useEffect, useRef } from 'react'
import {
  Sparkles,
  ShieldCheck,
  SlidersHorizontal,
  RefreshCw,
  Loader2,
  Send,
  ArrowLeft,
  KeyRound,
  ArrowUpRight,
  CheckCircle2,
} from 'lucide-react'
import { Modal, PageTitle, ErrorBox, stamp } from './core'
import { difficultyLabel } from './authoring'
import './ai.css'

export type Operation =
  | 'figure'
  | 'study_set'
  | 'evidence'
  | 'decision'
  | 'questions'
  | 'answer'
  | 'judge'
  | 'compose'
  | 'match'
  | 'consult'
  | 'critic'
type Role = 'author' | 'answer' | 'judge'
export type Receipt = {
  id: string
  time: string
  operation: Operation
  billing?: 'chatgpt' | 'openai' | 'compatible'
  model: string
  requestedModel: string
  host: string
  inputTokens: number | null
  outputTokens: number | null
  elapsedMs: number
  status: 'completed' | 'failed'
  requestHash: string
}
export type AIResult = { value: any; receipt: Receipt }
type Status = {
  kind: 'openai' | 'compatible' | 'chatgpt'
  plan: {
    active: string
    email: string
    profiles: { id: string; label: string }[]
    granted: boolean
    models: { slug: string; display_name: string }[]
    message: string
    welcome: boolean
    paused: boolean
    signedIn: boolean
  }
  host: string
  keySource: 'none' | 'environment' | 'session'
  models: Record<Role, string>
  limits: Record<Exclude<Operation, 'compose' | 'match' | 'consult' | 'critic' | 'evidence' | 'study_set' | 'figure'>, number>
  supportsFigure?: boolean
  supportsEvidence?: boolean
  supportsCritic?: boolean
  supportsMatch?: boolean
  supportsConsult?: boolean
  ready: boolean
  problem: string
  count: number
  ceiling: number
  busy: boolean
  recent: Receipt[]
}
type Preview = {
  ticket: string
  operation: Operation
  model: string
  system: string
  content: string
  schema: object
  maxTokens: number | null
  characters: number
  requestHash: string
  status: Status
}
const names: Record<Operation, string> = {
  figure: 'Transcribe a protocol figure',
  study_set: 'Study question set',
  evidence: 'Find protocol evidence',
  critic: 'Critic Agent',
  consult: 'Discuss the plan',
  match: 'Decision matching',
  compose: 'Question and rubric',
  decision: 'Decision draft',
  questions: 'Question drafts',
  answer: 'Model answers',
  judge: 'Rubric grading',
}
const descriptions: Record<Operation, string> = {
  figure: 'One image of the selected physical page goes to the authoring model. Check the diagram against the original before adding its text to the protocol.',
  study_set: 'One authoring request sends the selected protocol text, topics, requested count and listed prompts for duplicate checking. Confirm that you may share this material. Drafts, answers and scoring criteria stay in the local review queue until people review and contribute them.',
  evidence: 'Only the query and listed candidate passages are sent. Inspect the exact wording and confirm each source before using it.',
  critic: 'Review the question, its type, the decision rule, selected excerpts and scoring criteria below. The critic receives no separate reference answer or review notes. Check for sensitive content before sending.',
  consult:
    'The authoring model receives your question, the topic, recent discussion, selected passages and existing prompts shown below. Review the suggestions before adding a direction to your plan.',
  match:
    'The authoring model receives this draft prompt and the shortlisted questions, along with decision titles, rules, scope, exceptions and evidence excerpts. Reference answer and rubric fields are excluded. Check the outgoing text for private information. You decide which suggestions to apply.',
  compose:
    'Check the text and passages below. This single request drafts a question, answer criteria and a decision with linked excerpts. Review the draft before saving.',
  decision:
    'Only the selected passage goes to the authoring model. Review its quote and rule before creating a draft.',
  questions:
    'The authoring model receives the rule, scope, exceptions and linked evidence. Review the proposed questions before adding them.',
  answer:
    'The answering model receives the full compiled trial instruction, including the source document and public questions. Private criteria, decision notes and past answers are excluded.',
  judge:
    'The judge receives the questions, answers, generated code and private grading criteria. It does not receive the full source. Code stays inert. Studio scores the verdicts locally. Review each rationale on the scorecard.',
}
const formats = (n: number | null) => (n === null ? '—' : n.toLocaleString('en-US'))
export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(
    '/api/ai/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'X-Studio-Client': 'local', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: 'no-store' },
  )
  const json = await response.json().catch(() => null)
  if (!response.ok || !json)
    throw Error(
      typeof json?.detail === 'string'
        ? json.detail
        : 'Studio could not reach the local AI service. Check the server and retry.',
    )
  return json
}
export async function supportsCritic() {
  try {
    return (await request<Status>('status')).supportsCritic === true
  } catch {
    return false
  }
}
export async function supportsConsult() {
  try {
    return (await request<Status>('status')).supportsConsult === true
  } catch {
    return false
  }
}
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete this action.')
const settingNames: Record<Role, string> = {
  author: 'Authoring model',
  answer: 'Answering model',
  judge: 'Judge model',
}
const sampleText =
  'In this fictional trial, the primary analysis includes all randomized participants in the groups to which they were assigned.'
function UsageLink({ primary = false }: { primary?: boolean }) {
  return (
    <a
      className={primary ? 'btn brandbtn' : 'link'}
      target="_blank"
      rel="noreferrer"
      href="https://chatgpt.com/settings/usage"
    >
      Manage usage <ArrowUpRight size={14} />
    </a>
  )
}
function PlanConnection({ s, saved }: { s: Status; saved: (s: Status) => void }) {
  const p = s.plan
  const [which, pick] = useState(p.active || p.profiles[0]?.id || '')
  const [working, work] = useState(false)
  const [error, bad] = useState('')
  const [welcomed, done] = useState(false)
  const connected = s.kind === 'chatgpt'
  const selected = p.profiles.find((v) => v.id === p.active)
  async function transition(action: 'begin' | 'logout' | 'refresh' | 'ack') {
    if (working) return
    work(true)
    bad('')
    try {
      if (action === 'begin') {
        const { url } = await request<{ url: string }>('plan', { action, profile: which })
        const target = new URL(url)
        if (
          target.origin !== 'https://auth.openai.com' ||
          target.pathname !== '/api/accounts/authorize'
        )
          throw Error('Unexpected sign-in address. Check the local Studio installation.')
        window.location.assign(url)
        return
      }
      if (action === 'ack') done(true)
      const next = await request<Status>('plan', { action })
      saved(next)
      if (action === 'logout') pick(next.plan.profiles[0]?.id || '')
    } catch (e) {
      bad(errText(e))
    } finally {
      work(false)
    }
  }
  const block = working || s.busy
  return (
    <div className="plan-connect stack">
      <div className="between">
        <h2>{connected && p.granted ? 'Using ChatGPT plan' : 'ChatGPT plan'}</h2>
        {connected && (
          <span className={s.ready ? 'ai-state active' : 'ai-state'}>
            {s.ready ? 'Connected' : p.paused ? 'Paused' : 'Setup needed'}
          </span>
        )}
      </div>
      {connected ? (
        <div>
          <b>
            {selected?.label}
            {p.email && ' · ' + p.email}
          </b>
          <p className="hint">
            This connection is shared by Studio tabs on this computer. Signing out clears local
            tokens. Studio never switches to API billing when a plan call fails.
          </p>
        </div>
      ) : (
        <p className="hint">
          Use an eligible ChatGPT Plus or Pro plan for drafting, answering and grading. No API key
          required. Choose a workspace and approve plan usage on OpenAI’s sign-in page.
        </p>
      )}
      {location.hash === '#ai/sign-in-invalid' && (
        <ErrorBox error="Sign-in expired or came from a different browser. Start again in this tab." />
      )}
      {p.message && (
        <div className="warning" role="status">
          {p.message}
        </div>
      )}
      <ErrorBox error={error} />
      {p.paused && <UsageLink primary />}
      {!connected && p.profiles.length > 0 && (
        <label>
          ChatGPT registration
          <select value={which} onChange={(e) => pick(e.target.value)}>
            {p.profiles.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
            <option value="">Add a different account or workspace</option>
          </select>
        </label>
      )}
      {(!connected || !p.granted) &&
        (location.hostname === '127.0.0.1' ? (
          <button
            type="button"
            data-oai-siwc-button=""
            className="btn chatgpt-login"
            disabled={block}
            onClick={() => transition('begin')}
          >
            Continue with ChatGPT
          </button>
        ) : (
          <a className="link" href={'http://127.0.0.1:' + location.port + '/#ai'}>
            Open the local sign-in page
          </a>
        ))}
      {!connected && (
        <p className="hint">
          Tokens stay in server memory until sign-out or restart. Only a local registration record
          persists. No trial content is sent at sign-in.
        </p>
      )}
      {connected && (
        <div className="actions">
          {!p.paused && <UsageLink />}
          {p.granted && (
            <button className="btn" disabled={block} onClick={() => transition('refresh')}>
              Refresh models
            </button>
          )}
          <button className="link" disabled={block} onClick={() => transition('logout')}>
            Sign out
          </button>
        </div>
      )}
      {p.welcome && p.granted && !welcomed && (
        <Modal title="You’re using your ChatGPT plan" close={() => transition('ack')}>
          <div className="stack">
            <p>
              Eligible Studio requests now use your ChatGPT plan or available credits. Review your
              app limits in ChatGPT settings. Each model request still needs your confirmation.
            </p>
            <div className="modalfoot">
              <UsageLink />
              <button className="btn brandbtn" disabled={block} onClick={() => transition('ack')}>
                Got it
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
function Configure({ status: s, saved }: { status: Status; saved: (s: Status) => void }) {
  const [models, change] = useState(s.models),
    [limits, set] = useState(s.limits),
    [ceiling, budget] = useState(s.ceiling)
  const [working, work] = useState(false),
    [error, bad] = useState(''),
    [note, notify] = useState('')
  const key = useRef<HTMLInputElement>(null)
  async function update(clear = false) {
    if (working) return
    bad('')
    notify('')
    work(true)
    try {
      const secret = key.current?.value.trim()
      const next = await request<Status>(
        'settings',
        clear
          ? { clearKey: true }
          : { models, limits, ceiling, ...(secret ? { key: secret } : {}) },
      )
      saved(next)
      notify(clear ? 'Session key removed.' : 'Settings applied. No model request was sent.')
    } catch (e) {
      bad(errText(e))
    } finally {
      work(false)
      if (key.current) key.current.value = ''
    }
  }
  return (
    <div className="stack ai-config">
      {s.kind === 'chatgpt' ? (
        <div className="ai-connection">
          <div>
            <b>Using ChatGPT plan</b>
            <p>
              {s.plan.email || 'ChatGPT'} · {s.host}
            </p>
          </div>
          <UsageLink />
        </div>
      ) : (
        <div className="ai-connection">
          <div>
            <b>{s.kind === 'openai' ? 'OpenAI Responses' : 'OpenAI-compatible endpoint'}</b>
            <p>
              {s.host || 'Endpoint unavailable'} ·{' '}
              {s.keySource === 'environment'
                ? 'Server key'
                : s.keySource === 'session'
                  ? 'Temporary key'
                  : s.kind === 'compatible'
                    ? 'No key configured'
                    : 'Key required'}
            </p>
          </div>
          <span className={s.ready ? 'ai-state active' : 'ai-state'}>
            {s.ready ? 'Configured' : 'Setup needed'}
          </span>
        </div>
      )}
      <ErrorBox error={s.problem} />
      {s.kind === 'chatgpt' ? null : s.kind === 'openai' ? (
        <>
          <label>
            OpenAI API key
            <input
              ref={key}
              type="password"
              name="studio-private-input"
              autoComplete="off"
              spellCheck={false}
              maxLength={4096}
              placeholder={
                s.keySource === 'none'
                  ? 'Paste a key on this computer'
                  : 'Leave blank to keep the current key'
              }
            />
          </label>
          <p className="hint">
            A key entered here stays in the local server’s memory until cleared or stopped. All tabs
            on this machine use this connection. It is excluded from workspace files and backups.
          </p>
        </>
      ) : (
        <p className="hint">
          The server sets the destination and optional dedicated key. Confirm that the endpoint
          supports Chat Completions and strict JSON schemas.
        </p>
      )}
      <div className="ai-model-grid">
        {(Object.keys(settingNames) as Role[]).map((r) => (
          <label key={r}>
            {settingNames[r]}
            {s.kind === 'chatgpt' ? (
              <select
                value={models[r]}
                onChange={(e) => change({ ...models, [r]: e.target.value })}
              >
                {s.plan.models.map((m) => (
                  <option value={m.slug} key={m.slug}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                spellCheck={false}
                autoComplete="off"
                value={models[r]}
                onChange={(e) => change({ ...models, [r]: e.target.value })}
              />
            )}
          </label>
        ))}
      </div>
      <label>
        Call limit per server session
        <input
          value={ceiling}
          type="number"
          min={0}
          max={100}
          onChange={(e) => budget(+e.target.value)}
        />
      </label>
      <p className="hint">
        Used {s.count} · Set 0 to pause. A failed attempt counts. Limits reset on server restart.{' '}
        {s.kind === 'chatgpt'
          ? 'Output token caps are unavailable for ChatGPT plan requests.'
          : 'Output limits do not cap input charges.'}
      </p>
      {s.kind !== 'chatgpt' && (
        <details>
          <summary>Output token limits</summary>
          <div className="ai-limit-grid">
            {(Object.keys(limits) as (keyof typeof limits)[]).map((op) => (
              <label key={op}>
                {names[op]}
                <input
                  type="number"
                  min={256}
                  max={32768}
                  value={limits[op]}
                  onChange={(e) => set({ ...limits, [op]: +e.target.value })}
                />
              </label>
            ))}
          </div>
        </details>
      )}
      <ErrorBox error={error} />
      {note && (
        <p className="info" role="status">
          {note}
        </p>
      )}
      <div className="actions">
        {s.keySource === 'session' && (
          <button type="button" className="btn" disabled={working} onClick={() => update(true)}>
            Clear session key
          </button>
        )}
        <button type="button" className="btn brandbtn" disabled={working} onClick={() => update()}>
          <KeyRound />
          Apply settings
        </button>
      </div>
    </div>
  )
}

type ActionProps = {
  expectedModel?: string
  coverage?: boolean
  operation: Operation
  label: string
  payload: object
  onResult: (r: AIResult) => void
  onStatusChange?: () => void
  disabled?: boolean
  reason?: string
  className?: string
}
export function AIAction({
  expectedModel,
  coverage,
  operation,
  label,
  payload,
  onResult,
  onStatusChange,
  disabled,
  reason,
  className,
}: ActionProps) {
  const [input, select] = useState<object>(),
    [preview, set] = useState<Preview>(),
    [config, configure] = useState(false)
  const [error, bad] = useState(''),
    [busy, work] = useState(false),
    [running, send] = useState(false)
  const [planFailure, flagPlan] = useState(false)
  const active = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  function top() {
    panel.current?.closest('dialog')?.scrollTo(0, 0)
  }
  async function inspect(value: object) {
    select(value)
    flagPlan(false)
    set(undefined)
    bad('')
    work(true)
    configure(false)
    try {
      set(await request<Preview>('preview', { operation, payload: value }))
    } catch (e) {
      bad(
        operation === 'study_set' && errText(e) === 'Unknown AI operation.'
          ? 'Restart Studio and reconnect your AI account to generate study question sets.'
          : operation === 'match' && errText(e) === 'Unknown AI operation.'
          ? 'This server predates AI matching. You can use local suggestions now. To enable AI matching, save your work, restart Studio and reconnect your AI account.'
          : errText(e),
      )
    } finally {
      work(false)
      top()
    }
  }
  function close() {
    if (!active.current) {
      select(undefined)
      set(undefined)
      bad('')
      configure(false)
    }
  }
  async function run() {
    if (!preview || active.current || (expectedModel && preview.model !== expectedModel)) return
    active.current = true
    send(true)
    bad('')
    let result: AIResult | undefined
    try {
      result = await request<AIResult>('run', {
        operation,
        payload: input,
        ticket: preview.ticket,
        confirm: true,
      })
    } catch (e) {
      bad(errText(e))
      flagPlan(preview.status.kind === 'chatgpt')
      set(undefined)
    } finally {
      active.current = false
      send(false)
      onStatusChange?.()
      top()
    }
    if (result) {
      close()
      onResult(result)
    }
  }
  const s = preview?.status
  const wrongModel = !!expectedModel && preview?.model !== expectedModel
  const canRun = s?.ready && !s.busy && s.count < s.ceiling && !wrongModel
  return (
    <>
      <button
        type="button"
        className={className || 'btn soft'}
        title={reason}
        disabled={disabled || busy || running}
        onClick={() => inspect(payload)}
      >
        <Sparkles />
        {label}
      </button>
      {input && (
        <Modal
          title={
            config
              ? 'Connection settings'
              : (coverage ? 'Decision coverage' : names[operation]) + ' · Preview'
          }
          wide
          close={close}
        >
          <div ref={panel} className="stack ai-preview">
            {busy ? (
              <div className="ai-wait">
                <Loader2 className="spin" />
                Preparing a local preview…
              </div>
            ) : error ? (
              <>
                <ErrorBox error={error} />
                {planFailure && (
                  <div className="actions">
                    <UsageLink primary />
                    <a className="link" href="#ai" target="_blank" rel="noreferrer">
                      Open AI settings
                    </a>
                  </div>
                )}
                <p className="hint">
                  No automatic retries. For a failed model call, check the provider’s usage before
                  trying again.
                </p>
                <div className="actions">
                  <button type="button" className="btn" onClick={close}>
                    Close
                  </button>
                  <button type="button" className="btn" onClick={() => inspect(input)}>
                    Refresh preview
                  </button>
                </div>
              </>
            ) : preview && s && config ? (
              <>
                <button type="button" className="link" onClick={() => inspect(input)}>
                  <ArrowLeft />
                  Back to preview
                </button>
                <a className="link" target="_blank" rel="noreferrer" href="#ai">
                  Manage ChatGPT sign-in in AI settings <ArrowUpRight size={14} />
                </a>
                {(s.kind !== 'chatgpt' || s.plan.models.length > 0) && (
                  <Configure
                    status={s}
                    saved={() => {
                      onStatusChange?.()
                      void inspect(input)
                    }}
                  />
                )}
              </>
            ) : preview && s ? (
              <>
                <div className="ai-connection">
                  <div>
                    <b>{preview.model || 'Choose a model'}</b>
                    <p>{s.host || 'Endpoint unavailable'}</p>
                    {s.kind === 'chatgpt' && (
                      <>
                        <p>Using ChatGPT plan · {s.plan.email || 'Selected account'}</p>
                        <UsageLink />
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      configure(true)
                      top()
                    }}
                    disabled={running}
                  >
                    <SlidersHorizontal />
                    Settings
                  </button>
                </div>
                <p>
                  {'difficulty' in input &&
                    (input.difficulty === 'hard' || input.difficulty === 'standard') && (
                      <b>Question difficulty · {difficultyLabel(input.difficulty)}. </b>
                    )}
                  {coverage
                    ? 'The grading model checks each candidate rule against this draft using three coverage criteria. This sends the draft prompt, proposed and existing decision notes, and source excerpts. It does not send existing questions, reference answer fields or grading rubrics. This comparison creates no benchmark scores.'
                    : descriptions[operation]}
                </p>
                <div className="ai-metrics">
                  <div>
                    <small>Input characters</small>
                    <b>{formats(preview.characters)}</b>
                  </div>
                  <div>
                    <small>{s.kind === 'chatgpt' ? 'Usage source' : 'Max output tokens'}</small>
                    <b>{s.kind === 'chatgpt' ? 'ChatGPT' : formats(preview.maxTokens)}</b>
                  </div>
                  <div>
                    <small>Calls remaining</small>
                    <b>{Math.max(0, s.ceiling - s.count)}</b>
                  </div>
                </div>
                <details>
                  <summary>Inspect the outgoing content</summary>
                  <p className="hint">System instructions</p>
                  <pre>{preview.system}</pre>
                  <p className="hint">Input data</p>
                  <pre>{JSON.stringify(JSON.parse(preview.content), null, 2)}</pre>
                  <details>
                    <summary>Response schema</summary>
                    <pre>{JSON.stringify(preview.schema, null, 2)}</pre>
                  </details>
                </details>
                {wrongModel && <p className="warning">This screen requires {expectedModel}. Use Settings above to change the answer model before sending.</p>}
                {s.problem ? (
                  <ErrorBox error={s.problem} />
                ) : !s.ready ? (
                  <div className="info">
                    Preview only.{' '}
                    {s.kind === 'chatgpt'
                      ? s.plan.message
                      : 'Set up a connection to send this request. No trial data has left Studio.'}
                    <a href="#ai" className="link" target="_blank" rel="noreferrer">
                      Open ChatGPT settings in Studio <ArrowUpRight size={14} />
                    </a>
                    <button className="link" onClick={() => inspect(input)}>
                      Refresh preview
                    </button>
                  </div>
                ) : s.busy ? (
                  <p className="warning">Another model call is in progress.</p>
                ) : s.count >= s.ceiling ? (
                  <p className="warning">The call limit for this server session is reached.</p>
                ) : (
                  <p className="hint">
                    {s.kind === 'chatgpt'
                      ? 'This request uses your ChatGPT plan or available credits. No API key is used.'
                      : 'This sends one request to ' + s.host + ' and may incur API charges.'}{' '}
                    Check document permissions and remove confidential information. The character
                    count is not a token estimate.
                  </p>
                )}
                <div className="modalfoot">
                  <button type="button" className="btn" disabled={running} onClick={close}>
                    Cancel
                  </button>
                  {canRun ? (
                    <button type="button" className="btn brandbtn" onClick={run} disabled={running}>
                      {running ? (
                        <>
                          <Loader2 className="spin" />
                          Waiting for model…
                        </>
                      ) : (
                        <>
                          <Send />
                          Send 1 request
                        </>
                      )}
                    </button>
                  ) : s.busy ? (
                    <button type="button" className="btn" onClick={() => inspect(input)}>
                      Refresh preview
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn brandbtn"
                      onClick={() => {
                        configure(true)
                        top()
                      }}
                    >
                      Configure AI
                    </button>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </Modal>
      )}
    </>
  )
}

export function AISettings() {
  const [status, set] = useState<Status>(),
    [error, bad] = useState(''),
    [sample, show] = useState<AIResult>(),
    [n, bump] = useState(0)
  async function refresh(reset = false) {
    try {
      set(await request<Status>('status'))
      bad('')
      if (reset) bump((v) => v + 1)
    } catch (e) {
      bad(errText(e))
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const s = status
  return (
    <>
      <PageTitle
        title="AI settings"
        description="Connect a model for drafting, answering and grading."
      >
        <button className="btn" onClick={() => refresh(true)}>
          <RefreshCw />
          Refresh
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {s && (
        <div className="ai-grid">
          <div className="stack">
            {s.plan && (
              <section className="panel block">
                <PlanConnection
                  key={s.plan.active || 'signed-out'}
                  s={s}
                  saved={(next) => {
                    set(next)
                    show(undefined)
                    bump((v) => v + 1)
                  }}
                />
              </section>
            )}
            {s.kind === 'chatgpt' ? (
              s.plan.models.length > 0 && (
                <section className="panel block stack">
                  <h2>Models and limits</h2>
                  <Configure key={n} status={s} saved={set} />
                </section>
              )
            ) : (
              <details
                className="panel block plan-alternate"
                open={s.ready || s.kind === 'compatible'}
              >
                <summary>
                  {s.kind === 'compatible' ? 'Compatible endpoint' : 'OpenAI API key'}
                  {s.ready ? ' · Active' : ' · Optional'}
                </summary>
                <Configure key={n} status={s} saved={set} />
              </details>
            )}
          </div>
          <div className="stack">
            <section className="panel block stack">
              <h2>Try a short example</h2>
              <p className="hint">
                Preview a fictional passage locally. To test your authoring model, review the
                preview and send one request. No project documents are used.
              </p>
              <blockquote>{sampleText}</blockquote>
              <AIAction
                operation="decision"
                label="Preview sample"
                payload={{ passage: sampleText }}
                onResult={show}
                onStatusChange={() => void refresh(true)}
              />
              {sample && (
                <div className="info">
                  <b>
                    <CheckCircle2 size={15} /> Validated response
                  </b>
                  <p>{sample.value.rule}</p>
                  <p>Source · {sample.value.quote}</p>
                </div>
              )}
            </section>
            <section className="panel block stack">
              <h2>
                <ShieldCheck />
                What leaves Studio
              </h2>
              <p className="hint">
                Previewing stays local. Sending uses only the fields shown in the preview. A judge
                receives the private criteria. An answering model sees the full source and public
                prompts.
              </p>
              {s.kind === 'chatgpt' ? (
                <p className="hint">
                  Requests use the selected ChatGPT account. Review plan or app limits in ChatGPT.
                  No separate API key is used.
                </p>
              ) : (
                <>
                  <p className="hint">
                    Separate API billing applies when using an API key. Studio does not read your
                    balance. Eligible subscribers can claim API credits in{' '}
                    <a
                      className="link"
                      href="https://chatgpt.com/settings/billing"
                      target="_blank"
                      rel="noreferrer"
                    >
                      ChatGPT billing
                    </a>{' '}
                    and verify their{' '}
                    <a
                      className="link"
                      href="https://platform.openai.com/settings/organization/billing/credit-grants"
                      target="_blank"
                      rel="noreferrer"
                    >
                      credit grants
                    </a>{' '}
                    in the linked API organization.
                  </p>
                  <a
                    className="link"
                    href="https://developers.openai.com/api/docs/guides/chatgpt-api-credits"
                    target="_blank"
                    rel="noreferrer"
                  >
                    API credits guide <ArrowUpRight />
                  </a>
                  <a
                    className="link"
                    href="https://platform.openai.com/api-keys"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Manage OpenAI API keys <ArrowUpRight />
                  </a>
                </>
              )}
              <details>
                <summary>Use a compatible or local model</summary>
                <p className="hint">
                  Set STUDIO_AI_BASE_URL and STUDIO_AI_MODEL before starting the server. Use
                  STUDIO_AI_API_KEY if required. See README.md for the setup.
                </p>
              </details>
            </section>
          </div>
        </div>
      )}
      {s && (
        <section className="panel block ai-usage">
          <div className="between">
            <h2>Session activity</h2>
            <UsageLink />
            <span className="hint">
              {s.count} of {s.ceiling} calls used
            </span>
          </div>
          {!s.recent.length ? (
            <p className="hint">No requests sent during this server session.</p>
          ) : (
            s.recent.map((r) => (
              <div key={r.id} className="sample between">
                <div>
                  <b>
                    {names[r.operation] || (String(r.operation) === 'solver' ? 'API-only solver' : 'Review panel · ' + r.operation.replace('review_', ''))} · {r.model} ·{' '}
                    {r.billing === 'chatgpt' ? 'ChatGPT plan' : 'API'}
                  </b>
                  <p className="hint">
                    {stamp(r.time)} · {Math.round(r.elapsedMs / 100) / 10}s ·{' '}
                    {formats(r.inputTokens)} in / {formats(r.outputTokens)} out
                  </p>
                </div>
                <span className={r.status === 'completed' ? 'ai-state active' : 'ai-state'}>
                  {r.status}
                </span>
              </div>
            ))
          )}
        </section>
      )}
    </>
  )
}
