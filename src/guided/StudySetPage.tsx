import { useState } from 'react'
import { ArrowRight, ChevronLeft, Plus, BookOpen, Check, Layers } from 'lucide-react'
import { AIAction, type AIResult } from '../ai'
import { defaultDifficulty, difficultyLabel, type Difficulty } from '../authoring'
import { DifficultySelect } from '../DifficultySelect'
import { ErrorBox, stamp, useApp } from '../core'
import type { Trial, Evidence } from '../types'
import { QuestionCard } from './Assist'
import { PinSource } from './ProtocolPicker'
import { pathFor, question, type Session } from './state'
import {
  topics,
  coverage,
  defaults,
  nextQuotas,
  setUrl,
  existingPrompts,
  saveStudySet,
  sourcePages,
  setAside,
  type StudySet,
} from './studySet'
import './studySet.css'
import { screenResult } from './screening'

function Generator({ trial, group }: { trial: Trial; group?: StudySet }) {
  const { data, project, user, edit } = useApp()
  const doc = trial.workflowProtocol!
  const [amounts, setAmounts] = useState(defaults.map(String))
  const [difficulty, setDifficulty] = useState<Difficulty>(defaultDifficulty)
  const [first, setFirst] = useState('1'),
    [last, setLast] = useState(String(doc.sections.length))
  const [share, allow] = useState(false)
  const [error, bad] = useState('')
  const scope = group ?? {
    difficulty,
    counts: amounts.map((s) => (s === '' ? NaN : Number(s))),
    first: Number(first),
    last: Number(last),
  }
  const quotas = nextQuotas(scope, group?.batches)
  const remaining = coverage(scope, group?.batches).reduce((n, r) => n + r.remaining, 0)
  const requests = Math.ceil(remaining / 6)
  const existing = existingPrompts(data, project, trial.id)
  const publicPrompts = existing.filter((v) => v.length <= 1200).slice(0, 100)
  let pages: Evidence[] = []
  let reason = ''
  try {
    pages = sourcePages(trial, scope)
  } catch (e) {
    reason = (e as Error).message
  }
  function receive({ value, receipt }: AIResult) {
    try {
      if (receipt.operation !== 'study_set' || receipt.status !== 'completed')
        throw Error('This response is missing its authoring receipt.')
      edit((state) =>
        saveStudySet(state, project.id, trial.id, doc.hash, scope, user, value, receipt, group),
      )
      location.hash = setUrl(trial.id, group?.id ?? receipt.id)
    } catch (e) {
      bad((e as Error).message)
    }
  }
  return (
    <section className="wf-card stack" data-testid="set-scope">
      <div className="between">
        <h2>{group ? 'Continue this question set' : 'Choose what to cover'}</h2>
        {!reason && (
          <span className="ss-status" role="status">
            Up to {remaining} questions · {requests} {requests === 1 ? 'request' : 'requests'}
          </span>
        )}
      </div>
      <div className="wf-cols">
        <div className="stack">
          {group ? (
            <>
              <h3>Next request</h3>
              {quotas.map((q) => (
                <div className="between" key={q.element}>
                  {q.element}
                  <b>{q.count}</b>
                </div>
              ))}
            </>
          ) : (
            <>
              <div className="between">
                <h3>Maximum per design element</h3>
                <button className="link" onClick={() => setAmounts(defaults.map(String))}>
                  Reset
                </button>
              </div>
              {topics.map((name, i) => (
                <label className="ss-quota" key={name}>
                  <span>
                    {name}
                    {name === 'Others' && (
                      <small>Additional rules, such as analysis populations</small>
                    )}
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="1"
                    inputMode="numeric"
                    aria-label={name}
                    data-testid={'set-count-' + i}
                    value={amounts[i]}
                    onChange={(e) =>
                      setAmounts(amounts.map((a, j) => (i === j ? e.target.value : a)))
                    }
                  />
                </label>
              ))}
              <small>
                Set 0 to skip a category. Each category can have up to 10 drafts. Missing evidence
                leaves places empty.
              </small>
            </>
          )}
        </div>
        <div className="stack">
          <h3>
            <BookOpen size={16} /> Pinned protocol
          </h3>
          <div>
            <b>{doc.name}</b>
            <br />
            <small>
              {doc.sections.length} pages · SHA-256 {doc.hash.slice(0, 12)}…
            </small>
          </div>
          {group ? (
            <small>
              Pages {group.first}–{group.last} · same protocol and page range
            </small>
          ) : (
            <div className="ss-range">
              <label>
                First page
                <input
                  type="number"
                  min={1}
                  max={doc.sections.length}
                  value={first}
                  onChange={(e) => setFirst(e.target.value)}
                />
              </label>
              <label>
                Last page
                <input
                  type="number"
                  min={1}
                  max={doc.sections.length}
                  value={last}
                  onChange={(e) => setLast(e.target.value)}
                />
              </label>
            </div>
          )}
          <small>
            {pages.length} readable pages ·{' '}
            {pages.reduce((n, e) => n + e.quote.length, 0).toLocaleString()} characters. Use the PDF
            page numbers. Narrow the range to focus on the statistical methods or fit a smaller
            model.
          </small>
          {!group && (
            <DifficultySelect
              multiple
              value={difficulty}
              onChange={(level) => {
                setDifficulty(level)
                bad('')
              }}
            />
          )}
          {publicPrompts.length > 0 && (
            <label className="wf-check">
              <input type="checkbox" checked={share} onChange={(e) => allow(e.target.checked)} />
              Include {publicPrompts.length} existing prompt(s) in the request to help avoid
              duplicates.
            </label>
          )}
          {!!existing.length && (
            <small>
              Studio also checks {existing.length} prompt(s) locally. Private answers, scores and
              reviewer notes are excluded from the request.
            </small>
          )}
        </div>
      </div>
      <ErrorBox error={reason || error} />
      <div className="between ss-send">
        <div>
          <b>{requests > 1 ? 'Preview one batch at a time' : 'One authoring request'}</b>
          <p>
            {requests > 1
              ? 'Each request drafts at most six questions and sends the selected protocol pages again. Confirm the next batch from the saved queue.'
              : 'Preview the text before sending. AI may return fewer questions or none. Every draft needs human review.'}
          </p>
        </div>
        <AIAction
          key={scope.difficulty}
          operation="study_set"
          label={group ? 'Preview next batch' : 'Preview question set'}
          className="btn brandbtn"
          disabled={!!reason}
          reason={reason}
          payload={{
            difficulty: scope.difficulty ?? 'standard',
            quotas,
            evidence: pages.map((e) => e.quote),
            existing: share ? publicPrompts : [],
          }}
          onResult={receive}
        />
      </div>
    </section>
  )
}

