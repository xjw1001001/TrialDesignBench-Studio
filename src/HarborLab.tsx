import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  History,
  Loader2,
  LockKeyhole,
  Play,
  RefreshCw,
} from 'lucide-react'
import { download, Empty, ErrorBox, nav, PageTitle, stamp, useApp } from './core'
import { request } from './ai'
import { harborAction, type Arm, type HarborPair, type HarborView } from './harbor'
import { harborPoints, harborQuestion, harborVersion, pairedResult, sameContract } from './harborFeedbackData'
import { scoringVersion } from './scoringVersion'
import {
  confirmPlanAnswer,
  planModel,
  planSubmission,
  previewPlanAnswer,
  type PlanAnswer,
  type PlanPreview,
  type PlanStatus,
} from './harborPlan'
import { verifiedProtocol } from './guided/protocol'
import { FigureCoverage } from './guided/FigureCoverage'
import './harborLab.css'

const arms: Arm[] = ['control', 'skill']
const labels = { control: 'Without skill', skill: 'With skill' }
const stages = ['Set up', 'Collect answers', 'Replay R', 'Blind grading', 'Feedback']
const statusLabel = {
  prepared: 'Collect answers',
  answered: 'Checking replay',
  replayed: 'Ready to grade',
  scored: 'Scored',
  failed: 'Stopped',
}
const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete this action.')
const feedback = (pair: HarborPair) => '#feedback?question=harbor-' + encodeURIComponent(pair.id)
const launch = (decision: string, question: string) =>
  '#harbor?' + new URLSearchParams({ decision, question })
const pairPath = (pair: HarborPair) => 'harbor/' + encodeURIComponent(pair.id)
const percent = (v: number) => (100 * v).toFixed(1) + '%'

function usePlanStatus(enabled: boolean) {
  const [status, set] = useState<PlanStatus>()
  useEffect(() => {
    if (!enabled) return
    let live = true
    void request<PlanStatus>('status')
      .then((s) => {
        if (live) set(s)
      })
      .catch(() => {}) // External packet exchange remains available offline.
    return () => {
      live = false
    }
  }, [enabled])
  return status
}

// A repeat always gets a new identity. Never clear an earlier result when resuming.
function useRecord() {
  const { project, edit } = useApp()
  return (pair: HarborPair) => {
    edit((data) => {
      const p = data.projects.find((item) => item.id === project.id)
      if (!p || !p.trialIds.includes(pair.trialId))
        throw Error('The study is no longer in this project.')
      const prev = p.harborPairs?.find((x) => x.id === pair.id)
      if (
        prev &&
        (!sameContract(prev, pair) ||
          prev.taskHash !== pair.taskHash ||
          prev.rubricHash !== pair.rubricHash ||
          prev.skillHash !== pair.skillHash ||
          prev.questionId !== pair.questionId ||
          prev.decisionId !== pair.decisionId ||
          prev.revision !== pair.revision ||
          prev.trialId !== pair.trialId ||
          prev.protocolHash !== pair.protocolHash ||
          prev.model !== pair.model ||
          prev.judge !== pair.judge)
      )
        throw Error('This response belongs to another comparison. Reopen the saved attempt.')
      if (prev && ['scored', 'failed'].includes(prev.status))
        throw Error('This comparison is already closed. Reopen the saved result.')
      const harborPairs = [pair, ...(p.harborPairs || []).filter((x) => x.id !== pair.id)]
      return {
        ...data,
        projects: data.projects.map((item) => (item === p ? { ...item, harborPairs } : item)),
      }
    })
  }
}

function Progress({ pair }: { pair?: HarborPair }) {
  const index = !pair
    ? 0
    : pair.status === 'prepared'
      ? 1
      : pair.status === 'answered'
        ? 2
        : pair.status === 'replayed'
          ? 3
          : pair.status === 'scored'
            ? 4
            : pair.answers
              ? 2
              : 1
  return (
    <ol className="hb-steps" aria-label="Comparison checkpoints">
      {stages.map((stage, i) => (
        <li
          key={stage}
          className={i < index ? 'done' : i === index && pair?.status === 'failed' ? 'stopped' : ''}
          aria-current={i === index ? 'step' : undefined}
        >
          <span>{i < index ? <Check size={14} /> : i + 1}</span>
          {i === index && pair?.status === 'failed' ? 'Stopped' : stage}
        </li>
      ))}
    </ol>
  )
}

