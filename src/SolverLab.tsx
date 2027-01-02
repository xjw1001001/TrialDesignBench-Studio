import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Download, Loader2, Play } from 'lucide-react'
import {
  createSolver,
  hash,
  publicQuestion,
  type SolverInput,
  type Request as SolverRequest,
  type FallbackField,
  type Result,
} from '../packages/tdb-solver/index.js'
import { mountSolver } from '../packages/tdb-solver/web.js'
import { FigureCoverage } from './guided/FigureCoverage'
import { useApp, PageTitle, ErrorBox, download, nav, stamp } from './core'
import type { HarborPair } from './harbor'
import { harborPoints, harborVersion, pairedResult, sameContract } from './harborFeedbackData'
import { scoringVersion } from './scoringVersion'
import { solverRows } from './solverFeedbackData'
import type { SolverAttempt } from './solverTypes'
import './harborLab.css'

type Config = {
  ready: boolean
  host: string
  kind: 'chatgpt' | 'openai' | 'compatible'
  keySource?: 'none' | 'environment' | 'session'
  models: { answer: string }
  plan?: {
    active: string
    granted: boolean
    email?: string
    profiles: { id: string; label: string }[]
  }
}
function connected(cfg: Config | null) {
  return !!(
    cfg?.ready &&
    cfg.models.answer &&
    (cfg.kind !== 'chatgpt' || (cfg.plan?.active && cfg.plan.granted))
  )
}
type Packet = { requestHash: string }
type View = { attempt: SolverAttempt; packet?: Packet }
type Source = SolverInput & Pick<HarborPair, 'protocolHash' | 'taskHash' | 'rubricHash'>
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Unable to complete this operation.'
const single = (op: string) => '/api/harbor-single/' + op
const route = (pair: HarborPair, a?: SolverAttempt) => 'solver/' + pair.id + (a ? '/' + a.id : '')
const feedback = (a: SolverAttempt) => '#feedback?question=harbor-' + a.pairId + '&attempt=' + a.id
async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Studio-Client': 'local', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await r.json().catch(() => null)
  if (!r.ok || !result) throw Error(result?.detail || 'Check the local Studio server.')
  return result
}

function storeAttempt(edit: ReturnType<typeof useApp>['edit'], pair: HarborPair, a: SolverAttempt) {
  if (
    pair.id !== a.pairId ||
    !sameContract(pair, a) ||
    pair.taskHash !== a.taskHash ||
    pair.protocolHash !== a.protocolHash ||
    pair.rubricHash !== a.rubricHash
  )
    throw Error('The source comparison changed. Reopen the saved result.')
  edit((data) => ({
    ...data,
    projects: data.projects.map((p) => {
      if (!p.harborPairs?.some((h) => h.id === pair.id)) return p
      const list = p.solverAttempts || []
      if (list.some((s) => s.id === a.id && ['failed', 'scored'].includes(s.status)))
        throw Error('This attempt is closed.')
      return { ...p, solverAttempts: [a, ...list.filter((s) => s.id !== a.id)] }
    }),
  }))
}
async function modelCall(config: Config, req: SolverRequest) {
  const body = {
    operation: 'solver',
    payload: { stage: req.stage, content: req.content, version: req.version },
  }
  const preview = await api<{
    ticket: string
    model: string
    system: string
    content: string
    schema: object
    status: Config
  }>('/api/ai/preview', body)
  if (
    !connected(preview.status) ||
    preview.model !== config.models.answer ||
    preview.status.models.answer !== config.models.answer ||
    preview.status.host !== config.host ||
    preview.status.kind !== config.kind ||
    preview.status.keySource !== config.keySource ||
    (config.kind === 'chatgpt' &&
      (preview.status.plan?.active !== config.plan?.active ||
        preview.status.plan?.email !== config.plan?.email)) ||
    preview.system !== req.system ||
    preview.content !== req.content ||
    JSON.stringify(preview.schema) !== JSON.stringify(req.schema)
  )
    throw Error(
      'Connection, account, model or instructions changed. Reopen the solver before sending.',
    )
  const reply = await api<{
    value: Record<string, string>
    receipt: {
      model: string
      inputTokens: number | null
      outputTokens: number | null
      fallback?: FallbackField[]
    }
  }>('/api/ai/run', { ...body, ticket: preview.ticket, confirm: true })
  const { model, inputTokens, outputTokens, fallback } = reply.receipt
  return { value: reply.value, model, inputTokens, outputTokens, fallback }
}

