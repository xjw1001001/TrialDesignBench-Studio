import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCheck2,
  LockKeyhole,
  RefreshCw,
  Scale,
} from 'lucide-react'
import './workspace.css'
import { ReportPreview } from './Report'

import { type Criterion, type Item, type Answer, captions } from './development'
import { Develop, isDevelopment } from './Develop'

type Assignment = { author: string; reviewers: string[]; item: Item }
type Verdict = 'pass' | 'fail' | 'clarify'
type Mark = { verdict: Verdict; reason: string }
type Marks = Record<string, Mark>
type Row = { answer: Answer; results: Record<string, { pair: Mark[]; final: Mark | null }> }
type Review = Pick<Item, 'prompt' | 'source' | 'sourceVersion' | 'criteria'> & {
  role: string
  prototype: boolean
  total: number
  assignment?: Assignment
  version?: string
  parent?: string
  counts?: number[]
  returnNote?: { reason: string }
  returned?: { reason: string }
  reviewer?: string
  count?: number
  case?: string
  answer?: Answer
  draft?: Marks
  rows?: Row[]
  fingerprint?: string
  blocked?: string
  signatures?: ({ name: string; time: string } | null)[]
}
type Keys = Record<string, string>
type Send = (action: string, payload?: object) => Promise<void>

async function request(action: string, token: string, payload: object | string = {}) {
  const r = await fetch('/api/judge-calibration/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Review-Key': token },
    redirect: 'error',
    mode: 'same-origin',
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  })
  if (!r.ok) throw Error((await r.json()).detail || 'Could not complete this step.')
  return r
}
const verdictText = (c: Criterion, v: Verdict) =>
  v === 'clarify'
    ? 'Needs clarification'
    : c.scoring === 'Add'
      ? v === 'pass'
        ? 'Met'
        : 'Not met'
      : v === 'pass'
        ? 'Error absent'
        : 'Error present'

function Submission({ answer }: { answer: Answer }) {
  return (
    <div className="jc-answer">
      {Object.entries(captions).map(
        ([k, name]) =>
          answer[k] && (
            <div key={k}>
              <small>{name}</small>
              {k === 'code' ? <pre>{answer[k]}</pre> : <div>{answer[k]}</div>}
            </div>
          ),
      )}
    </div>
  )
}

function Source({ r }: { r: Pick<Item, 'prompt' | 'sourceVersion' | 'source'> }) {
  return (
    <>
      <h3>Question</h3>
      <p>{r.prompt}</p>
      <div className="jc-source">
        <b>{r.sourceVersion}</b>
        <p>{r.source}</p>
      </div>
    </>
  )
}

function Links({ keys, assignment }: { keys: Keys; assignment: Assignment }) {
  const [copied, copy] = useState('')
  return (
    <section>
      <h2>Save the three private links now</h2>
      <p>Shown once. Give each reviewer only their own link. Keep the coordinator link private.</p>
      {['owner', '0', '1'].map((k, i) => {
        const url = location.origin + location.pathname + '#' + keys[k]
        return (
          <div className="jc-link" key={k}>
            <b>{i ? assignment.reviewers[i - 1] : 'Coordinator'}</b>
            <input
              aria-label={'Private link ' + i}
              readOnly
              value={url}
              onFocus={(e) => e.target.select()}
            />
            <button
              className="btn"
              onClick={() =>
                navigator.clipboard
                  .writeText(url)
                  .then(() => copy(k))
                  .catch(() => copy('manual'))
              }
            >
              {copied === k ? <Check /> : <Copy />}
              {copied === k ? 'Copied' : 'Copy'}
            </button>
          </div>
        )
      })}
      {copied === 'manual' && <small>Select and copy the link manually.</small>}
    </section>
  )
}

