import { stamp, useApp } from '../core'
import { criticChecks } from '../criticChecks'
import { sectionName } from '../authoring'
import { QuestionCard, Critic, type Props } from './Assist'
import { Note, FeedbackHistory } from './Draft'
import { ReviewPanel } from './ReviewPanel'
import { reviewVersion } from './panel'
import { phase, phases, reopenQA, testStatus } from './qa'
import { protocolTrial } from './protocol'
import { question, type Session } from './state'
import { Stress } from './Stress'
import { stressSummary } from './StressState'
import { RunHistory, TryDraft } from './TryDraft'
import './benchmarkQA.css'

export function TestBench({ s, trial, update, readOnly = false }: Props & { readOnly?: boolean }) {
  const { user, ds } = useApp()
  const q = question(s)
  const leakage = criticChecks(q, s.draft, protocolTrial(trial), ds).some(
    (f) => f.category === 'leakage',
  )
  return (
    <div className="stack" tabIndex={-1} data-testid="qa-tests">
      {s.step === 2 && (
        <>
          <h3>Retest · v{reviewVersion(s)}</h3>
          <p>
            Apply this draft’s rubric to the same diagnostic answers. A changed prompt also needs a
            fresh model answer for a new blind trial.
          </p>
        </>
      )}
      <Stress
        q={q}
        state={s.stress}
        user={user}
        change={(stress) => update({ stress, checked: false })}
        readOnly={readOnly}
        suggestions={s.critique?.challenges}
        allowJudge={!leakage}
        protocol={trial.workflowProtocol?.hash}
        revision={reviewVersion(s)}
        feedback={
          s.step === 1
            ? (text) => update({ note: [s.note, text].filter(Boolean).join('\n') })
            : undefined
        }
      />
    </div>
  )
}

export function QARecord({ s, compact = false }: { s: Session; compact?: boolean }) {
  const qa = s.qa
  if (!qa) return null
  const closed = qa.resolution
  const protocol = qa.points[0]?.protocol
  const status = closed
    ? 'Closed · v' + closed.revision
    : s.step === 3
      ? 'Peer review'
      : s.step === 2
        ? 'Retest & revise'
        : 'Open'
  const revision = reviewVersion(s)
  const item = question(s)
  const retest =
    revision !== qa.points[0]?.revision && s.stress?.locked
      ? stressSummary(s.stress, item, protocol, revision)
      : ''
  function point(p: NonNullable<Session['qa']>['points'][number], index: number) {
    return (
      <div key={index} className="wf-criterion">
        <b>
          {phases[p.phase]} · v{p.revision}
        </b>
        <small>
          {' '}
          · {p.by} · {stamp(p.at)}
        </small>
        <p className="qa-answer">{p.summary}</p>
        {p.evidence?.map((e, i) => (
          <details key={i}>
            <summary>
              Protocol p. {e.sectionId.split(':p').pop()} · {e.aiSource?.model || 'Manual'}
            </summary>
            <blockquote>{e.quote}</blockquote>
          </details>
        ))}
        {p.critique?.findings.map((f, i) => (
          <details key={i}>
            <summary>
              {p.decisions?.[i]?.action} · {f.category} · {f.issue}
            </summary>
            <p>{f.suggestion}</p>
            <small>
              {p.decisions?.[i]?.by} · {p.decisions?.[i]?.reason}
            </small>
          </details>
        ))}
      </div>
    )
  }
  return (
    <div className="qa-record stack" data-testid="qa-record">
      <div className="between">
        <b>Benchmark QA</b>
        <span className="qa-badge">{status}</span>
      </div>
      {closed && (
        <div>
          <p>{closed.reason}</p>
          <small>
            {closed.by} · {stamp(closed.at)} · {closed.action}
          </small>
        </div>
      )}
      <details open={!compact}>
        <summary>Review trail · {qa.points.length} / 4 checkpoints</summary>
        {qa.points.map(point)}
        {retest && (
          <div className="wf-criterion">
            <b>Retest</b>
            <p className="qa-answer">{retest}</p>
          </div>
        )}
        {qa.past.length > 0 && (
          <details>
            <summary>Reopened QA checkpoints · {qa.past.length}</summary>
            {qa.past.map(point)}
          </details>
        )}
        {s.step !== 2 && <RunHistory runs={s.draftRuns} />}
        {s.stress?.locked && closed && (
          <details>
            <summary>Inspect diagnostic answers and criterion marks</summary>
            <Stress q={item} state={s.stress} protocol={protocol} revision={revision} readOnly />
          </details>
        )}
      </details>
    </div>
  )
}

