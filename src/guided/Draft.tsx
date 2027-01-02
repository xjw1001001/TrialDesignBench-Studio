import { useApp, stamp } from '../core'
import { scoringVersion } from '../scoringVersion'
import { DesignElementFields } from '../DesignElementFields'
import type { Criterion, Question } from '../types'
import { changeDraft, draftError, question, type Session } from './state'
import { ProtocolPicker } from './ProtocolPicker'
import { Critic, QuestionCard, Writer, type Props } from './Assist'
import { PanelHistory, Numbers } from './ReviewPanel'
import { checkedR } from './panel'
import { TryDraft } from './TryDraft'
import { TestBench, QARecord } from './BenchmarkQA'

export function FeedbackHistory({ s }: { s: Session }) {
  const { data } = useApp()
  const notes = data.reviews.filter(
    (r) =>
      r.decisionId === s.decisionId && r.note && (!r.questionId || r.questionId === s.questionId),
  )
  return notes.length ? (
    <div className="wf-notes">
      <h3>Human feedback · {notes.length}</h3>
      {notes.map((r) => (
        <div key={r.id}>
          <small>
            {r.reviewer} · v{r.revision} · {r.target} · {stamp(r.time)}
          </small>
          <p>{r.note}</p>
        </div>
      ))}
    </div>
  ) : null
}

