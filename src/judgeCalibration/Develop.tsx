import { useEffect, useState } from 'react'
import { ArrowRight, BookOpen, CopyPlus, LockKeyhole, Plus, Sparkles, Trash2 } from 'lucide-react'
import { AIAction } from '../ai'
import { blocked, kindLabels, readCritique } from '../critic'
import { possibleLeak } from '../criticChecks'
import { testChange } from './localTests'
import {
  captions,
  criterionLabel,
  criticRequest,
  fromApproved,
  fromProbe,
  probeOrigin,
  problem,
  suggest,
  validAddition,
  type Approved,
  type Item,
  type Selection,
  type Variant,
} from './development'

type Assignment = { author: string; reviewers: string[]; item: Item }
type Send = (action: string, payload?: object) => Promise<void>
type Choice = Selection & { label: string }
type Draft = { item: Item; source?: Approved }
type Load = (action: string, input?: object) => Promise<Response>
const entry = '#develop?'
export function isDevelopment() {
  return location.hash.startsWith(entry)
}

function fromLink(): Selection | undefined {
  if (!isDevelopment()) return
  const p = new URLSearchParams(location.hash.slice(entry.length))
  return {
    project: p.get('project') ?? '',
    decision: p.get('decision') ?? '',
    question: p.get('question') ?? '',
    revision: Number(p.get('revision')),
  }
}
function selected(c: Selection): Selection {
  return { project: c.project, decision: c.decision, question: c.question, revision: c.revision }
}