function Independent({ r, send }: { r: Review; send: Send }) {
  const [marks, set] = useState<Marks>(r.draft ?? {})
  const [confirmed, confirm] = useState(false)
  const valid = r.criteria.every((c) => marks[c.id]?.verdict && marks[c.id]?.reason?.trim())
  function update(id: string, change: Partial<Mark>) {
    confirm(false)
    set({ ...marks, [id]: { ...marks[id], ...change } })
  }
  return (
    <div className="jc-grid">
      <section className="jc-sticky">
        <Source r={r} />
        <Submission answer={r.answer!} />
      </section>
      <section>
        <h2>Independent assessment</h2>
        <p>
          Assess each criterion separately. Explain your decision with evidence from the response
          and the source.
        </p>
        {r.criteria.map((c, i) => (
          <div className="jc-rule" key={c.id}>
            <small>
              {i + 1} / {r.criteria.length} · {c.id} · {c.scoring} · {c.importance}
            </small>
            <h3>{c.text}</h3>
            <p>{c.evidence}</p>
            <div className="jc-options">
              {(['pass', 'fail', 'clarify'] as const).map((v) => (
                <button
                  className="btn"
                  data-mark={v}
                  key={v}
                  aria-pressed={marks[c.id]?.verdict === v}
                  onClick={() => update(c.id, { verdict: v })}
                >
                  {verdictText(c, v)}
                </button>
              ))}
            </div>
            <textarea
              aria-label={'Reason ' + (i + 1)}
              maxLength={1000}
              placeholder="Evidence and reason"
              value={marks[c.id]?.reason ?? ''}
              onChange={(e) => update(c.id, { reason: e.target.value })}
            />
          </div>
        ))}
        {Object.values(marks).some((m) => m.verdict === 'clarify') && (
          <p className="jc-note">
            Clarification sends this edition back for revision after both reviews. It cannot become
            an expected label.
          </p>
        )}
        <label className="jc-confirm">
          <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
          My assessment is independent. I understand locking is permanent.
        </label>
        <div className="jc-options">
          <button className="btn" onClick={() => send('save', { case: r.case, marks })}>
            Save privately
          </button>
          <button
            className="btn brandbtn"
            disabled={!valid || !confirmed}
            onClick={() => send('lock', { case: r.case, marks })}
          >
            Lock case <ArrowRight />
          </button>
        </div>
      </section>
    </div>
  )
}