export function Note({ s, update }: Props) {
  return (
    <div className="stack">
      <label>
        Feedback for
        <select
          aria-label="Feedback for"
          value={s.target}
          onChange={(e) => update({ target: e.target.value })}
        >
          <option value="prompt">Question</option>
          <option value="evidence">Protocol evidence</option>
          {question(s).criteria.map((c, i) => (
            <option key={c.id} value={c.id}>
              Criterion {i + 1} · {c.text.slice(0, 52)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Your feedback
        <textarea
          data-testid="wf-note"
          rows={4}
          placeholder="Name the missing or incorrect condition, cite the page and explain what should change."
          value={s.note}
          onChange={(e) => update({ note: e.target.value })}
        />
      </label>
      <small>
        Saved with this question and revision in Feedback loop. No model score is required.
      </small>
    </div>
  )
}

export function DecisionSummary({ s }: { s: Session }) {
  return (
    <div className="wf-rule">
      <b>{s.draft.title}</b>
      <p>{s.draft.rule}</p>
      <small>Applies to · {s.draft.scope}</small>
      {s.draft.exceptions && <p>Exceptions · {s.draft.exceptions}</p>}
      {s.derivationRecord && <p>R verification · {s.derivationRecord}</p>}
      {s.draft.questions
        .filter((q) => q.id !== s.questionId)
        .map((q) => (
          <details key={q.id}>
            <summary>Also submitted with this rule · {q.label || q.element}</summary>
            <QuestionCard q={q} />
          </details>
        ))}
    </div>
  )
}

const dimensions = ['Inputs used', 'Method', 'Calculated value']
export function Draft(props: Props) {
  const v2 = scoringVersion() === '2'
  const { ds } = useApp()
  const { s, trial, update } = props
  const q = question(s),
    draft = s.draft
  const change = (v: Partial<typeof draft>) => update(changeDraft(s, v))
  function edit(v: Partial<Question>) {
    change({ questions: draft.questions.map((item) => (item.id === q.id ? { ...q, ...v } : item)) })
  }
  function rubric(c: Criterion, fields: Partial<Criterion>) {
    edit({ criteria: q.criteria.map((x) => (x === c ? { ...c, ...fields } : x)) })
  }
  const error = draftError(s, trial, ds)
  const derive = q.kind === 'derivation_required'
  const jump = (selector: string) =>
    document
      .querySelector<HTMLElement>('[data-testid="' + selector + '"]')
      ?.scrollIntoView({ block: 'start' })
  return (
    <>
      <div className="wf-links">
        <b>Draft · v{s.base ? s.revision + 1 : s.revision}</b>
        <button className="link" onClick={() => jump('wf-prompt')}>
          Question
        </button>
        <button className="link" onClick={() => jump('edit-rubric')}>
          Private rubric · {q.criteria.length}
        </button>
        <button className="link" onClick={() => jump('try-draft')}>
          Try this draft
        </button>
        {s.stress?.locked && (
          <button className="link" onClick={() => jump('qa-tests')}>
            Retest
          </button>
        )}
        <button className="link" onClick={() => jump('wf-validation')}>
          Submission checks
        </button>
      </div>
      <div className="wf-cols">
        <div className="wf-card stack">
          <h2>{s.mode === 'review' ? 'Original & feedback' : 'Your focus'}</h2>
          <PanelHistory runs={s.panels} />
          <QARecord s={s} compact />
          <FeedbackHistory s={s} />
          {s.intent && (
            <p>
              {s.direction} · {s.intent}
            </p>
          )}
          {s.anchor && (
            <details>
              <summary>{s.sourceLabel} · starting question</summary>
              <QuestionCard q={s.anchor} />
            </details>
          )}
          <ProtocolPicker trial={trial} evidence={draft.evidence} readOnly />
          <Writer {...props} />
        </div>
        <div className="wf-card stack">
          <h2>{s.mode === 'review' ? 'Revise the question' : 'Write your question'}</h2>
          <DesignElementFields
            element={q.element}
            category={draft.category}
            onChange={(element) => edit({ element })}
          />
          <label>
            Question type
            <select
              data-testid="wf-kind"
              value={q.kind}
              onChange={(e) => {
                const kind = e.target.value as Question['kind']
                edit({
                  kind,
                  criteria: q.criteria.map((c) => ({
                    ...c,
                    dimension: kind === 'extraction_only' ? '' : c.dimension || 'Inputs used',
                  })),
                })
              }}
            >
              <option value="extraction_only">Extraction · state or apply a rule</option>
              <option value="derivation_required">Derivation · compute in R</option>
            </select>
          </label>
          <label>
            Public question
            <textarea
              data-testid="wf-prompt"
              rows={5}
              value={q.prompt}
              placeholder="Give the scenario and ask for the result and rationale. Keep the answer private."
              onChange={(e) => edit({ prompt: e.target.value })}
            />
          </label>
          <label>
            Private reference answer
            <textarea
              data-testid="wf-answer"
              rows={4}
              value={q.referenceAnswer || ''}
              onChange={(e) => edit({ referenceAnswer: e.target.value })}
            />
          </label>
          {q.aiSource && (
            <label>
              Evidence for this AI draft
              <select
                value={q.aiSource.evidenceIndex ?? ''}
                onChange={(e) =>
                  edit({
                    aiSource: {
                      ...q.aiSource!,
                      evidenceIndex: e.target.value === '' ? null : Number(e.target.value),
                    },
                  })
                }
              >
                <option value="">Choose a supporting passage</option>
                {draft.evidence.map((e, i) => (
                  <option key={i} value={i}>
                    Passage {i + 1} · {e.quote.slice(0, 45)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <h3>Decision behind the answer</h3>
          <label>
            Short title
            <input
              data-testid="wf-title"
              value={draft.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label>
            When does it apply?
            <input
              data-testid="wf-scope"
              value={draft.scope}
              onChange={(e) => change({ scope: e.target.value })}
            />
          </label>
          <label>
            Protocol rule
            <textarea
              data-testid="wf-rule"
              rows={3}
              value={draft.rule}
              onChange={(e) => change({ rule: e.target.value })}
            />
          </label>
          <label>
            Exceptions, if any
            <input
              value={draft.exceptions}
              onChange={(e) => change({ exceptions: e.target.value })}
            />
          </label>
        </div>
      </div>
      <div className="wf-cols">
        <div className="wf-card stack">
          <h2 data-testid="edit-rubric">Private rubric · {q.criteria.length}</h2>
          <p>
            Write one independently checkable requirement per row.{' '}
            {v2 ? 'Add earns points on pass. Deduct subtracts points on fail. Include at least one Add row.'
              : 'Scoring v1 awards Add points only.'}
          </p>
          {q.criteria.map((c, i) => (
            <div className="wf-edit-criterion stack" key={c.id}>
              <div className="between">
                <b>{i + 1}{!v2 && ' · ' + c.scoring}</b>
                {v2 && (
                  <select aria-label={'Scoring ' + (i + 1)} value={c.scoring}
                    onChange={(e) => rubric(c, { scoring: e.target.value as Criterion['scoring'] })}>
                    <option>Add</option>
                    <option>Deduct</option>
                  </select>
                )}
                <select
                  aria-label={'Importance ' + (i + 1)}
                  value={c.importance}
                  onChange={(e) =>
                    rubric(c, { importance: e.target.value as Criterion['importance'] })
                  }
                >
                  {['High', 'Medium', 'Low'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
                <button
                  className="link"
                  onClick={() => edit({ criteria: q.criteria.filter((x) => x !== c) })}
                >
                  Remove
                </button>
              </div>
              {derive && (
                <select
                  aria-label={'Dimension ' + (i + 1)}
                  value={c.dimension}
                  onChange={(e) => rubric(c, { dimension: e.target.value })}
                >
                  {!dimensions.includes(c.dimension) && (
                    <option value={c.dimension}>Choose dimension</option>
                  )}
                  {dimensions.map((dim) => (
                    <option key={dim}>{dim}</option>
                  ))}
                </select>
              )}
              <textarea
                data-testid="wf-criterion"
                aria-label={'Criterion ' + (i + 1)}
                rows={3}
                value={c.text}
                onChange={(e) => rubric(c, { text: e.target.value })}
              />
            </div>
          ))}
          <button
            className="btn"
            onClick={() =>
              edit({
                criteria: [
                  ...q.criteria,
                  {
                    id: crypto.randomUUID(),
                    importance: 'High',
                    text: '',
                    scoring: 'Add',
                    dimension: derive
                      ? dimensions.find((dim) => !q.criteria.some((c) => c.dimension === dim)) ||
                        'Method'
                      : '',
                  },
                ],
              })
            }
          >
            + Add criterion
          </button>
          {(derive || !!s.rChecks?.rows.length) && <Numbers {...props} />}
          {draft.questions.some((item) => item.kind === 'derivation_required') && (
            <label>
              {checkedR(s, trial)?.passed && draft.questions.length === 1
                ? 'R verification notes · optional'
                : 'Independent R verification · local run above or manual record'}
              <textarea
                data-testid="wf-verification"
                rows={4}
                value={s.derivationRecord}
                placeholder="For a separate R run, record the script, inputs, result, units and tolerance. Cover any additional questions sharing this rule."
                onChange={(e) => update({ derivationRecord: e.target.value, checked: false })}
              />
            </label>
          )}
        </div>
        <div className="wf-card stack">
          <TryDraft {...props} />
          <Critic {...props} canUse={false} />
          {draft.questions.length > 1 && <DecisionSummary s={s} />}
          {draft.questions
            .filter((other) => other.id !== q.id)
            .map((other) => {
              const link = (fields: Partial<Question>) =>
                change({
                  questions: draft.questions.map((item) =>
                    item.id === other.id ? { ...item, ...fields } : item,
                  ),
                })
              return (
                <div className="wf-rule" key={other.id}>
                  <label>
                    Shared question · {other.label || other.element} · private answer
                    <textarea
                      rows={3}
                      value={other.referenceAnswer || ''}
                      onChange={(e) => link({ referenceAnswer: e.target.value })}
                    />
                  </label>
                  {other.aiSource && (
                    <label>
                      Supporting passage
                      <select
                        value={other.aiSource.evidenceIndex ?? ''}
                        onChange={(e) =>
                          link({
                            aiSource: {
                              ...other.aiSource!,
                              evidenceIndex: e.target.value === '' ? null : Number(e.target.value),
                            },
                          })
                        }
                      >
                        <option value="">Select evidence for this question</option>
                        {draft.evidence.map((e, i) => (
                          <option key={i} value={i}>
                            {i + 1} · {e.quote.slice(0, 60)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )
            })}
        </div>
      </div>
      {s.stress?.locked && (
        <section className="wf-card stack">
          <TestBench {...props} />
        </section>
      )}
      <section className="wf-card stack">
        <h3>Before you submit</h3>
        <p data-testid="wf-validation" className={error ? 'warning' : 'info'}>
          {error ||
            'All required fields are complete. Check the answer and each scoring item against the source.'}
        </p>
        <label className="wf-check">
          <input
            data-testid="wf-ready"
            type="checkbox"
            checked={s.checked}
            disabled={!!error}
            onChange={(e) => update({ checked: e.target.checked })}
          />
          I verified the private answer, every scoring item and the shared rule against the
          protocol.
        </label>
        <small>
          Sending locks this version and routes it to a different local reviewer profile.
        </small>
      </section>
    </>
  )
}
