import { useEffect, useState } from 'react'
import { ArrowRight, Check, LoaderCircle } from 'lucide-react'
import { ErrorBox, stamp } from '../core'
import { api, base, errText } from './api'
import { isKey, verdictLabel } from './scoring'
import type { ModelScreen, Paper, PaperItem, Review, Stage } from './types'
import './compareModels.css'

const advice = {
  legacy: 'This older comparison has no saved scores or conclusion.',
  pending: 'Waiting for both grades.',
  check_judging: 'Some marks are unclear. Review the grading before drawing a conclusion.',
  revise:
    'Both models passed the key criteria and scored at least 90%. Consider a harder case or keep the question for coverage.',
  check_partial:
    'Both models got the key decisions right. Check whether the other deductions reflect reasoning or presentation.',
  verify_misses:
    'Both missed a key decision. Check the evidence, wording and grading before calling the question hard.',
  compare: 'Only one model passed the key criteria. Compare the reasoning that led to the difference.',
}
const percent = (score: number) => Number((100 * score).toFixed(1)) + '%'

type Connection = {
  kind: string
  models: { answer: string; judge: string }
  plan: { models: { slug: string; display_name: string }[] }
}
type Props = {
  data: Paper
  question: PaperItem
  pick: (q: PaperItem) => void
  owner: string
  readOnly: boolean
  disabled: boolean
  refresh: () => Promise<unknown>
  launch: (stage: Stage) => void
  edit: () => void
  feedback: (note: string) => void
}

function Setup({
  question,
  plan,
  save,
  busy,
  cancel,
}: {
  question: PaperItem
  plan?: ModelScreen
  save: (models: string[], keys: string[]) => void
  busy: boolean
  cancel?: () => void
}) {
  const [status, connect] = useState<Connection>()
  const [models, setModels] = useState(plan?.models || ['', ''])
  const [error, report] = useState('')
  const criteria = question.criteria.filter(isKey)
  const [keys, choose] = useState(plan?.keys || (criteria.length === 1 ? [criteria[0].id] : []))
  const practice = status?.models.answer === 'offline-fixture'
  const planAccount = status?.kind === 'chatgpt'
  const locked = plan?.entries.some((e) => e.answer)
  useEffect(() => {
    let active = true
    api<Connection>('/api/ai/status')
      .then((s) => {
        if (!active) return
        connect(s)
        if (!plan)
          setModels([s.models.answer, s.models.answer === 'offline-fixture' ? 'offline-fixture-b' : ''])
      })
      .catch((e) => active && report(errText(e)))
    return () => {
      active = false
    }
  }, [plan])
  const ids = models.map((m) => m.trim())
  const duplicate = ids[0] && ids[0].toLowerCase() === ids[1].toLowerCase()
  const unchanged =
    plan &&
    plan.models.every((m, i) => m === ids[i]) &&
    keys.length === plan.keys.length &&
    keys.every((k) => plan.keys.includes(k))
  return (
    <>
      <div className="pw-pair">
        {models.map((model, i) => {
          const common = {
            value: model,
            disabled: !status || busy || !!plan?.entries[i].answer || practice,
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
              setModels(models.map((v, j) => (i === j ? e.target.value : v))),
          }
          return (
            <label key={i}>
              Model {i ? 'B' : 'A'}
              {planAccount ? (
                <select {...common}>
                  <option value="">Choose a model</option>
                  {status.plan.models.map((m) => (
                    <option key={m.slug} value={m.slug}>
                      {m.display_name || m.slug}
                    </option>
                  ))}
                </select>
              ) : (
                <input {...common} maxLength={200} autoComplete="off" placeholder="Exact model ID" />
              )}
            </label>
          )
        })}
      </div>
      <small>
        {practice
          ? 'Practice · Both responses and grades are simulated.'
          : planAccount
            ? 'Choose two different models on the connected plan.'
            : 'Use two distinct model IDs returned by this provider. Avoid aliases.'}{' '}
        Two blind answers, then two separate grades. Preview each batch before sending.
      </small>
      <ErrorBox error={error || (duplicate ? 'Choose two different models.' : '')} />
      <fieldset>
        <legend>Key decisions · Choose 1–2 High Add criteria</legend>
        {criteria.map((c) => (
          <label key={c.id} className="pw-check">
            <input
              type="checkbox"
              checked={keys.includes(c.id)}
              disabled={locked || busy || (keys.length === 2 && !keys.includes(c.id))}
              onChange={(e) => choose(e.target.checked ? [...keys, c.id] : keys.filter((id) => id !== c.id))}
            />
            <span>{c.text}</span>
          </label>
        ))}
      </fieldset>
      <div className="pw-between">
        <small>Keys stay private. The first completed answer locks each model.</small>
        <div className="pw-line">
          {cancel && (
            <button className="link" onClick={cancel}>
              Cancel
            </button>
          )}
          <button
            className="btn brandbtn"
            onClick={() => save(ids, keys)}
            disabled={!status || !!duplicate || ids.some((m) => !m) || !keys.length || busy || unchanged}
          >
            {plan ? 'Update comparison' : 'Lock comparison'}
          </button>
        </div>
      </div>
    </>
  )
}