function Decisions({ r, send }: { r: Review; send: Send }) {
  const [confirmed, confirm] = useState(false)
  const admin = r.role === 'owner'
  const signed = r.signatures!.filter(Boolean).length
  return (
    <>
      <section>
        <h2>Reconcile the evidence</h2>
        <Source r={r} />
        {!r.prototype && <p>
          Both independent reviews are locked. Only the final verdict and release rationale enter
          each label. Agreements use the criterion evidence. Keep private comments out of resolutions.
        </p>}
        {r.blocked && !r.returned && <p className="jc-note">{r.blocked}</p>}
        {r.rows!.map((row, i) => {
          const missing = Object.values(row.results).filter((x) => !x.final).length
          const adjudicated = Object.values(row.results).some(
            ({ pair }) => pair[0].verdict !== pair[1].verdict,
          )
          return (
            <details key={i} open={missing > 0 || undefined}>
              <summary>
                Answer {i + 1} ·{' '}
                {missing ? missing + ' unresolved' : adjudicated ? 'Adjudicated' : 'Agreed'}
              </summary>
              <Submission answer={row.answer} />
              {r.criteria.map((c) => {
                const x = row.results[c.id]
                return (
                  <div className="jc-rule" key={c.id}>
                    <b>
                      {c.id} · {c.scoring} · {c.text}
                    </b>
                    <p>{c.evidence}</p>
                    {x.pair.map((m, j) => (
                      <p key={j}>
                        {j ? 'B' : 'A'} · <b>{verdictText(c, m.verdict)}</b> — {m.reason}
                      </p>
                    ))}
                    {x.final ? (
                      <div className="jc-after">
                        Final · {verdictText(c, x.final.verdict)} · {x.final.reason}
                      </div>
                    ) : (
                      admin && !r.prototype &&
                      !r.returned && (
                        <form
                          className="jc-flow"
                          onSubmit={(e) => {
                            e.preventDefault()
                            const data = new FormData(e.currentTarget)
                            void send('resolve', {
                              index: i,
                              criterion: c.id,
                              verdict: data.get('verdict'),
                              reason: data.get('reason'),
                            })
                          }}
                        >
                          <select
                            name="verdict"
                            required
                            defaultValue=""
                            aria-label="Agreed verdict"
                          >
                            <option value="" disabled>
                              Select agreed verdict
                            </option>
                            <option value="pass">{verdictText(c, 'pass')}</option>
                            <option value="fail">{verdictText(c, 'fail')}</option>
                          </select>
                          <textarea
                            name="reason"
                            required
                            placeholder="Agreed rationale and source"
                          />
                          <button className="btn">Record resolution</button>
                        </form>
                      )
                    )}
                  </div>
                )
              })}
            </details>
          )
        })}
      </section>
      {!r.prototype && !r.returned && !r.blocked && (
        <section>
          <h2>Release signatures · {signed} / 2</h2>
          <small>
            Edition {r.fingerprint!.slice(0, 16)} · each signature covers every answer and final
            rationale.
          </small>
          {r.signatures!.map(
            (s) =>
              s && (
                <p key={s.name}>
                  {s.name} · {new Date(s.time).toLocaleString()}
                </p>
              ),
          )}
          {!admin && !r.signatures![Number(r.role)] && (
            <>
              <label className="jc-confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                I reviewed all final labels and rationales and sign this exact edition as{' '}
                {r.reviewer}.
              </label>
              <button
                className="btn brandbtn"
                disabled={!confirmed}
                onClick={() => send('sign', { confirm: confirmed, fingerprint: r.fingerprint })}
              >
                <FileCheck2 /> Sign edition
              </button>
            </>
          )}
          {admin && (
            <>
              <button
                className="btn brandbtn"
                disabled={signed !== 2}
                onClick={() => send('export')}
              >
                <Download /> Export calibration ZIP
              </button>
              {signed === 2 && (
                <>
                  <p>
                    Extract into an empty set directory. Keep reports separate. This offline check
                    uses the upstream fake judge.
                  </p>
                  <pre>
                    tdb calibrate set --judge fake --fake-verdict pass --repeats 3 --split{' '}
                    {r.assignment!.item.split} --out results
                  </pre>
                </>
              )}
            </>
          )}
        </section>
      )}
    </>
  )
}