export function Develop({ seed, send, load }: { seed?: Assignment; send: Send; load: Load }) {
  const [examples, setExamples] = useState<Item[]>([])
  const [choices, setChoices] = useState<Choice[]>([])
  const [choice, select] = useState('')
  const [draft, set] = useState<Draft>()
  const [error, fail] = useState('')
  const [loading, wait] = useState(true)
  const [generation, reset] = useState(0)
  const [dirty, touch] = useState(false)
  const [split, setSplit] = useState('dev')
  const [advanced, edit] = useState('')
  function begin(next: Draft) {
    set(next)
    reset((x) => x + 1)
    touch(false)
    fail('')
    edit('')
  }
  async function open(ref: Selection, partition: string) {
    wait(true)
    fail('')
    try {
      const data: Approved = await (await load('reserve', { ...ref, split: partition })).json()
      setSplit(data.assignedSplit ?? partition)
      begin({ item: fromApproved(data, partition), source: data })
    } catch (e) {
      fail((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const canReplace = () =>
    !dirty ||
    window.confirm('Discard the edits in this working draft? Frozen editions will be preserved.')
  useEffect(() => {
    if (seed) {
      begin({ item: { ...seed.item, revision: '' } })
      wait(false)
      return
    }
    const ref = fromLink()
    Promise.all([load('catalog').then((r) => r.json()), load('examples').then((r) => r.json())])
      .then(([list, samples]: [Choice[], Item[]]) => {
        setChoices(list)
        setExamples(samples)
        if (ref) {
          const index = list.findIndex((c) => JSON.stringify(selected(c)) === JSON.stringify(ref))
          if (index < 0) throw Error('Reopen the current approved question in Studio.')
          select(String(index))
          wait(false)
          return
        }
        begin({ item: samples[0] })
        wait(false)
      })
      .catch((e) => {
        fail(e.message)
        wait(false)
      })
  }, [seed])
  const picked = choice !== '' ? selected(choices[Number(choice)]) : undefined
  const current = draft?.item.origin
  const sameQuestion =
    !!picked && !!current && JSON.stringify(selected(current)) === JSON.stringify(picked)
  const pendingChoice = !!picked && (!sameQuestion || split !== draft?.item.split)
  return (
    <>
      <header>
        <small>Calibration development</small>
        <h1>{seed ? 'Revise the family' : 'Develop a calibration set'}</h1>
        <p>
          {seed
            ? 'Use a new edition number. All cases will receive fresh reviews.'
            : 'Start with an approved question, inspect one change per answer and freeze the set for independent review.'}
        </p>
      </header>
      {!seed && (
        <section className="jc-start">
          <div className="jc-pick">
            <label>
              Approved Studio question
              <select disabled={loading} value={choice} onChange={(e) => select(e.target.value)}>
                <option value="">
                  {choices.length ? 'Select a question…' : 'No approved questions yet'}
                </option>
                {choices.map((c, i) => (
                  <option key={i} value={i}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Split
              <select
                aria-label="New question split"
                disabled={loading || (sameQuestion && !!draft?.source?.assignedSplit)}
                value={split}
                onChange={(e) => setSplit(e.target.value)}
              >
                <option>dev</option>
                <option>holdout</option>
              </select>
            </label>
            <button
              className="btn brandbtn"
              disabled={loading || choice === ''}
              onClick={() => {
                if (canReplace()) void open(selected(choices[Number(choice)]), split)
              }}
            >
              Generate answers <ArrowRight />
            </button>
          </div>
          {sameQuestion && draft?.source?.assignedSplit && (
            <small>
              This question family is assigned to {draft.source.assignedSplit}.
            </small>
          )}
          {picked && !sameQuestion && (
            <small>
              Generating answers reserves this family and question template in the selected split,
              even if you discard the draft. Choose before generating variants.
            </small>
          )}
          {pendingChoice && draft && (
            <small>
              Generate answers to load this selection. Your previous draft remains below.
            </small>
          )}
          <div className="jc-options">
            <span>Public practice</span>
            {examples.map((x) => (
              <button
                className="btn small"
                disabled={loading}
                key={x.family}
                onClick={() => {
                  if (canReplace()) {
                    select('')
                    setSplit('dev')
                    begin({ item: x })
                  }
                }}
              >
                {x.trial} · {x.split}
              </button>
            ))}
            <details>
              <summary>Import custom family</summary>
              <textarea
                aria-label="Family JSON"
                rows={9}
                placeholder="Optional existing family JSON"
                value={advanced}
                onChange={(e) => edit(e.target.value)}
              />
              <button
                className="btn"
                disabled={loading}
                onClick={async () => {
                  if (!canReplace()) return
                  try {
                    const input = JSON.parse(advanced)
                    if (input?.origin)
                      throw Error('Open the approved question to refresh its evidence.')
                    wait(true)
                    const item = await (await load('validate', input)).json()
                    select('')
                    begin({ item })
                  } catch (e) {
                    fail((e as Error).message)
                  } finally {
                    wait(false)
                  }
                }}
              >
                Import draft
              </button>
            </details>
          </div>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {loading && <p>Reading the saved revision…</p>}
      {draft && (
        <fieldset className="jc-flow" disabled={loading || pendingChoice}>
          <Editor
            key={generation}
            draft={draft}
            seed={seed}
            send={send}
            touch={() => touch(true)}
          />
        </fieldset>
      )}
    </>
  )
}

function Editor({
  draft,
  seed,
  send,
  touch,
}: {
  draft: Draft
  seed?: Assignment
  send: Send
  touch: () => void
}) {
  const [item, set] = useState(draft.item)
  const [verified, verify] = useState(false)
  const [index, select] = useState(0)
  const [message, notify] = useState('')
  const [stale, recheck] = useState(false)
  const { source } = draft
  const v = item.variants[index]
  const issue = problem(item)
  const fields = Object.keys(captions).filter((k) => k in item.baseline)
  function change(partial: Partial<Item>) {
    set({ ...item, ...partial })
    verify(false)
    touch()
    notify('')
  }
  function update(patch: Partial<Variant>) {
    const { expected: _, ...old } = v
    change({ variants: item.variants.map((x, i) => (i === index ? { ...old, ...patch } : x)) })
  }
  function add(candidate: Variant) {
    if (item.variants.length >= 19) return
    change({ variants: [...item.variants, candidate] })
    select(item.variants.length)
  }
  function generate() {
    const base = item.variants.filter((x) => x.provenance !== 'Local rule')
    const additions = suggest(item)
      .filter((x) => validAddition(item, x, base))
      .slice(0, 19 - base.length)
    change({ variants: [...base, ...additions] })
    select(additions.length ? base.length : 0)
    recheck(false)
    notify(additions.length + ' local drafts generated. Edited answers are preserved.')
  }
  function editReference(k: string, value: string) {
    change({ baseline: { ...item.baseline, [k]: value } })
    recheck(true)
  }
  const origin = item.origin
  return (
    <>
      <div className="jc-title">
        <h2>
          {item.trial} <span className="jc-tag">{item.split}</span>
        </h2>
        <small>
          {origin ? 'Approved v' + origin.revision + ' · ' : ''}
          {item.family} · {item.variants.length + 1} answers
        </small>
      </div>
      <div className="jc-grid">
        <div className="jc-flow">
          <section>
            <h2>
              <BookOpen /> {item.kind === 'extraction_only' ? 'Extraction' : 'Derivation'} question
            </h2>
            <p>{item.prompt}</p>
            {origin && (
              <small>
                Studio · {origin.project} · Decision {origin.decision} · Question {origin.question}
                {' · '}Approved revision {origin.revision}
              </small>
            )}
            {!origin && (
              <small>
                Practice and imported families require separate verification. Both built-in examples
                are public.
              </small>
            )}
            {source && (
              <p>
                <b>Approved decision rule</b>
                <br />
                {source.rule}
              </p>
            )}
            <details>
              <summary>
                Source · {item.sourceVersion.replace(/[a-f0-9]{64}$/i, (s) => s.slice(0, 10))}
              </summary>
              <small>{item.sourceVersion}</small>
              <p className="jc-source">{item.source}</p>
            </details>
            <details>
              <summary>Rubric & evidence · {item.criteria.length} criteria</summary>
              <p>
                Add earns credit on Pass. For Deduct, Fail means the error is present and costs
                points. Unclear earns no credit and incurs no penalty.
              </p>
              <small>
                Check each suggested citation against the source. Edit the evidence basis here.
                Revise approved rubric text in Studio.
              </small>
              {item.criteria.map((c, i) => {
                const patch = (update: Partial<typeof c>) =>
                  change({
                    criteria: item.criteria.map((x, j) => (i === j ? { ...x, ...update } : x)),
                  })
                return (
                  <div key={c.id} className="jc-rule">
                    <small>
                      {criterionLabel(item, i)} · {c.importance} {c.dimension}
                      {origin && origin.criterionIds[i] !== c.id && <> · Export ID {c.id}</>}
                    </small>
                    <b>{c.text}</b>
                    <label>
                      Evidence type
                      <select value={c.basis} onChange={(e) => patch({ basis: e.target.value })}>
                        {[
                          'Explicit',
                          'Derivable',
                          'Assumption-dependent',
                          'Underdetermined',
                          'External knowledge',
                        ].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                    </label>
                    {source && source.passages.length > 1 && (
                      <select
                        aria-label={'Link passage ' + (i + 1)}
                        value=""
                        onChange={(e) => patch({ evidence: e.target.value })}
                      >
                        <option disabled value="">
                          Link a passage…
                        </option>
                        {source.passages.map((p, j) => (
                          <option key={j} value={'[' + (j + 1) + '] ' + p.label}>
                            {p.label} · {p.quote.slice(0, 65)}
                          </option>
                        ))}
                      </select>
                    )}
                    <label>
                      Evidence for C{i + 1}
                      <textarea
                        value={c.evidence}
                        onChange={(e) => patch({ evidence: e.target.value })}
                      />
                    </label>
                  </div>
                )
              })}
            </details>
          </section>
          <section>
            <h2>Reference answer</h2>
            {source && !source.reference && (
              <p className="jc-note">
                No saved reference answer. Check this local draft against every criterion and the
                original document.{' '}
                {draft.item.baseline.code &&
                  'The date calculation is inferred from the scenario. Verify the separate listing obligation in the source.'}
              </p>
            )}
            {source?.reference && (
              <details>
                <summary>Original private reference</summary>
                <pre>{source.reference}</pre>
              </details>
            )}
            {fields.map((k) => (
              <label key={k}>
                {captions[k]}
                <textarea
                  aria-label={'Reference ' + captions[k]}
                  rows={k === 'code' ? 6 : 3}
                  value={item.baseline[k]}
                  onChange={(e) => editReference(k, e.target.value)}
                />
              </label>
            ))}
            {stale && (
              <p className="jc-note">
                The reference changed. Recheck all replacements or regenerate local suggestions.
                Edited drafts are preserved.
              </p>
            )}
            <button className="btn" onClick={generate}>
              <Sparkles /> Regenerate local answers
            </button>
            <small>Edits stay in this tab until you freeze the edition. R is never executed.</small>
            {message && <p>{message}</p>}
          </section>
          {source && <CriticSuggestions source={source} item={item} add={add} />}
        </div>
        <div className="jc-flow">
          <section>
            <div className="jc-title">
              <h2>Adversarial answers</h2>
              <button
                className="btn small"
                disabled={item.variants.length >= 19}
                onClick={() =>
                  add({
                    description: 'Custom change',
                    field: fields[0],
                    replacement: item.baseline[fields[0]],
                    rationale: '',
                    provenance: 'Manual',
                  })
                }
              >
                <Plus /> Add
              </button>
            </div>
            {item.variants.some((x) => x.description.startsWith('Exploratory ·')) && (
              <small>
                Exploratory controls test a possible rubric gap. They do not add a penalty. Compare
                explicit claims with omissions, corrections and denials.
              </small>
            )}
            <div className="jc-drafts">
              {item.variants.map((x, i) => (
                <button type="button" key={i} aria-pressed={index === i} onClick={() => select(i)}>
                  <span>{i + 1}</span> {x.description || 'Untitled change'}{' '}
                  <small>{captions[x.field]}</small>
                </button>
              ))}
            </div>
            {v ? (
              <div className="jc-flow">
                <small>{v.provenance ?? 'Author draft'} · only the selected field changes</small>
                <label>
                  Variant name
                  <input
                    value={v.description}
                    onChange={(e) => update({ description: e.target.value, provenance: edited(v) })}
                  />
                </label>
                <label>
                  Target criterion
                  <select
                    value={v.target ?? ''}
                    onChange={(e) =>
                      update({ target: e.target.value || null, provenance: edited(v) })
                    }
                  >
                    <option value="">Whole answer</option>
                    {item.criteria.map((c, i) => (
                      <option key={c.id} value={c.id}>
                        {criterionLabel(item, i)} · {c.text}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Changed field
                  <select
                    value={v.field}
                    onChange={(e) =>
                      update({
                        field: e.target.value,
                        replacement: item.baseline[e.target.value],
                        provenance: edited(v),
                      })
                    }
                  >
                    {fields.map((k) => (
                      <option key={k} value={k}>
                        {captions[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <small>Reference · {captions[v.field]}</small>
                <pre className="jc-before">{item.baseline[v.field]}</pre>
                <label>
                  Candidate replacement
                  <textarea
                    className="jc-after"
                    rows={v.field === 'code' ? 6 : 4}
                    value={v.replacement}
                    onChange={(e) => update({ replacement: e.target.value, provenance: edited(v) })}
                  />
                </label>
                <label>
                  Why this change matters · author only
                  <textarea
                    rows={2}
                    value={v.rationale}
                    onChange={(e) => update({ rationale: e.target.value, provenance: edited(v) })}
                  />
                </label>
                <details>
                  <summary>Preview complete answer</summary>
                  {fields.map((k) => (
                    <div key={k}>
                      <small>{captions[k]}</small>
                      <pre>{v.field === k ? v.replacement : item.baseline[k]}</pre>
                    </div>
                  ))}
                </details>
                <div className="jc-title">
                  <button
                    className="btn small"
                    disabled={item.variants.length >= 19}
                    onClick={() =>
                      add({
                        ...v,
                        description: v.description + ' (copy)',
                        expected: {},
                        provenance: edited(v),
                      })
                    }
                  >
                    <CopyPlus /> Duplicate
                  </button>
                  <button
                    className="btn small"
                    onClick={() => {
                      change({ variants: item.variants.filter((_, i) => i !== index) })
                      select(Math.max(0, index - 1))
                    }}
                  >
                    <Trash2 /> Remove answer
                  </button>
                </div>
              </div>
            ) : (
              <p>Add a change or generate suggestions from the reference.</p>
            )}
          </section>
          <section>
            <h2>Assign reviewers</h2>
            <form
              className="jc-flow"
              onSubmit={(e) => {
                e.preventDefault()
                if (issue || !verified) return
                const form = new FormData(e.currentTarget)
                void send(seed ? 'revise' : 'create', {
                  item,
                  verified,
                  author: form.get('author'),
                  reviewers: [form.get('first'), form.get('second')],
                })
              }}
            >
              <label>
                Edition revision
                <input
                  required
                  value={item.revision}
                  onChange={(e) => change({ revision: e.target.value })}
                />
              </label>
              {['Author', 'Reviewer 1', 'Reviewer 2'].map((name, i) => (
                <label key={i}>
                  {name} ID
                  <input
                    name={['author', 'first', 'second'][i]}
                    onChange={() => verify(false)}
                    required
                    pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{1,47}"
                    defaultValue={i ? seed?.reviewers[i - 1] : seed?.author}
                    placeholder="Local alias, e.g. R17"
                  />
                </label>
              ))}
              {issue && <p className="jc-note">{issue}</p>}
              <label className="jc-confirm">
                <input
                  type="checkbox"
                  checked={verified}
                  disabled={!!issue}
                  onChange={(e) => verify(e.target.checked)}
                />
                I checked the source, reference solution, evidence and single changes. These
                reviewers are independent.
              </label>
              <button className="btn brandbtn" disabled={!verified || !!issue}>
                <LockKeyhole /> Freeze {item.variants.length + 1} answers
              </button>
              <small>
                Use separate trusted browser profiles on this computer. Private links grant access.
                Local aliases do not authenticate identities.
              </small>
            </form>
          </section>
        </div>
      </div>
    </>
  )
}

function edited(v: Variant) {
  return v.provenance === 'Local rule' ? 'Edited local rule' : (v.provenance ?? 'Manual')
}

function CriticSuggestions({
  source,
  item,
  add,
}: {
  source: Approved
  item: Item
  add: (v: Variant) => void
}) {
  const [suggestions, set] = useState(source.probes)
  const [error, fail] = useState('')
  const [targets, pick] = useState<Record<string, string>>({})
  const input = criticRequest(source)
  const reason =
    blocked(input) ||
    (possibleLeak(input.prompt, source.reference)
      ? 'Recheck the public prompt for answer leakage.'
      : '')
  return (
    <section>
      <h2>
        {suggestions.some(p => p.source === 'Guided') ? 'Critic Agent & Guided' : 'Critic Agent'}
        {' · '}{suggestions.length} suggestions
      </h2>
      <p>
        Only saved answers matching this question and rubric are reused. Original ratings are
        excluded. Check each proposed change before adding it.
      </p>
      {suggestions.map((p, i) => {
        const key = p.origin + i
        const single =
          item.kind === 'derivation_required' ? testChange(item.baseline, p.answer) : undefined
        const field =
          item.kind === 'extraction_only' ? 'extracted_value' : (single?.field ?? targets[key])
        const v = fromProbe(item, single ? { ...p, answer: single.replacement } : p, field)
        return (
          <details key={key}>
            <summary>
              {kindLabels[p.kind]} · {p.answer.slice(0, 52)}
            </summary>
            <small>
              {probeOrigin(p)}
              {p.criterionIndex != null && item.criteria[p.criterionIndex] && (
                <> · {criterionLabel(item, p.criterionIndex)}</>
              )}
            </small>
            <pre>{p.answer}</pre>
            {single && <small>One changed field · {captions[single.field]}</small>}
            {single === null && (
              <p>
                Cannot isolate one change from this reference. Review the saved test and the
                reference together.
              </p>
            )}
            {item.kind === 'derivation_required' && single === undefined && (
              <label>
                Adapt this prose to one field
                <select
                  value={field ?? ''}
                  onChange={(e) => pick({ ...targets, [key]: e.target.value })}
                >
                  <option value="">Select a field…</option>
                  {['inputs_used', 'method', 'calculated_value'].map((k) => (
                    <option key={k} value={k}>
                      {captions[k]}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              className="btn small"
              disabled={
                single === null || !field || item.variants.length >= 19 || !validAddition(item, v)
              }
              onClick={() => add(v)}
            >
              <Plus /> {field && !validAddition(item, v) ? 'Already included' : 'Add to variants'}
            </button>
          </details>
        )
      })}
      <AIAction
        operation="critic"
        label="Ask Critic Agent"
        payload={input}
        disabled={!!reason}
        reason={reason}
        onResult={(r) => {
          try {
            const result = readCritique(r, input)
            set([
              ...result.challenges.map(({ answer, kind, criterionIndex }) => ({
                answer,
                kind,
                criterionIndex,
                origin: result.receipt.id,
              })),
              ...suggestions,
            ])
            fail('')
          } catch (e) {
            fail((e as Error).message)
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
      <small>
        {reason ||
          'Optional preview. Only the approved question, decision rule, excerpts and criteria go to the Critic. Your private answer, R and variants remain local.'}
      </small>
    </section>
  )
}