export function QANav({ s, update }: Props) {
  const current = phase(s)
  return (
    <section className="qa-nav" data-testid="qa-nav">
      <div>
        <b>Benchmark QA</b>
        <small>Checkpoint {current + 1} of 4</small>
      </div>
      <div className="qa-steps">
        {phases.map((label, i) => (
          <button
            key={label}
            aria-current={i === current ? 'step' : undefined}
            disabled={i >= current}
            onClick={() => update(reopenQA(s, i))}
            title={i < current ? 'Reopen this checkpoint' : label}
          >
            <span>{i < current ? '✓' : i + 1}</span>
            {label}
          </button>
        ))}
      </div>
    </section>
  )
}
export function QAStep(props: Props) {
  const { s, trial, update } = props
  const stage = phase(s)
  const q = question(s)
  const doc = protocolTrial(trial)
  const result = testStatus(s, trial)
  const suggestions =
    s.critique?.findings.flatMap((f, i) =>
      s.qa?.decisions[i]?.action === 'adopt'
        ? [
            [
              f.sourceIndex === null || !s.draft.evidence[f.sourceIndex]
                ? ''
                : sectionName(doc, s.draft.evidence[f.sourceIndex].sectionId),
              f.issue,
              f.suggestion,
            ]
              .filter(Boolean)
              .join(' '),
          ]
        : [],
    ) || []
  const summary = stressSummary(s.stress, q, trial.workflowProtocol?.hash, s.revision)
  const copy = [...suggestions, summary].filter((x) => x && !s.note.includes(x))
  const context = (
    <section className="wf-card stack">
      <h2>
        {s.sourceLabel} · v{s.revision}
      </h2>
      <QuestionCard q={q} />
      <h3>Verified passages · {s.draft.evidence.length}</h3>
      {s.draft.evidence.map((e, i) => (
        <details key={i} open={stage === 1}>
          <summary>{sectionName(doc, e.sectionId)}</summary>
          <blockquote>{e.quote}</blockquote>
        </details>
      ))}
    </section>
  )
  const note = (
    <section className="wf-card stack">
      <h2>Feedback on v{s.revision}</h2>
      <p>
        State the defect, its source and what a corrected answer should earn. Edit any suggestions
        before saving.
      </p>
      {!!copy.length && (
        <button
          className="btn"
          onClick={() => update({ note: [s.note, ...copy].filter(Boolean).join('\n') })}
        >
          Copy adopted findings and test results
        </button>
      )}
      <Note {...props} />
      <FeedbackHistory s={s} />
    </section>
  )
  if (stage === 1)
    return (
      <>
        <div className="wf-cols">
          {context}
          <section className="wf-card stack">
            <h2>Which findings need action?</h2>
            <p>
              Check the local flags. For each AI finding, adopt it for revision, dismiss it with a
              reason, or defer it to the peer. You can review manually.
            </p>
            <Critic {...props} />
          </section>
        </div>
        <ReviewPanel {...props} />
        {note}
      </>
    )
  if (stage === 2)
    return (
      <>
        <div className="wf-cols">
          {context}
          <section className="wf-card stack">
            <h2>Can the rubric tell answers apart?</h2>
            <p>
              Try a full answer, an omission, an incorrect detail and a correct paraphrase. Lock
              expectations before seeing the scores. Reuse these cases after revision.
            </p>
            <TryDraft {...props} />
          </section>
        </div>
        <section className="wf-card stack">
          <TestBench {...props} />
        </section>
        {s.note && (
          <details>
            <summary>Working feedback</summary>
            {note}
          </details>
        )}
      </>
    )
  return (
    <div className="wf-cols">
      <div className="stack">
        {context}
        <QARecord s={s} compact />
      </div>
      <div className="stack">
        <section className="wf-card stack">
          <h2>Keep or revise?</h2>
          <p>
            {suggestions.length} adopted findings ·{' '}
            {result.count
              ? result.mismatches + ' unexpected scores in ' + result.count + ' cases'
              : 'Stress test skipped'}
          </p>
          {suggestions.map((v, i) => (
            <p key={i}>{v}</p>
          ))}
          {summary && <p className="qa-answer">{summary}</p>}
          <small>
            Save feedback to pause the decision. Revise with feedback creates a working copy. Keep
            original closes QA only after all findings are resolved.
          </small>
        </section>
        {note}
      </div>
    </div>
  )
}