function RecordedJudgments({ grade }: { grade: NonNullable<Review['grade']> }) {
  const rows = grade.value?.verdicts
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    !rows.every(
      (row) => typeof row?.id === 'string' && typeof row.verdict === 'string' && typeof row.rationale === 'string',
    )
  ) return <small>Recorded judgments unavailable.</small>
  return rows.map((row, index) => (
    <div key={index} className="pw-criterion">
      <b>{row.id} · {row.verdict}</b>
      <small>{row.rationale}</small>
    </div>
  ))
}

function Result({
  entry,
  question,
  keys,
  legacy,
}: {
  entry: ModelScreen['entries'][number]
  question: PaperItem
  keys: string[]
  legacy: boolean
}) {
  const saved = entry.answer?.value?.answers?.[0]
  const answer = typeof saved?.answer === 'string' ? saved : undefined
  const result = entry.conclusion
  return (
    <div className="pw-model">
      <b>{entry.model}</b>
      {legacy ? (
        <small>
          {!answer ? 'Answer unavailable' : entry.grade ? 'Original score unavailable' : 'No grade saved'}
        </small>
      ) : result && entry.score != null ? (
        <div className="pw-line">
          <strong>{percent(entry.score)}</strong>
          <span className={result.status === 'pass' ? 'pw-pill' : 'pw-alert'}>
            {result.passed} / {result.total} key criteria · {result.status}
          </span>
        </div>
      ) : (
        <small>{answer ? 'Answered · waiting for grading' : 'Waiting for answer'}</small>
      )}
      {answer && (
        <details>
          <summary>
            Answer{entry.marks ? ' and marks' : legacy && entry.grade ? ' and recorded judgments' : ''}
          </summary>
          <p>{answer.answer}</p>
          {typeof answer.code === 'string' && answer.code && <pre>{answer.code}</pre>}
          {legacy && entry.grade && <RecordedJudgments grade={entry.grade} />}
          {entry.marks &&
            question.criteria.map((c) => {
              const mark = entry.marks![c.id]
              return (
                <div key={c.id} className="pw-criterion">
                  <b>
                    {keys.includes(c.id) ? 'Key · ' : ''}
                    {c.scoring ? c.scoring + ' · ' + verdictLabel(c, mark.verdict) : mark.verdict}
                  </b>{' '}
                  · {c.text}
                  {mark.checks.map((m, i) => (
                    <small key={i}>
                      {c.checks.length ? c.checks[i] + ' · ' : ''}
                      {m.rationale}
                    </small>
                  ))}
                </div>
              )
            })}
          {entry.grade && <small>Graded by {entry.grade.receipt.model}</small>}
        </details>
      )}
    </div>
  )
}

