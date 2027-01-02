import { useState } from 'react'
import { Plus, Sparkles, Trash2, X, ArrowDown, ArrowUp, Upload } from 'lucide-react'
import { uid, useApp, Modal, Empty, ErrorBox, FileBox, nav, urlD } from './core'
import { findRepeatedPrompt } from './placement'
import { DesignElementFields } from './DesignElementFields'
import { AutoText } from './AutoText'
import { FoldSection, FoldText } from './FoldSection'
import { ReadingView } from './ReadingView'
import { CriticButton } from './CriticAgent'
import { LinkedRules } from './LinkedRules'
import { scoringVersion } from './scoringVersion'
import {
  defaultDesignElement,
  generateQuestions,
  parseIntake,
  intakeIdentity,
  scopeChanged,
} from './domain'
import { AIQuestions, canGenerateAIQuestions, ProposedRubric, QuestionSource } from './authorAI'
import type { Decision, Content, Question, Criterion } from './types'
const dims = ['Inputs used', 'Method', 'Calculated value']
const blank = (dimension = ''): Criterion => ({
  id: uid(),
  text: '',
  importance: 'Medium',
  scoring: 'Add',
  dimension,
})

function ReferenceAnswer({
  value,
  onChange,
}: {
  value?: string
  onChange: (answer: string) => void
}) {
  return (
    <FoldSection
      heading="Reference answer · Private · Optional"
      preview={value}
      initialOpen={!!value?.trim()}
    >
      <p className="hint pad">
        For local review only. Hidden from the agent and excluded from intake exports.
      </p>
      <AutoText
        className="prose-field"
        aria-label="Reference answer"
        rows={3}
        placeholder="What should a correct answer say?"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
      />
    </FoldSection>
  )
}