const status = (s: Session) =>
  s.setAside
    ? 'Set aside'
    : s.paused
      ? 'Paused'
      : s.receipt?.mode === 'downloaded'
        ? 'HF pending'
        : s.receipt
          ? 'Receipt recorded'
          : s.step === 4
            ? 'Ready to contribute'
            : s.step === 3
              ? 'Peer review'
              : s.step === 2
                ? 'Edit draft'
                : s.step === 1
                  ? 'Verify evidence'
                  : 'Choose focus'

function Queue({ group, trial }: { group: StudySet; trial: Trial }) {
  const { project, edit } = useApp()
  const [error, bad] = useState('')
  const rows = group.sessions.map((id) =>
    project.guided?.find(
      (s) => s.id === id && s.questionSetId === group.id && s.trialId === trial.id,
    ),
  )
  if (group.protocolHash !== trial.workflowProtocol?.hash || rows.some((s) => !s))
    return (
      <p className="warning">The saved set or protocol has changed. Reopen the original project.</p>
    )
  const drafts = rows as Session[]
  const report = coverage(group, group.batches)
  const remaining = nextQuotas(group, group.batches)
  const pending = drafts.filter((s) => s.step < 3 && !s.setAside)
  const peer = drafts.filter((s) => s.step === 3)
  function toggle(s: Session) {
    try {
      edit((state) => setAside(state, project.id, group.id, s.id, !s.setAside))
      bad('')
    } catch (e) {
      bad((e as Error).message)
    }
  }
  return (
    <section className="stack" data-testid="set-queue">
      <div className="wf-card stack">
        <div className="between">
          <div>
            <div className="wf-overline">
              {trial.name} · {drafts.length} of {group.counts.reduce((n, x) => n + x, 0)} requested
              {' · '}{difficultyLabel(group.difficulty ?? 'standard')} difficulty
            </div>
            <h2>Review the set</h2>
          </div>
          <a className="btn" href={setUrl(trial.id)}>
            Generate another set
          </a>
        </div>
        <small>
          {[...new Set(group.batches.map((b) => b.model))].join(', ')} · {stamp(group.created)} ·{' '}
          {group.owner} · {trial.workflowProtocol.name} · pp. {group.first}–{group.last}
        </small>
        <div className="ss-counts">
          {[
            [pending.length, 'To check'],
            [peer.length, 'Peer review'],
            [drafts.filter((s) => s.step >= 4).length, 'Approved'],
            [drafts.filter((s) => s.setAside).length, 'Set aside'],
          ].map(([n, name]) => (
            <div key={name}>
              <b>{n}</b> {name}
            </div>
          ))}
        </div>
        <p>
          Compare every answer with the original text. Edit at Write, then send for independent
          review. Each question keeps its own checkpoints and contribution receipt.
        </p>
        <div className="ss-report" data-testid="set-coverage">
          <div>
            <b>Design element</b>
            <b>Drafts / target</b>
          </div>
          {report.map((r) => (
            <div key={r.element}>
              <span>{r.element}</span>
              <b>{!r.count ? 'Skipped' : r.saved + ' / ' + r.count}</b>
              {r.reason && <p>{r.reason}</p>}
              {r.remaining > 0 && <small>{r.remaining} pending</small>}
            </div>
          ))}
        </div>
        {!drafts.length && !remaining.length && (
          <p>No supported questions in this selection. Try a different protocol page range.</p>
        )}
        <ErrorBox error={error} />
      </div>
      {!!remaining.length && (
        <Generator key={group.id + group.batches.length} group={group} trial={trial} />
      )}
      {drafts.map((s, i) => {
        const q = question(s)
        const screen = screenResult(s, q, trial.workflowProtocol?.hash || '')
        const pages = [
          ...new Set(
            s.draft.evidence
              .map((e) => trial.workflowProtocol!.sections.find((x) => x.id === e.sectionId)?.page)
              .filter(Boolean),
          ),
        ]
        return (
          <article
            className={'wf-card stack ss-draft' + (s.setAside ? ' ss-aside' : '')}
            key={s.id}
          >
            <div className="between">
              <div className="wf-overline">
                {String(i + 1).padStart(2, '0')} · {q.element} ·{' '}
                {q.kind === 'extraction_only' ? 'Extraction' : 'Derivation'}
              </div>
              <span className="ss-status">{status(s)}</span>
            </div>
            <h3>{q.prompt}</h3>
            {s.difficulty === 'hard' && screen && (
              <small>
                Strong-model screen ·{' '}
                {screen.status === 'pending'
                  ? screen.resolved
                    ? 'Deferred'
                    : screen.entries.filter((row) => row.complete).length + '/2 graded'
                  : screen.status.replaceAll('_', ' ') + (screen.resolved ? ' · reviewed' : '')}
              </small>
            )}
            <div>
              <small>
                Protocol {pages.length ? 'p. ' + pages.join(', ') : '· evidence needed'} ·{' '}
                {q.criteria.length} {q.criteria.length === 1 ? 'criterion' : 'criteria'} ·{' '}
                {s.checkpoints.length} {s.checkpoints.length === 1 ? 'checkpoint' : 'checkpoints'}
              </small>
            </div>
            <details>
              <summary>Inspect evidence, private answer and rubric</summary>
              {s.draft.evidence.map((e, j) => (
                <blockquote key={j}>{e.quote}</blockquote>
              ))}
              <QuestionCard q={q} />
            </details>
            <div className="actions">
              {!s.setAside && (
                <a data-testid="set-review" href={pathFor(s)} className="btn brandbtn">
                  {s.paused
                    ? 'Resume'
                    : s.step >= 4
                      ? 'Open contribution'
                      : s.step === 3
                        ? 'Open peer review'
                        : s.step === 2
                          ? 'Continue writing'
                          : 'Review draft'}{' '}
                  <ArrowRight size={15} />
                </a>
              )}
              {!s.base && s.step < 3 && (
                <button
                  className="btn"
                  data-testid={s.setAside ? 'set-restore' : 'set-aside'}
                  onClick={() => toggle(s)}
                >
                  {s.setAside ? 'Restore' : 'Set aside'}
                </button>
              )}
            </div>
          </article>
        )
      })}
    </section>
  )
}