function Workbench({ input, pair }: { input: SolverInput; pair?: HarborPair }) {
  const { edit } = useApp()
  const host = useRef<HTMLDivElement>(null)
  const [externalModel, setExternalModel] = useState('')
  const [imported, loadExternal] = useState(false)
  const [error, fail] = useState(''),
    [config, setConfig] = useState<Config | null>(),
    [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true,
      cleanup: (() => void) | undefined
    void api<Config>('/api/ai/status')
      .then(async (cfg) => {
        if (!live) return
        setConfig(cfg)
        if (!connected(cfg)) return
        const stop = await mountSolver(host.current!, {
          input,
          model: cfg.models.answer,
          endpoint: cfg.host,
          provider: (req) => modelCall(cfg, req),
          onResult: setResult,
        })
        if (live) cleanup = stop
        else stop()
      })
      .catch((e) => {
        if (live) {
          setConfig(null)
          fail(message(e))
        }
      })
    return () => {
      live = false
      cleanup?.()
    }
  }, [input])
  async function replay() {
    if (!pair || !result || busy) return
    setBusy(true)
    fail('')
    try {
      const view = await api<View>(single('replay'), { pairId: pair.id, ...result, confirm: true })
      storeAttempt(edit, pair, view.attempt)
      nav(route(pair, view.attempt))
    } catch (e) {
      fail(message(e))
      setBusy(false)
    }
  }
  return (
    <>
      <section className="hb-card stack">
        <div className="between">
          <h2>
            {input.question.id} {pair ? '· v' + pair.revision : ''} ·{' '}
            {input.question.design_element}
          </h2>
          <button
            type="button"
            className="btn"
            data-testid="solver-input"
            onClick={() => download('public-solver-input.json', input)}
          >
            <Download />
            Public solver input
          </button>
        </div>
        <p>{input.question.question}</p>
        <small>
          {pair
            ? 'Same protocol and question as the saved pair. The independent solver selects its own pages.'
            : 'Practice run. Choose a scored Harbor pair to compare results.'}{' '}
          Only the question, selected protocol text and prior solver outputs enter the requests.
        </small>
        <FigureCoverage pages={input.pages} />
      </section>
      {config?.kind === 'chatgpt' && connected(config) && (
        <section className="hb-card stack">
          <h2>
            Using ChatGPT plan ·{' '}
            {config.plan?.profiles.find((p) => p.id === config.plan?.active)?.label ||
              'Selected account'}
          </h2>
          <p>
            Each of the six calls uses your ChatGPT plan or available credits. Review the request
            before confirming each call.
          </p>
        </section>
      )}
      {config !== undefined && !connected(config) && (
        <section className="hb-card stack">
          <h2>Connect an answering model</h2>
          <p>
            In AI settings, choose a ChatGPT plan or a direct API connection, select the answering
            model and allow six calls for one complete attempt. Then reopen this page.
          </p>
          <a className="btn" href="#ai">
            AI settings <ArrowRight />
          </a>
        </section>
      )}
      {pair && !result && config !== undefined && !connected(config) && (
        <details className="hb-card">
          <summary>Import a completed Web Client run without an API connection</summary>
          <div className="stack">
            <label>
              Model ID used by the Web Client
              <input
                value={externalModel}
                onChange={(e) => setExternalModel(e.target.value)}
                autoComplete="off"
                placeholder="Use the original request model ID"
              />
            </label>
            <label>
              Final checkpoint · all six calls
              <input
                type="file"
                accept=".json"
                disabled={!externalModel.trim() || busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  e.target.value = ''
                  setBusy(true)
                  fail('')
                  try {
                    if (file.size > 1024 ** 2) throw Error('Choose a checkpoint below 1 MiB.')
                    const session = await createSolver(input, {
                      model: externalModel.trim(),
                      checkpoint: JSON.parse(await file.text()),
                    })
                    const answer = session.result()
                    if (!answer) throw Error('Finish all six calls in the Web Client first.')
                    loadExternal(true)
                    setResult(answer)
                  } catch (e) {
                    fail(e instanceof SyntaxError ? 'Choose a checkpoint in JSON.' : message(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            </label>
          </div>
        </details>
      )}
      <div ref={host} style={{ minWidth: 0 }} />
      {result && pair && (
        <section className="hb-card stack">
          <h2>Replay the saved submission in Harbor</h2>
          {imported && (
            <details>
              <summary>Imported answer and R code · {result.trace.model}</summary>
              <pre>{JSON.stringify(result.answer.output, null, 2)}</pre>
              <pre>{result.answer.code}</pre>
            </details>
          )}
          <p>
            Only this new R script runs twice in a disconnected container. The other two trials and
            their scores stay unchanged. Browser receipts describe the calls and cannot certify
            model identity.
          </p>
          <div className="actions">
            <button
              data-testid="solver-replay"
              className="btn brandbtn"
              disabled={busy}
              onClick={replay}
            >
              <Play />
              Confirm R replay
            </button>
          </div>
        </section>
      )}
      <ErrorBox error={error} />
    </>
  )
}

function Fresh({ pair }: { pair: HarborPair }) {
  const [input, set] = useState<SolverInput>(),
    [error, fail] = useState('')
  useEffect(() => {
    let live = true
    void api<Source>(single('preview'), { pairId: pair.id })
      .then(async (s) => {
        if (
          s.taskHash !== pair.taskHash ||
          s.rubricHash !== pair.rubricHash ||
          s.protocolHash !== pair.protocolHash ||
          (await hash(s.pages)) !== s.protocolHash
        )
          throw Error('The input no longer matches the historical pair.')
        if (live) set({ pages: s.pages, question: s.question })
      })
      .catch((e) => {
        if (live) fail(message(e))
      })
    return () => {
      live = false
    }
  }, [pair.id])
  return input ? (
    <Workbench input={input} pair={pair} />
  ) : error ? (
    <ErrorBox error={error} />
  ) : (
    <p>Checking the public question and protocol…</p>
  )
}

function Attempt({ pair, saved }: { pair: HarborPair; saved: SolverAttempt }) {
  const { edit } = useApp()
  const [view, set] = useState<View>({ attempt: saved }),
    [reply, judge] = useState<object>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [retry, refresh] = useState(0)
  const a = view.attempt
  const blocked = (a.status === 'running' || a.status === 'replayed') &&
    (!sameContract(pair, a) || harborVersion(a) !== scoringVersion())
  const store = useRef(edit)
  store.current = edit
  useEffect(() => {
    if (blocked || (a.status !== 'running' && (a.status !== 'replayed' || view.packet))) return
    let live = true,
      timer = 0
    async function poll() {
      try {
        const v = await api<View>(single('status'), { id: a.id })
        if (!live) return
        if (v.attempt.id !== a.id || !sameContract(a, v.attempt))
          throw Error('The attempt or scoring contract changed.')
        if (v.attempt.status !== a.status) storeAttempt(store.current, pair, v.attempt)
        set(v)
        if (v.attempt.status === 'running') timer = window.setTimeout(poll, 1800)
      } catch (e) {
        if (live) fail(message(e))
      }
    }
    void poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [a.id, a.status, blocked, retry, !!view.packet])
  async function grade() {
    if (!reply || busy) return
    wait(true)
    fail('')
    try {
      const v = await api<View>(single('grade'), { id: a.id, reply, confirm: true })
      if (v.attempt.id !== a.id) throw Error('Unexpected attempt.')
      storeAttempt(edit, pair, v.attempt)
      set(v)
    } catch (e) {
      fail(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <section className="hb-card stack">
        <div className="between">
          <h2>
            {pair.promptId} · v{pair.revision} · {a.trace.model}
          </h2>
          <span className="hb-tag">{a.status}</span>
        </div>
        <p>{pair.prompt}</p>
        {a.trace.calls.map(
          (call) =>
            call.fallback && (
              <p key={call.stage} className="warning">
                Local values filled blank {call.stage} fields ({call.fallback.join(', ')}).
                {call.stage === 'plan'
                  ? ' Only the public question was used.'
                  : ' Extraction needs no formula.'}
              </p>
            ),
        )}
        <details>
          <summary>Six API receipts · {a.trace.sourcePages.length} pages selected</summary>
          <pre>{JSON.stringify(a.trace, null, 2)}</pre>
        </details>
        <details>
          <summary>Submitted answer and R script</summary>
          <pre>{JSON.stringify(a.answer.output, null, 2)}</pre>
          <pre>{a.answer.code}</pre>
        </details>
        {blocked && <p className="warning">Reopen this saved attempt with its original scoring version to resume.</p>}
        {!blocked && a.status === 'running' && (
          <p>
            <Loader2 className="spin" /> Running two checks in Harbor…
          </p>
        )}
        {a.replay && (
          <details>
            <summary>
              Harbor {a.replay.harborVersion} · {a.replay.status} · execution reward{' '}
              {a.replay.reward}
            </summary>
            <small>
              Trial {a.replay.trialId} · {a.replay.imageId}
            </small>
            <pre>{a.replay.reason || a.replay.stdout}</pre>
          </details>
        )}
        {a.message && <div className="warning">{a.message}</div>}
      </section>
      {!blocked && view.packet && (
        <section className="hb-card stack" data-testid="solver-judge">
          <h2>Blind grading</h2>
          <p className="warning">
            This packet includes private criteria. Give it only to an authorized independent judge.
            Never send it to a solver or publish it.
          </p>
          <p>
            Use a fresh session with the same judge settings as the original pair. Return the
            request hash, one verdict per criterion in order, rationale and exact quotes.
          </p>
          <small>Original judge · {pair.judge}</small>
          <div className="actions">
            <button
              data-testid="solver-packet"
              className="btn"
              onClick={() =>
                download(
                  'private-judge-' + view.packet!.requestHash.slice(0, 12) + '.json',
                  view.packet,
                )
              }
            >
              <Download />
              Download blind packet
            </button>
          </div>
          <label>
            Import judgment JSON
            <input
              type="file"
              data-testid="solver-judgment"
              accept=".json"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0]
                judge(undefined)
                fail('')
                if (!file) return
                try {
                  if (file.size > 8 * 1024 ** 2) throw Error('Judgment exceeds 8 MiB.')
                  const value = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
                  if (
                    value?.requestHash !== view.packet?.requestHash ||
                    !Array.isArray(value?.results)
                  )
                    throw Error('Choose the reply to this packet.')
                  judge(value)
                } catch (err) {
                  fail(err instanceof SyntaxError ? 'The reply must be JSON.' : message(err))
                }
              }}
            />
          </label>
          {reply && (
            <details>
              <summary>Preview verdicts</summary>
              <pre>{JSON.stringify(reply, null, 2)}</pre>
            </details>
          )}
          <div className="actions">
            <button
              className="btn brandbtn"
              data-testid="solver-grade"
              disabled={!reply || busy}
              onClick={grade}
            >
              Score and save
            </button>
          </div>
        </section>
      )}
      {a.score && (solverRows(pair, a).length ? (
        <section className="hb-card stack">
          <h2>
            API-only solver · {harborPoints(a.score)}
          </h2>
          <p>
            Compare the three submissions on the same rubric. A historical comparison cannot isolate
            a model or workflow effect.
          </p>
          <div>
            <a className="btn brandbtn" data-testid="solver-results" href={feedback(a)}>
              Open three-way feedback <ArrowRight />
            </a>
          </div>
        </section>
      ) : <p className="warning">Saved score preserved. The scoring version, rubric or weights could not be verified.</p>)}
      {error && (
        <>
          <ErrorBox error={error} />
          {!view.packet && (
            <button
              className="btn"
              onClick={() => {
                fail('')
                refresh((n) => n + 1)
              }}
            >
              Retry status
            </button>
          )}
        </>
      )}
    </>
  )
}
function Pick() {
  const { project, trials } = useApp()
  const [study, select] = useState(''),
    [question, type] = useState(''),
    [kind, choose] = useState<'extraction_only' | 'derivation_required'>('derivation_required')
  const [input, set] = useState<SolverInput>(),
    [error, fail] = useState('')
  const pairs = project.harborPairs?.filter((p) => p.status === 'scored') || []
  const docs = trials.filter((t) => t.workflowProtocol?.sections.length)
  if (input)
    return (
      <>
        <div>
          <button className="btn" onClick={() => set(undefined)}>
            Choose another question
          </button>
        </div>
        <Workbench input={input} />
      </>
    )
  return (
    <>
      <section className="hb-card stack">
        <h2>Compare with a scored Harbor pair</h2>
        <p>
          Reuse the approved question and protocol, answer through the API, then replay one new
          submission and compare all three grades.
        </p>
        {pairs.map((p) => (
          <a className="hb-history" key={p.id} href={'#' + route(p)}>
            <b>
              {trials.find((t) => t.id === p.trialId)?.name} · {p.promptId} · v{p.revision}
            </b>
            <small>{stamp(p.created)}</small>
            <ArrowRight />
          </a>
        ))}
        {!pairs.length && (
          <div>
            <a className="btn" href="#harbor">
              Create a Harbor pair <ArrowRight />
            </a>
          </div>
        )}
      </section>
      <section className="hb-card stack">
        <h2>Try a protocol and question</h2>
        {docs.length ? (
          <>
            <label>
              Verified protocol
              <select value={study} onChange={(e) => select(e.target.value)}>
                <option disabled value="">
                  Select a study
                </option>
                {docs.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Question
              <textarea
                rows={4}
                maxLength={16000}
                value={question}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            <label>
              Answer type
              <select value={kind} onChange={(e) => choose(e.target.value as typeof kind)}>
                <option value="derivation_required">Derivation required</option>
                <option value="extraction_only">Extraction only</option>
              </select>
            </label>
            <div>
              <button
                className="btn brandbtn"
                disabled={!question.trim() || !study}
                onClick={async () => {
                  const doc = docs.find((t) => t.id === study)!.workflowProtocol!,
                    pages = doc.sections.map((s) => s.text)
                  if ((await hash(pages)) !== doc.hash) {
                    fail('Check the original protocol first.')
                    return
                  }
                  set({ question: publicQuestion(question.trim(), { kind }), pages })
                }}
              >
                Preview API workflow
              </button>
            </div>
            <ErrorBox error={error} />
          </>
        ) : (
          <p>
            Pin a protocol in{' '}
            <a className="link" href="#workflow">
              Guided workflows
            </a>{' '}
            to enter your own question here.
          </p>
        )}
      </section>
    </>
  )
}

export function SolverLab({ pairId, attemptId }: { pairId?: string; attemptId?: string }) {
  const { project } = useApp()
  const pair = project.harborPairs?.find((p) => p.id === pairId && p.status === 'scored')
  const history = project.solverAttempts?.filter((a) => a.pairId === pairId) || []
  const saved = history.find((a) => a.id === attemptId)
  const canStart = pair && pairedResult(pair) && harborVersion(pair) === scoringVersion()
  return (
    <div className="hb-lab" data-testid="solver-lab">
      <PageTitle
        title="API-only solver"
        description="Answer from a protocol and a public question in six fixed model calls."
      >
        {pair && canStart && attemptId && (
          <a className="btn" href={'#' + route(pair)}>
            New attempt
          </a>
        )}
        <a className="link" href="#lab">
          Evaluation lab <ArrowRight />
        </a>
      </PageTitle>
      {!pairId ? (
        <Pick />
      ) : !pair || (attemptId && !saved) ? (
        <a className="link" href="#solver">
          Comparison unavailable. Choose a saved pair.
        </a>
      ) : saved ? (
        <Attempt pair={pair} saved={saved} />
      ) : !canStart ? (
        <p className="warning">Choose a verified pair from the active scoring version to start another attempt.</p>
      ) : (
        <Fresh pair={pair} />
      )}
      {pair && !!history.length && (
        <section className="hb-card stack">
          <h2>Saved submissions</h2>
          {history.map((a) => (
            <a className="hb-history" key={a.id} href={'#' + route(pair, a)}>
              <b>
                {a.trace.model} · {stamp(a.created)}
              </b>
              <small>{a.status}</small>
              <ArrowRight />
            </a>
          ))}
        </section>
      )}
    </div>
  )
}