export function CompareModels({
  data,
  question: q,
  pick,
  owner,
  readOnly,
  disabled,
  refresh,
  launch,
  edit,
  feedback,
}: Props) {
  const { edition: v, screens = {} } = data
  const plan = screens[q.id]
  const [changing, change] = useState(false)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [note, write] = useState(plan?.decision?.note || '')
  const working = disabled || busy
  const active = data.history.find((r) => r.status === 'running')
  const last = data.history.find(
    (r) =>
      r.stage.startsWith('screen_') && r.items.some((i) => i.key.startsWith(q.id + ':' + plan?.id + ':')),
  )
  const left = plan?.entries.filter((e) => !e.answer).length
  const eligible = q.criteria.some(isKey)
  const complete = plan?.status !== 'pending'
  async function save(value: { models: string[]; keys: string[] } | { note: string }) {
    wait(true)
    report('')
    try {
      await api(base + '/' + v.id + '/screen' + ('note' in value ? '/decision' : ''), {
        ...value,
        owner,
        itemId: q.id,
        screenId: plan?.id,
      })
      await refresh()
      change(false)
    } catch (e) {
      report(errText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <div className="pw-screen stack" data-testid="model-comparison">
      <label>
        Question · V{v.number}
        <select
          disabled={busy}
          value={q.id}
          onChange={(e) => pick(v.items.find((x) => x.id === e.target.value)!)}
        >
          {v.items.map((x) => {
            const existing = screens[x.id]
            return (
              <option key={x.id} value={x.id}>
                {x.id}
                {existing && ' · '}
                {existing && (existing.status === 'legacy' ? 'Archived' :
                  existing.status === 'pending' ? 'In progress' : 'Compared')}
                {' · '}
                {(x.label || x.prompt).slice(0, 100)}
              </option>
            )
          })}
        </select>
      </label>
      <p>{q.prompt}</p>
      <small>
        {v.sapIds.includes(q.id) ? 'Protocol + SAP' : 'Protocol only'} · Optional check · Does not affect the
        question set score.
      </small>
      <ErrorBox error={error || last?.error || ''} />
      {!plan && readOnly ? (
        <p>No comparison for this version.</p>
      ) : !eligible ? (
        <div className="pw-callout">
          This rubric has no High Add criteria. Choose another question or review the rubric before comparing
          models.
          {!readOnly && (
            <button className="link" onClick={edit}>
              Review rubric
            </button>
          )}
        </div>
      ) : !plan || changing ? (
        <Setup
          plan={plan}
          question={q}
          save={(models, keys) => save({ models, keys })}
          busy={working}
          cancel={plan ? () => change(false) : undefined}
        />
      ) : (
        <>
          <div className="pw-pair">
            {plan.entries.map((entry) => (
              <Result
                key={entry.model}
                entry={entry}
                question={q}
                keys={plan.keys}
                legacy={plan.status === 'legacy'}
              />
            ))}
          </div>
          <details>
            <summary>Key criteria · {plan.keys.length}</summary>
            {q.criteria
              .filter((c) => plan.keys.includes(c.id))
              .map((c) => (
                <p key={c.id}>{c.text}</p>
              ))}
            <small>
              Locked by {plan.owner} · {stamp(plan.at)}
            </small>
          </details>
          {complete ? (
            <>
              <p className="pw-callout">{advice[plan.status]}</p>
              {plan.decision && (
                <p>
                  <b>{plan.decision.owner}</b> · {plan.decision.note}
                </p>
              )}
              {!readOnly && plan.status !== 'legacy' && (
                <>
                  <textarea
                    aria-label="Comparison decision"
                    rows={2}
                    value={note}
                    maxLength={16000}
                    placeholder="Optional note for the next revision"
                    onChange={(e) => write(e.target.value)}
                  />
                  <div className="pw-between">
                    <button
                      className="btn"
                      disabled={!note.trim() || working || plan.decision?.note === note.trim()}
                      onClick={() => save({ note: note.trim() })}
                    >
                      {plan.decision && plan.decision.note === note.trim() ? (
                        <>
                          <Check size={14} /> Saved
                        </>
                      ) : (
                        'Save note'
                      )}
                    </button>
                    <button
                      className="link"
                      disabled={working}
                      onClick={() =>
                        feedback(
                          [
                            q.id + ' · ' + advice[plan.status],
                            'Key criteria ' + plan.keys.join(', ') + '.',
                            ...plan.entries.map(
                              (e, i) =>
                                'Model ' +
                                (i ? 'B' : 'A') +
                                ' scored ' +
                                percent(e.score!) +
                                ' and passed ' +
                                e.conclusion!.passed +
                                '/' +
                                plan.keys.length +
                                ' key criteria.',
                            ),
                            note.trim(),
                          ]
                            .filter(Boolean)
                            .join(' '),
                        )
                      }
                    >
                      Add to feedback <ArrowRight size={14} />
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            !readOnly && (
              <div className="pw-between">
                {!!left && (
                  <button className="link" disabled={working} onClick={() => change(true)}>
                    Change setup
                  </button>
                )}
                {active ? (
                  <span>
                    <LoaderCircle size={15} className="spin" /> Running · {active.completed} / {active.count}
                  </span>
                ) : (
                  <button
                    className="btn brandbtn"
                    disabled={working}
                    onClick={() =>
                      launch({
                        stage: left ? 'screen_answer' : 'screen_judge',
                        ids: [q.id],
                        screenId: plan.id,
                      })
                    }
                  >
                    {left ? 'Preview comparison answers' : 'Preview comparison grades'}{' '}
                    <ArrowRight size={14} />
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </div>
  )
}