export function Workspace() {
  const [r, set] = useState<Review>()
  const [keys, assign] = useState<Keys>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [message, notify] = useState('')
  const [revise, reviseMode] = useState(false)
  const token = isDevelopment() ? '' : location.hash.slice(1)
  const admin = r?.role === 'owner'
  const send: Send = async (action, payload = {}) => {
    wait(true)
    fail('')
    notify('')
    try {
      const result = await request(action, token, payload)
      if (action === 'export') {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(await result.blob())
        link.download = 'calibration-' + r!.version!.slice(0, 12) + '.zip'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
        return
      }
      const data = await result.json()
      if (data.keys) {
        history.replaceState(null, '', '#' + data.keys.owner)
        set(data.review)
        assign(data.keys)
        reviseMode(false)
      } else set(data)
      if (action === 'save') notify('Private draft saved.')
      if (action !== 'save' && action !== 'resolve') window.scrollTo(0, 0)
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (token) void send('open')
    const reload = () => location.reload()
    window.addEventListener('hashchange', reload)
    return () => window.removeEventListener('hashchange', reload)
  }, [])
  return (
    <div className="jc">
      <nav>
        <div>
          <Scale /> <b>TrialDesignBench</b> / Judge calibration
        </div>
        {!token || admin ? (
          <a href="/#lab">
            <ArrowLeft /> Evaluation lab
          </a>
        ) : (
          <span>
            <LockKeyhole /> Private review
          </span>
        )}
      </nav>
      <main>
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        <fieldset disabled={busy} className="jc-flow">
          {!token || revise ? (
            <Develop
              load={(action, input) => request(action, '', input)}
              seed={revise ? r?.assignment : undefined}
              send={send}
            />
          ) : r ? (
            <>
              <header>
                <small>
                  {admin ? 'Coordinator · ' + r.assignment!.item.split : 'Reviewer · ' + r.reviewer}
                </small>
                <div className="jc-title">
                  <h1>
                    {admin
                      ? r.assignment!.item.family
                      : r.case
                        ? 'Case ' + r.case
                        : 'Review summary'}
                  </h1>
                  {!r.case && (
                    <button className="btn" onClick={() => send('open')}>
                      <RefreshCw /> Refresh
                    </button>
                  )}
                </div>
                <p>
                  {admin
                    ? 'Revision ' + r.assignment!.item.revision + ' · ' + r.version!.slice(0, 12)
                    : r.count + ' of ' + r.total + ' cases locked'}
                </p>
              </header>
              {admin && r.parent && <small>Previous edition · {r.parent.slice(0, 12)}</small>}
              {r.prototype && (
                <p className="jc-note">
                  Read-only prototype. The coordinator must start a new review from the current
                  approval before exporting.
                </p>
              )}
              {keys && admin && <Links keys={keys} assignment={r.assignment!} />}
              {admin && (
                <section>
                  <h2>Independent review</h2>
                  {r.counts!.map((n, i) => (
                    <div className="jc-link" key={i}>
                      <b>{r.assignment!.reviewers[i]}</b>
                      <progress max={r.total} value={n} />
                      <span>
                        {n} / {r.total} locked
                      </span>
                    </div>
                  ))}
                  <details>
                    <summary>Frozen question and author record</summary>
                    <pre>{JSON.stringify(r.assignment!.item, null, 2)}</pre>
                  </details>
                </section>
              )}
              {r.returned && (
                <section>
                  <h2>Returned for revision</h2>
                  <p>{r.returnNote?.reason || r.returned.reason}</p>
                  {admin && !r.prototype && (
                    <button
                      className="btn"
                      onClick={() => {
                        reviseMode(true)
                        fail('')
                      }}
                    >
                      Prepare new revision
                    </button>
                  )}
                </section>
              )}
              {r.case && <Independent r={r} send={send} key={r.case} />}
              {!r.prototype && !r.case && !r.rows && !r.returned && (
                <p>
                  Refresh when both reviews are complete. Independent judgments stay private until
                  then.
                </p>
              )}
              {r.rows && <Decisions key={r.fingerprint} r={r} send={send} />}
              {admin && !r.prototype && r.signatures?.every(Boolean) && (
                <>
                  <ReportPreview read={(value) => request('report', token, value)} />
                  <button
                    className="btn"
                    onClick={() => {
                      reviseMode(true)
                      fail('')
                      window.scrollTo(0, 0)
                    }}
                  >
                    Start a revision with fresh reviews
                  </button>
                </>
              )}
              {!r.prototype && !r.returned && !r.signatures?.every(Boolean) && (
                <details>
                  <summary>Return for evidence or rubric revision</summary>
                  <form
                    className="jc-flow"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void send('return', { reason: new FormData(e.currentTarget).get('reason') })
                    }}
                  >
                    <p>
                      This permanently closes the edition without export. Existing judgments are
                      preserved.
                    </p>
                    <textarea
                      name="reason"
                      maxLength={2000}
                      required
                      placeholder="Explain what needs review"
                    />
                    <button className="btn">Close and return</button>
                  </form>
                </details>
              )}
            </>
          ) : (
            busy && <p>Opening assignment…</p>
          )}
        </fieldset>
      </main>
    </div>
  )
}