export function StudySetPage({ trialId }: { trialId: string }) {
  const { project, trials, dialog } = useApp()
  const selected = new URLSearchParams(location.hash.split('?')[1]).get('set')
  const group = project.questionSets?.find((g) => g.id === selected && g.trialId === trialId)
  const trial = trials.find((t) => t.id === trialId)
  const stage = group ? 2 : trial?.workflowProtocol ? 1 : 0
  return (
    <div className="wf stack ss-page">
      <a
        className="link"
        href={'#workflow' + (trial ? '?trial=' + encodeURIComponent(trial.id) : '')}
      >
        <ChevronLeft size={16} />
        Guided workflows
      </a>
      <header className="wf-head">
        <div className="wf-overline">Study authoring</div>
        <h1>Generate a question set</h1>
        <p>
          Start from one protocol. AI drafts the questions, private answers and scoring criteria.
          You decide which drafts move forward.
        </p>
      </header>
      <ol className="ss-steps" aria-label="Study steps">
        {['Study & protocol', 'Scope & preview', 'Review the set'].map((name, i) => (
          <li
            key={i}
            aria-current={stage === i ? 'step' : undefined}
            className={stage > i ? 'ss-done' : ''}
          >
            <span>{stage > i ? <Check size={15} /> : i + 1}</span>
            {name}
          </li>
        ))}
      </ol>
      {selected ? (
        group && trial ? (
          <Queue group={group} trial={trial} />
        ) : (
          <p className="warning">This question set is unavailable in the current project.</p>
        )
      ) : (
        <>
          <section className="wf-card stack">
            <div className="between">
              <h2>Choose a study</h2>
              <button className="btn" data-testid="set-add-trial" onClick={() => dialog('trial')}>
                <Plus size={15} />
                Add new study
              </button>
            </div>
            {trials.length > 0 ? (
              <select
                aria-label="Study"
                data-testid="set-trial"
                value={trialId}
                onChange={(e) => {
                  location.hash = setUrl(e.target.value)
                }}
              >
                <option value="">Select a study in this project</option>
                {trials.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}{t.doi || (t.title && t.title !== t.name) ? ' · ' + (t.doi || t.title) : ''}
                  </option>
                ))}
              </select>
            ) : (
              <p>Add a trial identifier and its protocol to get started.</p>
            )}
            {trial && !trial.workflowProtocol && <PinSource trial={trial} key={trial.id} />}
          </section>
          {trial?.workflowProtocol && <Generator trial={trial} key={trial.id} />}
          {!!project.questionSets?.length && (
            <section className="wf-card stack">
              <h2>
                <Layers size={16} /> Saved question sets
              </h2>
              {project.questionSets.map((g) => (
                <a className="wf-row" key={g.id} href={setUrl(g.trialId, g.id)}>
                  <b>
                    {trials.find((t) => t.id === g.trialId)?.name} · {g.sessions.length} drafts
                    {' · '}{difficultyLabel(g.difficulty ?? 'standard')}
                  </b>
                  <span>{stamp(g.created)}</span>
                  <ArrowRight size={16} />
                </a>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