export function Questions({
  d,
  set,
  editable,
}: {
  d: Decision
  set: (p: Partial<Content>) => void
  editable: boolean
}) {
  const { toast, trials, ds } = useApp()
  const trial = trials.find((t) => t.id === d.trialId)!
  const [source, origin] = useState(''),
    [mismatch, warn] = useState(false),
    [checked, agree] = useState(false)
  const [skipped, skip] = useState<string[]>([])
  const [pos, choose] = useState(() =>
      Math.max(
        0,
        d.questions.findIndex((q) => q.id === location.hash.split('/')[3]),
      ),
    ),
    [pending, stage] = useState<Question[]>([]),
    [prompt, open] = useState(''),
    [msg, error] = useState('')
  const qs = d.questions,
    q = qs[pos]
  const duplicate = q && findRepeatedPrompt(ds, d.trialId, q.prompt, q)
  function list(a: Question[]) {
    set({ questions: a })
  }
  function patch(v: Partial<Question>) {
    list(qs.map((val, i) => (i === pos ? { ...val, ...v } : val)))
  }
  function update(c: Criterion, p: Partial<Criterion>) {
    patch({ criteria: q.criteria.map((a) => (a.id === c.id ? { ...a, ...p } : a)) })
  }
  function move(delta: number) {
    const copy = qs.slice(),
      dest = pos + delta
    copy.splice(dest, 0, ...copy.splice(pos, 1))
    list(copy)
    choose(dest)
  }
  function append(a: Question[]) {
    choose(qs.length)
    list([...qs, ...a])
    if (a.length) nav(urlD(d.id, 'questions') + '/' + a[0].id)
    open('')
    error('')
  }
  function gen() {
    try {
      skip([])
      stage(generateQuestions(d))
      open('Generate questions')
      error('')
    } catch (e) {
      error((e as Error).message)
    }
  }
  async function load(f: File) {
    try {
      if (f.size > 5 * 1024 * 1024) throw Error('Choose an intake under 5 MB.')
      const input = JSON.parse((await f.text()).replace(/^\uFEFF/, ''))
      const identity = intakeIdentity(input, trial)
      const a = parseIntake(input)
      origin(identity.source)
      warn(identity.mismatch)
      agree(false)
      skip([])
      stage(a)
      open('Import questions')
      error('')
    } catch (e) {
      error((e as Error).message)
    }
  }
  function switchKind(kind: Question['kind']) {
    const criteria = q.criteria.map((c, i) => ({
      ...c,
      dimension: kind === 'extraction_only' ? '' : dims[Math.min(i, 2)],
    }))
    if (kind === 'derivation_required')
      for (const dim of dims)
        if (!criteria.some((c) => c.dimension === dim)) criteria.push(blank(dim))
    patch({ kind, criteria })
  }
  const imported = prompt === 'Import questions'
  const generated = prompt === 'Review AI questions'
  const selected = pending.filter((p) => !skipped.includes(p.id))
  const promptKey = (q: Question) => q.prompt.trim().replace(/\s+/g, ' ').toLowerCase()
  const repeated = new Set(selected.map(promptKey)).size !== selected.length
  const crossDuplicate = selected.some((p) =>
    findRepeatedPrompt(
      ds.filter((item) => item.id !== d.id),
      d.trialId,
      p.prompt,
    ),
  )
  const blocked =
    !selected.length || repeated || crossDuplicate || (imported && mismatch && !checked)
  const duplicates = selected.some((p) => qs.some((q) => promptKey(q) === promptKey(p)))
  return (
    <>
      <div className="question-head">
        <div>
          <h2>Questions & rubrics</h2>
          <p className="hint">
            {editable && !canGenerateAIQuestions(d)
              ? 'To use AI questions, add a title, rule, scope and evidence in Decision.'
              : 'Score evidence from each answer against individual criteria.'}
          </p>
        </div>
        {editable && (
          <div className="actions author-actions">
            <button className="btn" onClick={() => open('Load intake')}>
              <Upload />
              Import JSON
            </button>
            <button
              className="btn"
              onClick={() =>
                append([
                  {
                    id: uid(),
                    prompt: '',
                    kind: 'extraction_only',
                    element: defaultDesignElement(d.category),
                    label: 'Custom question',
                    criteria: [blank()],
                  },
                ])
              }
            >
              <Plus />
              Add question
            </button>
            <button className="btn brandbtn" onClick={gen}>
              <Sparkles />
              Generate questions
            </button>
            <AIQuestions
              d={d}
              preview={(items) => {
                skip([])
                stage(items)
                open('Review AI questions')
                error('')
              }}
            />
          </div>
        )}
      </div>
      {prompt !== 'Load intake' && <ErrorBox error={msg} />}
      {!qs.length ? (
        <div className="panel">
          <Empty title="No questions yet">
            <p>Generate drafts from this rule, import an intake file or write your own.</p>
          </Empty>
        </div>
      ) : (
        <div className="questions-grid">
          <section className="panel qlist">
            <div className="eyebrow">Question set · {qs.length}</div>
            {q && (
              <div className="question-reader-actions">
                <ReadingView q={q} />
              </div>
            )}
            {qs.map((item, i) => (
              <button
                key={item.id}
                className={i === pos ? 'chosen' : ''}
                onClick={() => nav(urlD(d.id, 'questions') + '/' + item.id)}
              >
                <b>
                  Q{String(i + 1).padStart(2, '0')} · {item.label}
                </b>
                <p>{item.prompt || 'Write a prompt'}</p>
                <small>
                  {item.criteria.length} {item.criteria.length === 1 ? 'criterion' : 'criteria'}
                  {item.aiSource && (editable ? ' · AI draft' : ' · AI-assisted')}
                </small>
              </button>
            ))}
            <details>
              <summary>Decision rule</summary>
              <p>{d.rule || 'No rule yet'}</p>
            </details>
          </section>
          {q && (
            <div className="stack">
              <section className="panel block">
                <div className="between">
                  <h2>Question {pos + 1}</h2>
                  <CriticButton trial={trial} content={d} question={q} decision={d} />
                  {editable && (
                    <div className="actions">
                      <button
                        title="Move question up"
                        className="icon"
                        disabled={!pos}
                        onClick={() => move(-1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        title="Move question down"
                        className="icon"
                        disabled={pos === qs.length - 1}
                        onClick={() => move(1)}
                      >
                        <ArrowDown />
                      </button>
                      <button
                        title="Remove question"
                        className="icon danger"
                        onClick={() => open('Remove question')}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  )}
                </div>
                <QuestionSource key={q.id} q={q} d={d} update={editable ? patch : undefined} />
                {duplicate && (
                  <div className="warning">
                    Duplicate prompt in this trial. Check the{' '}
                    <a
                      className="link"
                      href={'#' + urlD(duplicate.d.id, 'questions') + '/' + duplicate.q.id}
                    >
                      matching question
                    </a>{' '}
                    before review.
                  </div>
                )}
                <LinkedRules
                  key={'links-' + q.id}
                  d={d}
                  q={q}
                  update={editable ? patch : undefined}
                />
                <fieldset disabled={!editable} className="stack">
                  <label>
                    Question label
                    <AutoText
                      rows={1}
                      value={q.label}
                      onChange={(e) => patch({ label: e.target.value })}
                    />
                  </label>
                  <div className="form-pair">
                    <label>
                      Type
                      <select
                        value={q.kind}
                        onChange={(e) => switchKind(e.target.value as Question['kind'])}
                      >
                        <option value="extraction_only">Extraction only</option>
                        <option value="derivation_required">Derivation with R</option>
                      </select>
                    </label>
                    <DesignElementFields
                      key={q.id}
                      element={q.element}
                      category={d.category}
                      onChange={(element) => patch({ element })}
                    />
                  </div>
                  <FoldText
                    key={'prompt-' + q.id}
                    label="Prompt shown to the agent"
                    className="prose-field"
                    rows={3}
                    value={q.prompt}
                    onChange={(e) => patch({ prompt: e.target.value })}
                  />
                  <ReferenceAnswer
                    key={q.id}
                    value={q.referenceAnswer}
                    onChange={(referenceAnswer) => patch({ referenceAnswer })}
                  />
                </fieldset>
              </section>
              <FoldSection
                key={q.id}
                className="panel block fold-rubric"
                headingTag="h2"
                heading={
                  <>
                    <span>Scoring rubric ({q.criteria.length})</span>
                    <span className="phase">Hidden from agent</span>
                  </>
                }
                preview={q.criteria[0]?.text || 'No criteria yet.'}
              >
                <p className="hint pad">
                  High = 3 points · Medium = 2 · Low = 1.{' '}
                  {scoringVersion() === '2'
                    ? 'Add earns credit on pass. Deduct describes a specific error and subtracts points on fail. Only Add sets the maximum score.'
                    : 'Scoring v1 counts only Add criteria.'}
                </p>
                {scoringVersion() === '1' && q.criteria.some((c) => c.scoring === 'Deduct') && (
                  <div className="warning">
                    Deduct is unsupported in scoring v1. Review the wording before converting it to
                    Add, or remove it.
                  </div>
                )}
                <fieldset disabled={!editable} className="criteria">
                  {q.criteria.map((c, i) => (
                    <div className="crit" key={c.id}>
                      <div className="actions">
                        <b>{i + 1}</b>
                        {q.kind === 'derivation_required' && (
                          <select
                            className="compact"
                            aria-label="Dimension"
                            value={c.dimension}
                            onChange={(e) => update(c, { dimension: e.target.value })}
                          >
                            {dims.map((a) => (
                              <option key={a}>{a}</option>
                            ))}
                          </select>
                        )}
                        <select
                          className="compact"
                          aria-label="Importance"
                          value={c.importance}
                          onChange={(e) =>
                            update(c, { importance: e.target.value as Criterion['importance'] })
                          }
                        >
                          {['High', 'Medium', 'Low'].map((a) => (
                            <option key={a}>{a}</option>
                          ))}
                        </select>
                        <select
                          className="compact"
                          aria-label="Scoring"
                          value={c.scoring}
                          onChange={(e) =>
                            update(c, { scoring: e.target.value as Criterion['scoring'] })
                          }
                        >
                          <option>Add</option>
                          <option disabled={scoringVersion() === '1'}>Deduct</option>
                        </select>
                        {editable && (
                          <button
                            className="icon danger"
                            title="Remove criterion"
                            onClick={() =>
                              patch({ criteria: q.criteria.filter((v) => v.id !== c.id) })
                            }
                          >
                            <X />
                          </button>
                        )}
                      </div>
                      <AutoText
                        rows={2}
                        value={c.text}
                        aria-label={'Criterion ' + (i + 1)}
                        placeholder={c.scoring === 'Deduct'
                          ? 'Describe the specific error that triggers this penalty…'
                          : 'Describe what a correct answer must show…'}
                        onChange={(e) => update(c, { text: e.target.value })}
                      />
                    </div>
                  ))}
                </fieldset>
                {editable && (
                  <button
                    className="link"
                    onClick={() =>
                      patch({
                        criteria: [
                          ...q.criteria,
                          blank(q.kind === 'extraction_only' ? '' : dims[0]),
                        ],
                      })
                    }
                  >
                    <Plus />
                    Add criterion
                  </button>
                )}
              </FoldSection>
            </div>
          )}
        </div>
      )}
      {prompt && (
        <Modal
          title={prompt}
          close={() => {
            open('')
            error('')
          }}
          wide={imported || generated || prompt === 'Generate questions'}
        >
          {prompt === 'Load intake' ? (
            <div className="stack">
              <p>
                Import questions and scoring criteria into this decision. Check that every item
                belongs to this rule.
              </p>
              <FileBox label="Choose an intake JSON file" onText={load} />
              <ErrorBox error={msg} />
            </div>
          ) : prompt === 'Confirm replacement' ? null : prompt === 'Remove question' ? (
            <>
              <p>
                Remove this question and its {q.criteria.length} criteria from the current draft?
              </p>
              <div className="modalfoot">
                <button className="btn" onClick={() => open('')}>
                  Cancel
                </button>
                <button
                  className="btn dangerbtn"
                  onClick={() => {
                    list(qs.filter((v) => v.id !== q.id))
                    choose(Math.max(0, pos - 1))
                    open('')
                  }}
                >
                  Remove
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="hint">
                {generated
                  ? pending[0]?.aiSource?.model +
                    ' · Check each prompt, quoted evidence and scoring rule before adding it to the draft.'
                  : prompt === 'Generate questions'
                    ? 'Local templates generate editable drafts without a model call. Review each scenario against your source.'
                    : 'Verify these imported prompts and criteria before submission.'}
              </p>
              {imported ? (
                <div className={mismatch ? 'warning' : 'info'}>
                  {source ? 'Source trial · ' + source : 'No trial identifier supplied'}
                  <br />
                  Destination · {trial.name}
                  {mismatch && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => agree(e.target.checked)}
                      />
                      These trials differ. I will adapt each question and verify its evidence for{' '}
                      {trial.name}.
                    </label>
                  )}
                </div>
              ) : (
                !generated &&
                scopeChanged(d) && (
                  <p className="warning">
                    These examples use the original scope and exceptions. Check for conflicts with
                    your decision before adding them.
                  </p>
                )
              )}
              {pending.map((v) => (
                <div className="sample" key={v.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!skipped.includes(v.id)}
                      onChange={(e) =>
                        skip(
                          e.target.checked ? skipped.filter((i) => i !== v.id) : [...skipped, v.id],
                        )
                      }
                    />
                    <b>
                      {v.label} · {v.criteria.length}{' '}
                      {v.criteria.length === 1 ? 'criterion' : 'criteria'}
                    </b>
                  </label>
                  <p>{v.prompt}</p>
                  {generated && <ProposedRubric q={v} d={d} />}
                </div>
              ))}
              {crossDuplicate && (
                <p className="warning">
                  A selected prompt already belongs to another decision in this trial. Deselect it
                  or link the original question to an additional decision.
                </p>
              )}
              {repeated && (
                <p className="warning">
                  Some selected questions repeat. Select one copy of each prompt.
                </p>
              )}
              {duplicates && (
                <p className="warning">
                  Some prompts already exist. Replacing will overwrite all current questions and
                  edits.
                </p>
              )}
              <div className="modalfoot">
                <button className="btn" onClick={() => open('')}>
                  Cancel
                </button>
                {qs.length > 0 && (
                  <button
                    className="btn"
                    disabled={blocked}
                    onClick={() => open('Confirm replacement')}
                  >
                    Replace all…
                  </button>
                )}
                <button
                  disabled={duplicates || blocked}
                  className="btn brandbtn"
                  onClick={() => append(selected)}
                >
                  Add {selected.length} question{selected.length === 1 ? '' : 's'}
                </button>
              </div>
            </>
          )}
          {prompt === 'Confirm replacement' && (
            <div className="replace-confirm">
              <p>
                Replace all {qs.length} questions and their rubrics with {selected.length} new
                drafts? Your current edits will be lost.
              </p>
              <div className="modalfoot">
                <button className="btn" onClick={() => open('')}>
                  Cancel
                </button>
                <button
                  className="btn dangerbtn"
                  onClick={() => {
                    choose(0)
                    list(selected)
                    open('')
                    toast('Questions replaced')
                  }}
                >
                  Confirm replacement
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