function Fingerprints({ pair }: { pair: HarborPair }) {
  return (
    <details>
      <summary>Run identity and versions</summary>
      <div className="stack">
        <small>
          Attempt · {pair.id} · {stamp(pair.created)}
        </small>
        <small>
          Solver · {pair.model} · Judge · {pair.judge} · setup labels
        </small>
        {pair.answerReceipts && (
          <small>ChatGPT plan · 1 call per arm · {pair.answerReceipts.control.model}</small>
        )}
        <small>Question and task · {pair.taskHash}</small>
        <small>Protocol · {pair.protocolHash}</small>
        <small>Private rubric · {pair.rubricHash}</small>
        {pair.contractHash && <small>Scoring v{pair.scoringVersion} · Contract {pair.contractHash}</small>}
        <small>
          {pair.skillName} · {pair.skillHash}
        </small>
        {pair.replay && (
          <small>
            Harbor {pair.replay.harborVersion} · {pair.replay.image} · {pair.replay.imageId}
          </small>
        )}
      </div>
    </details>
  )
}

function Setup() {
  const { trials, ds, project } = useApp()
  const save = useRecord()
  const params = new URLSearchParams(location.hash.split('?')[1])
  const choices = ds.flatMap((d) => {
    const trial = trials.find((t) => t.id === d.trialId)
    if (!trial || d.status !== 'approved' || !verifiedProtocol(trial, d.evidence)) return []
    return d.questions
      .filter((q) => harborQuestion(q))
      .map((q) => ({ d, q, trial, label: d.intake?.promptId || q.label || d.title }))
  })
  const selected = choices.find(
    ({ d, q }) => d.id === params.get('decision') && q.id === params.get('question'),
  )
  const [model, setModel] = useState(''),
    [judge, setJudge] = useState('')
  const connection = usePlanStatus(!!selected)
  const available = planModel(connection)
  const [preview, show] = useState<HarborView>()
  const [checked, confirm] = useState(false),
    [busy, wait] = useState(false),
    [error, bad] = useState('')
  function reset() {
    show(undefined)
    confirm(false)
    bad('')
  }
  async function prepare() {
    if (!selected) return
    reset()
    wait(true)
    try {
      const result = await harborAction('preview', {
        projectId: project.id,
        decisionId: selected.d.id,
        questionId: selected.q.id,
        model: model.trim(),
        judge: judge.trim(),
      })
      if (
        !result.instruction ||
        !result.skillText ||
        harborVersion(result.pair) !== scoringVersion() ||
        result.pair.questionId !== selected.q.id ||
        result.pair.decisionId !== selected.d.id ||
        result.pair.revision !== selected.d.revision
      )
        throw Error(
          'The preview does not match this revision. Wait for Studio to save, then try again.',
        )
      show(result)
    } catch (e) {
      bad(message(e))
    } finally {
      wait(false)
    }
  }
  async function start() {
    if (!checked || !preview || busy) return
    wait(true)
    bad('')
    try {
      const result = await harborAction('start', { id: preview.pair.id, confirm: true })
      if (result.pair.id !== preview.pair.id || !sameContract(preview.pair, result.pair))
        throw Error('The run or scoring contract differs from the preview.')
      save(result.pair)
      nav(pairPath(result.pair))
    } catch (e) {
      bad(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <Progress />
      <section className="hb-card stack">
        <h2>Choose one approved question</h2>
        {choices.length ? (
          <label>
            Approved revision · linked protocol · {scoringVersion() === '2' ? 'Add and Deduct criteria' : 'Add criteria'}
            <select
              data-testid="harbor-choice"
              value={selected ? launch(selected.d.id, selected.q.id) : ''}
              disabled={busy}
              onChange={(e) => {
                reset()
                location.hash = e.target.value
              }}
            >
              <option value="" disabled>
                Choose a study and question
              </option>
              {choices.map(({ d, q, trial, label }) => {
                const key = launch(d.id, q.id)
                return (
                  <option key={key} value={key}>
                    {trial.name} · {label} · v{d.revision} · {q.prompt.slice(0, 80)}
                  </option>
                )
              })}
            </select>
          </label>
        ) : (
          <Empty title="No eligible questions yet">
            <p>
              Complete peer approval with verified protocol passages and at least one Add criterion
              per dimension. {scoringVersion() === '1' && 'Scoring v1 supports Add criteria only.'}
            </p>
            <a className="btn" href="#workflow?mode=review">
              Open guided review <ArrowRight />
            </a>
          </Empty>
        )}
        {params.get('question') && !selected && (
          <p className="warning">
            The requested question is no longer eligible. Check the current version in Guided
            workflows.
          </p>
        )}
        {selected && (
          <>
            <div className="hb-side stack">
              <small>
                {selected.trial.name} · {selected.label} · v{selected.d.revision} ·{' '}
                {selected.q.element}
              </small>
              <p className="hb-lede">{selected.q.prompt}</p>
              <FigureCoverage pages={selected.trial.workflowProtocol!.sections.map((s) => s.text)} />
            </div>
            <p>
              Use two fresh solver sessions with the same model, reasoning settings and time budget.
              Only the second session gets the solving skill. Use separate judge sessions with the
              same judge settings.
            </p>
            <div className="hb-pair">
              <label>
                Solver model and settings
                <input
                  data-testid="harbor-model"
                  disabled={busy}
                  maxLength={100}
                  autoComplete="off"
                  placeholder="Model and reasoning effort"
                  value={model}
                  onChange={(e) => {
                    reset()
                    setModel(e.target.value)
                  }}
                />
              </label>
              <label>
                Judge model and settings
                <input
                  data-testid="harbor-judge"
                  disabled={busy}
                  maxLength={100}
                  autoComplete="off"
                  placeholder="Model and reasoning effort"
                  value={judge}
                  onChange={(e) => {
                    reset()
                    setJudge(e.target.value)
                  }}
                />
              </label>
            </div>
            {connection?.kind === 'chatgpt' && !connection.supportsHarborReceipts && (
              <p className="warning">
                This server predates paired call receipts. Restart Studio and sign in again before
                starting a new ChatGPT comparison. Saved results and manual file import remain available.
              </p>
            )}
            {available && (
              <div className="actions">
                <button
                  className="btn small"
                  data-testid="harbor-use-model"
                  disabled={busy || model.trim() === available}
                  onClick={() => {
                    reset()
                    setModel(available)
                  }}
                >
                  Use ChatGPT plan model · {available}
                </button>
              </div>
            )}
            <div className="between hb-foot">
              <small>
                Import external answers or enter your exact ChatGPT plan model ID to preview and
                confirm one call per arm. Blind grading uses external judge files.
              </small>
              <button
                className="btn"
                data-testid="harbor-preview"
                onClick={prepare}
                disabled={busy || !model.trim() || !judge.trim()}
              >
                {busy && !preview ? <Loader2 className="spin" /> : <ChevronRight />}Preview
                comparison
              </button>
            </div>
          </>
        )}
      </section>
      {preview && selected && (
        <section className="hb-card stack" data-testid="harbor-preview-ready">
          <div className="between">
            <h2>Inspect the two public requests</h2>
            <span className="hb-tag">Local preview</span>
          </div>
          <div className="hb-pair">
            <div className="hb-side stack">
              <h3>Shared task · both runs</h3>
              <p>One frozen question, the same source text and output format.</p>
              <details>
                <summary>
                  Read complete task · {preview.instruction!.length.toLocaleString()} characters
                </summary>
                <pre>{preview.instruction}</pre>
              </details>
            </div>
            <div className="hb-side treatment stack">
              <h3>With skill only · {preview.pair.skillName}</h3>
              <p>Additional instructions for the treatment session.</p>
              <details>
                <summary>Read complete skill</summary>
                <pre>{preview.skillText}</pre>
              </details>
            </div>
          </div>
          <Fingerprints pair={preview.pair} />
          <label className="hb-check">
            <input
              type="checkbox"
              data-testid="harbor-confirm"
              checked={checked}
              disabled={busy}
              onChange={(e) => confirm(e.target.checked)}
            />
            I checked both requests for private grading information. Start two local Harbor
            environments in Docker and wait for my answers.
          </label>
          <div className="between hb-foot">
            <small>
              Have both solver sessions ready before starting. Each Harbor environment waits up to
              15 minutes for its answer after releasing its packet.
            </small>
            <button
              data-testid="harbor-start"
              className="btn brandbtn"
              disabled={!checked || busy}
              onClick={start}
            >
              {busy ? <Loader2 className="spin" /> : <Play />}Start Harbor pair
            </button>
          </div>
        </section>
      )}
      <ErrorBox error={error} />
    </>
  )
}

type Imported = { requestHash: string; [key: string]: unknown }
function FileTransfer({
  title,
  detail,
  packet,
  name,
  downloadId,
  uploadId,
  submit,
  busy,
  privatePacket = false,
}: {
  title: string
  detail: string
  packet: { requestHash: string }
  name: string
  downloadId: string
  uploadId: string
  submit: (v?: Imported) => void
  busy: boolean
  privatePacket?: boolean
}) {
  const [ready, set] = useState<Imported>(),
    [error, bad] = useState('')
  const latest = useRef(0)
  async function load(f: File) {
    const rev = ++latest.current
    submit(undefined)
    set(undefined)
    bad('')
    try {
      const max = privatePacket ? 8 : 1
      if (f.size > max * 1024 * 1024) throw Error('Choose a JSON reply up to ' + max + ' MiB.')
      const raw = JSON.parse((await f.text()).replace(/^\uFEFF/, ''))
      if (!raw || raw.requestHash !== packet.requestHash)
        throw Error('This request hash does not match. Use the reply to this specific packet.')
      if (
        privatePacket
          ? !Array.isArray(raw.results)
          : !Array.isArray(raw.output?.output) || typeof raw.code !== 'string' || !raw.code.trim()
      )
        throw Error(
          privatePacket
            ? 'Include the ordered results array.'
            : 'Include output.json in output and the complete output.R text in code.',
        )
      if (rev === latest.current) {
        set(raw)
        submit(raw)
      }
    } catch (e) {
      if (rev === latest.current)
        bad(e instanceof SyntaxError ? 'Choose a valid JSON reply.' : message(e))
    }
  }
  return (
    <div className="hb-side stack">
      <div className="between">
        <h3>{title}</h3>
        {ready && (
          <span role="status" className="hb-tag done">
            <CheckCircle2 size={14} />
            File matched
          </span>
        )}
      </div>
      <p>{detail}</p>
      <details>
        <summary>Inspect {privatePacket ? 'private' : 'public'} packet</summary>
        <pre>{JSON.stringify(packet, null, 2)}</pre>
      </details>
      <div className="actions">
        <button
          className="btn"
          data-testid={downloadId}
          onClick={() => download(name + '.json', packet)}
        >
          <Download />
          Download packet
        </button>
      </div>
      <label>
        Import {privatePacket ? 'judgment' : 'answer'} JSON
        <input
          type="file"
          accept=".json,application/json"
          data-testid={uploadId}
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void load(f)
          }}
        />
      </label>
      <ErrorBox error={error} />
      {ready && (
        <details>
          <summary>Inspect reply before submission</summary>
          <pre>{JSON.stringify(ready, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}

function Replay({ pair }: { pair: HarborPair }) {
  const replay = pair.replay
  if (!replay) return null
  return (
    <section className="hb-card stack" data-testid="harbor-replay-results">
      <div className="between">
        <h2>R replay · Harbor {replay.harborVersion}</h2>
        <small>{replay.image}</small>
      </div>
      <div className="hb-pair">
        {arms.map((arm) => (
          <div key={arm} className="hb-side stack">
            <div className="between">
              <b>{labels[arm]}</b>
              <span className={'hb-tag ' + (replay[arm].status === 'passed' ? 'done' : 'stopped')}>
                {replay[arm].status} · reward {replay[arm].reward ?? 'unavailable'}
              </span>
            </div>
            {replay[arm].reason && <p>{replay[arm].reason}</p>}
            <details>
              <summary>Inspect replay and submitted files</summary>
              <small>Trial · {replay[arm].trialId}</small>
              <pre>{replay[arm].stdout || 'No stdout recorded'}</pre>
              {pair.answers && (
                <>
                  <pre>{JSON.stringify(pair.answers[arm].output, null, 2)}</pre>
                  <pre>{pair.answers[arm].code}</pre>
                </>
              )}
            </details>
          </div>
        ))}
      </div>
      <small>
        Harbor checks execution in a container. The private rubric is graded separately. This
        comparison does not establish official closed-book compliance.
      </small>
    </section>
  )
}

function Result({ pair }: { pair: HarborPair }) {
  const result = pairedResult(pair)
  if (!result)
    return (
      <section className="hb-card stack" data-testid="harbor-incompatible" role="status">
        <h2>Comparison unavailable</h2>
        <p>
          This pair remains in history. Harbor needs two verified scores with the same version,
          criteria and weights to show a change.
        </p>
      </section>
    )
  const { scores, delta } = result
  return (
    <section className="hb-card stack" data-testid="harbor-scored">
      <div className="between">
        <h2>Rubric scores · TDB v{scores.control.version}</h2>
        <span className="hb-tag done">
          Change · {delta > 0 ? '+' : ''}
          {delta.toFixed(1)} pp
        </span>
      </div>
      <div className="hb-pair">
        {arms.map((arm) => (
          <div className={'hb-side stack ' + (arm === 'skill' ? 'treatment' : '')} key={arm}>
            <b>{labels[arm]}</b>
            <span className="hb-bold">{percent(scores[arm].mean)}</span>
            <small>
              {harborPoints(scores[arm])} · {scores[arm].criteria.length}{' '}
              criteria
            </small>
          </div>
        ))}
      </div>
      <div className="between hb-foot">
        <small>
          {scores.control.mean === 1 && scores.skill.mean === 1
            ? 'Both runs scored full marks. Compare the supporting evidence and try a harder question to test for a skill benefit.'
            : 'One pair is descriptive. Inspect changed verdicts and leave feedback on the source criterion before retesting.'}
        </small>
        {harborVersion(pair) === scoringVersion() && (
          <a className="btn" data-testid="solver-add" href={'#solver/'+pair.id}>Add API-only solver</a>
        )}
        <a className="btn brandbtn" data-testid="harbor-feedback-link" href={feedback(pair)}>
          Review in Feedback loop <ArrowRight />
        </a>
      </div>
    </section>
  )
}

function PlanPair({
  view,
  status,
  enabled,
  choose,
  busy,
  replay,
}: {
  view: HarborView
  status: PlanStatus
  enabled: boolean
  choose: (value: boolean) => void
  busy: boolean
  replay: (submission: NonNullable<ReturnType<typeof planSubmission>>) => void
}) {
  const [preview, show] = useState<{ arm: Arm; request: PlanPreview }>()
  const [answers, save] = useState<Partial<Record<Arm, PlanAnswer>>>({})
  const [working, work] = useState<Arm>()
  const [error, fail] = useState('')
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const { model } = view.pair
  const profile = status.plan?.profiles.find((item) => item.id === status.plan?.active)
  const submission = planSubmission(answers)
  const blocked = busy || !!working
  const active = () =>
    live.current && (!view.answerDeadline || Date.now() < Date.parse(view.answerDeadline))
  async function handle(arm: Arm, confirmed?: PlanPreview) {
    if (blocked || answers[arm] || !active() || !view.solvers) return
    work(arm)
    show(undefined)
    fail('')
    try {
      const packet = view.solvers[arm]
      if (confirmed) {
        const result = await confirmPlanAnswer(request, status, model, arm, packet, confirmed, active)
        if (active()) save((prev) => ({ ...prev, [arm]: result }))
      } else {
        const result = await previewPlanAnswer(request, status, model, arm, packet)
        if (active()) show({ arm, request: result })
      }
    } catch (e) {
      fail(message(e))
    } finally {
      work(undefined)
    }
  }
  if (planModel(status) !== model)
    return (
      <p className="warning" data-testid="harbor-plan-mismatch">
        Your ChatGPT plan uses {planModel(status)}. To run this pair in Studio, choose {model} in{' '}
        <a className="link" href="#ai">AI settings</a> and reopen this attempt. You can also
        import files below.
      </p>
    )
  return (
    <>
      <div className="between">
        <small>ChatGPT plan · {profile?.label || 'Selected account'} · {model} · {status.host}</small>
        <button
          className="btn"
          data-testid="harbor-plan-toggle"
          disabled={blocked}
          onClick={() => {
            show(undefined)
            choose(!enabled)
          }}
        >
          {enabled ? 'Use external files' : 'Use ChatGPT plan · 1 call per arm'}
        </button>
      </div>
      {enabled && (
        <>
          <p>
            Preview each public request, then confirm it separately. Each call uses your ChatGPT
            plan or available credits. Keep this tab open until you submit both answers.
          </p>
          <div className="hb-pair">
            {arms.map((arm) => {
              const result = answers[arm]
              return (
                <div key={arm} className="hb-side stack">
                  <h3>{labels[arm]}</h3>
                  {result ? (
                    <>
                      <small role="status">1 call completed · {result.model}</small>
                      <details>
                        <summary>Inspect original answer and R code</summary>
                        <pre>{JSON.stringify(result.response.output, null, 2)}</pre>
                        <pre>{result.response.code}</pre>
                      </details>
                    </>
                  ) : (
                    <button
                      className="btn"
                      data-testid={'harbor-plan-preview-' + arm}
                      disabled={blocked || preview?.arm === arm}
                      onClick={() => handle(arm)}
                    >
                      {working === arm && <Loader2 className="spin" />}
                      Preview {labels[arm].toLowerCase()}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {preview && (
            <div className="hb-side stack">
              <h3>{labels[preview.arm]} · {preview.request.model} · ChatGPT plan</h3>
              <details open>
                <summary>Inspect system instructions, public request and response schema</summary>
                <pre>{preview.request.system}</pre>
                <pre>{preview.request.content}</pre>
                <pre>{JSON.stringify(preview.request.schema, null, 2)}</pre>
              </details>
              <div className="actions">
                <button
                  className="btn brandbtn"
                  data-testid={'harbor-plan-confirm-' + preview.arm}
                  disabled={blocked}
                  onClick={() => handle(preview.arm, preview.request)}
                >
                  Confirm one call · {labels[preview.arm]}
                </button>
                <button className="btn" disabled={blocked} onClick={() => show(undefined)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          <ErrorBox error={error} />
          {answers.control && answers.skill && !submission && (
            <p className="warning">
              The receipts do not show two distinct calls to the same model. Start a new pair.
            </p>
          )}
          <div className="between hb-foot">
            <small>
              Studio checks both original replies against their receipts before Docker runs the R
              scripts.
            </small>
            <button
              className="btn brandbtn"
              data-testid="harbor-plan-replay"
              disabled={blocked || !submission}
              onClick={() => submission && active() && replay(submission)}
            >
              {busy ? <Loader2 className="spin" /> : <Play />}Replay both in Harbor
            </button>
          </div>
        </>
      )}
    </>
  )
}

function Attempt({ saved }: { saved: HarborPair }) {
  const store = useRecord()
  const record = useRef(store)
  record.current = store
  const [view, show] = useState<HarborView>({ pair: saved })
  const [error, bad] = useState(''),
    [busy, wait] = useState(false),
    [retry, refresh] = useState(0)
  const [answers, answer] = useState<Partial<Record<Arm, Imported>>>({})
  const [replies, grade] = useState<Partial<Record<number, Imported>>>({})
  const { trials } = useApp()
  const pair = view.pair
  const plan = usePlanStatus(pair.status === 'prepared' && !!view.solvers)
  const [useChatGPT, choose] = useState(false)
  const closed = pair.status === 'scored' || pair.status === 'failed'
  const incompatible = !closed && harborVersion(pair) !== scoringVersion()
  const [expired, expire] = useState(false)
  useEffect(() => {
    if (!view.answerDeadline || pair.status !== 'prepared') return
    const delay = Math.max(0, Date.parse(view.answerDeadline) - Date.now())
    const timeout = window.setTimeout(() => expire(true), delay)
    return () => window.clearTimeout(timeout)
  }, [view.answerDeadline, pair.status])
  const waiting =
    !closed &&
    !incompatible &&
    !(pair.status === 'prepared' && view.solvers && !expired) &&
    !(pair.status === 'replayed' && view.packets?.length === 2)
  useEffect(() => {
    if (!waiting) return
    let live = true
    let timer: number
    let updated = pair.updated
    async function poll() {
      try {
        const next = await harborAction('status', { id: pair.id })
        if (!live) return
        if (next.pair.id !== pair.id || !sameContract(pair, next.pair))
          throw Error('The server returned a different attempt or scoring contract.')
        if (next.pair.status !== pair.status || next.pair.updated !== updated) {
          record.current(next.pair)
          updated = next.pair.updated
        }
        show(next)
        bad('')
        timer = window.setTimeout(poll, 2000)
      } catch (e) {
        if (live) bad(message(e))
      }
    }
    void poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [waiting, pair.id, pair.status, retry])
  async function send(
    action: 'answer' | 'grade',
    original?: NonNullable<ReturnType<typeof planSubmission>>,
  ) {
    wait(true)
    bad('')
    try {
      const payload =
        action === 'answer' ? (original ?? { answers }) : { replies: [replies[0], replies[1]] }
      const next = await harborAction(action, { id: pair.id, confirm: true, ...payload })
      if (next.pair.id !== pair.id || !sameContract(pair, next.pair))
        throw Error('The server returned a different attempt or scoring contract.')
      store(next.pair)
      show(next)
      window.scrollTo(0, 0)
    } catch (e) {
      bad(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <Progress pair={pair} />
      <section className="hb-card stack">
        <div className="between">
          <h2>
            {trials.find((t) => t.id === pair.trialId)?.name} · {pair.promptId} · v{pair.revision}
          </h2>
          <span
            className={
              'hb-tag ' +
              (pair.status === 'scored' ? 'done' : pair.status === 'failed' ? 'stopped' : '')
            }
          >
            {statusLabel[pair.status]}
          </span>
        </div>
        <details>
          <summary>Read frozen question</summary>
          <p className="hb-lede">{pair.prompt}</p>
        </details>
        <Fingerprints pair={pair} />
      </section>
      {pair.status === 'scored' && <Result pair={pair} />}
      {incompatible && (
        <p className="warning">This attempt is preserved. Reopen it with its original scoring version to resume.</p>
      )}
      {pair.status === 'failed' && (
        <section className="hb-card stack" data-testid="harbor-failed">
          <h2>Comparison stopped</h2>
          <p role="alert">
            {pair.message ||
              'The two runs did not complete. Check Docker, the input files and the replay details before retrying.'}
          </p>
          <div className="actions">
            <a className="btn brandbtn" href={launch(pair.decisionId, pair.questionId)}>
              Start a new attempt <RefreshCw />
            </a>
            <a className="link" href={feedback(pair)}>
              Inspect in Feedback loop
            </a>
          </div>
          <small>
            The previous attempt remains in history. No skill effect can be inferred from a failed
            pair.
          </small>
        </section>
      )}
      <Replay pair={pair} />
      {waiting && !error && (
        <section className="hb-card stack" role="status">
          <h2>
            <Loader2 className="spin" />
            {pair.status === 'answered'
              ? 'Replaying both R submissions in Harbor'
              : expired
                ? 'Answer window closed · checking trial status'
                : pair.status === 'prepared'
                  ? 'Preparing two Harbor environments'
                  : 'Preparing blind judge packets'}
            …
          </h2>
          <p>
            {pair.message ||
              'Studio checks progress automatically. Keep Docker running and return to this attempt to resume.'}
          </p>
        </section>
      )}
      {!incompatible && pair.status === 'prepared' && view.solvers && !expired && (
        <section className="hb-card stack" data-testid="harbor-solvers">
          <div className="between">
            <h2>Collect two independent answers</h2>
            <span className="hb-tag">Solver · {pair.model}</span>
          </div>
          {view.answerDeadline && (
            <strong>
              Submit both answers by {new Date(view.answerDeadline).toLocaleTimeString()} local
              time.
            </strong>
          )}
          {plan && planModel(plan) && (
            <PlanPair
              view={view}
              status={plan}
              enabled={useChatGPT}
              choose={choose}
              busy={busy}
              replay={(original) => send('answer', original)}
            />
          )}
          <div hidden={useChatGPT}>
            <div className="stack">
              <p>
                Give each external solver session its own public packet only. Ask for one JSON reply with the
                same <code>requestHash</code>, the complete output.json object in <code>output</code>{' '}
                and the R script in <code>code</code>. Keep both sessions closed book.
              </p>
              <div className="hb-pair">
                {arms.map((arm) => (
                  <FileTransfer
                    key={arm}
                    title={labels[arm]}
                    detail={
                      arm === 'control'
                        ? 'Use the shared task alone.'
                        : 'Use the same task with ' + pair.skillName + '.'
                    }
                    packet={view.solvers![arm]}
                    name={'task-' + arm + '-' + pair.id.slice(0, 8)}
                    downloadId={'harbor-download-' + arm}
                    uploadId={'harbor-answer-' + arm}
                    busy={busy}
                    submit={(v) => answer((old) => ({ ...old, [arm]: v }))}
                  />
                ))}
              </div>
              <div className="between hb-foot">
                <small>
                  Submit both files within the 15-minute window. Until you confirm, files stay in this
                  tab and no submitted R code runs. Replay executes inside Docker.
                </small>
                <button
                  className="btn brandbtn"
                  data-testid="harbor-replay"
                  disabled={busy || !answers.control || !answers.skill}
                  onClick={() => send('answer')}
                >
                  {busy ? <Loader2 className="spin" /> : <Play />}Replay both in Harbor
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
      {!incompatible && pair.status === 'replayed' && view.packets?.length === 2 && (
        <section className="hb-card stack" data-testid="harbor-judges">
          <div className="between">
            <h2>
              <LockKeyhole size={17} />
              Blind grading
            </h2>
            <span className="hb-tag">Judge · {pair.judge}</span>
          </div>
          <p className="warning">
            Private grading criteria included. Share each packet with a separate authorized judge
            session. Never send these files to solvers or publish them.
          </p>
          <p>
            Ask each judge to use the included schema and return its <code>requestHash</code> and
            ordered <code>results</code>. Keep the two judgments independent.
          </p>
          <div className="hb-pair">
            {view.packets.map((packet, i) => (
              <FileTransfer
                key={packet.requestHash}
                privatePacket
                title={'Judge packet ' + (i + 1)}
                detail={'Request ' + packet.requestHash.slice(0, 12)}
                packet={packet}
                name={'private-judge-' + packet.requestHash.slice(0, 12)}
                downloadId={'harbor-packet-' + i}
                uploadId={'harbor-judgment-' + i}
                busy={busy}
                submit={(v) => grade((old) => ({ ...old, [i]: v }))}
              />
            ))}
          </div>
          <div className="between hb-foot">
            <small>
              Both files are checked against the frozen rubric and answers. Only the TDB scoring
              rules determine the point totals.
            </small>
            <button
              className="btn brandbtn"
              data-testid="harbor-grade"
              disabled={busy || !replies[0] || !replies[1]}
              onClick={() => send('grade')}
            >
              {busy ? <Loader2 className="spin" /> : <CheckCircle2 />}Score and save both judgments
            </button>
          </div>
        </section>
      )}
      <ErrorBox error={error} />
      {error && waiting && (
        <div className="actions">
          <button
            className="btn"
            onClick={() => {
              bad('')
              refresh((i) => i + 1)
            }}
          >
            Retry status <RefreshCw />
          </button>
        </div>
      )}
    </>
  )
}

export function HarborLab({ id }: { id?: string }) {
  const { project, trials } = useApp()
  const pairs = project.harborPairs || []
  const selected = id ? pairs.find((p) => p.id === id) : undefined
  const previous = pairs
    .filter((p) => p.id !== id)
    .sort((a, b) => b.created.localeCompare(a.created))
  return (
    <div className="hb-lab" data-testid="harbor-lab" data-stage={selected?.status || 'setup'}>
      <PageTitle
        title="Harbor skill comparison"
        description="Compare one approved question with and without a solving skill."
      >
        {selected && (
          <a href={launch(selected.decisionId, selected.questionId)} className="btn">
            <RefreshCw />
            New attempt
          </a>
        )}
        <a href={selected ? feedback(selected) : '#feedback'} className="link">
          Feedback loop <ArrowRight />
        </a>
      </PageTitle>
      {!id ? (
        <Setup key={project.id + location.hash} />
      ) : selected ? (
        <Attempt saved={selected} key={project.id + '/' + id} />
      ) : (
        <Empty title="Attempt unavailable">
          <a className="btn" href="#harbor">
            Choose a comparison
          </a>
        </Empty>
      )}
      {!!previous.length && (
        <section className="hb-card stack">
          <h2>
            <History size={17} />
            Other attempts · {previous.length}
          </h2>
          <div>
            {previous.map((p) => (
              <a href={'#' + pairPath(p)} className="hb-history" key={p.id}>
                <div>
                  <b>
                    {trials.find((t) => t.id === p.trialId)?.name} · {p.promptId} · v{p.revision}
                  </b>
                  <small>
                    {stamp(p.created)} · {p.skillName} · {p.model}
                  </small>
                </div>
                <span
                  className={
                    'hb-tag ' +
                    (p.status === 'failed' ? 'stopped' : p.status === 'scored' ? 'done' : '')
                  }
                >
                  {statusLabel[p.status]}
                </span>
                <ChevronRight size={16} />
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
