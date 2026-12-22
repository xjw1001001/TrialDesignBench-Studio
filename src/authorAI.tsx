import { useState } from 'react'
import { AIAction } from './ai'
import { defaultDifficulty, type Difficulty } from './authoring'
import { DifficultySelect } from './DifficultySelect'
import { cats, Modal, stamp, uid, useApp } from './core'
import type { Content, Criterion, Decision, DraftSource, Evidence, Question, Section } from './types'
import './authorAI.css'

type Suggestion = Pick<Content, 'title' | 'category' | 'scope' | 'rule' | 'exceptions'> & {
  quote: string
}
type SuggestedQuestion = Pick<Question, 'label' | 'prompt' | 'kind' | 'element'> & {
  evidenceIndex: number
  criteria: Pick<Criterion, 'text' | 'dimension' | 'importance'>[]
}

// Keep only attribution in the decision. Usage and service details live in the API receipt.
const sourceOf = ({ id, time, model }: DraftSource): DraftSource => ({ id, time, model })

export function DraftWithAI({
  section,
  passage,
  d,
  create,
  replace,
}: {
  section: Section
  passage: string
  d?: Decision
  create: (c: Content) => void
  replace?: (c: Content, evidence: Evidence) => void
}) {
  const [proposal, stage] = useState<Content>()
  const [confirm, ask] = useState(false)
  const { toast } = useApp()
  const close = () => {
    stage(undefined)
    ask(false)
  }
  function review(value: Suggestion, receipt: DraftSource) {
    const { title, category, scope, rule, exceptions, quote } = value
    if (
      !quote?.trim() ||
      !passage.includes(quote) ||
      !section.text.includes(quote) ||
      !cats.includes(category)
    ) {
      toast('Could not match this decision to the selected source. Select a passage and try again.')
      return
    }
    stage({
      title,
      category,
      scope,
      rule,
      exceptions,
      evidence: [{ sectionId: section.id, quote, aiSource: sourceOf(receipt) }],
      questions: [],
    })
  }
  return (
    <>
      <AIAction
        operation="decision"
        label="Draft with AI"
        payload={{ passage }}
        onResult={({ value, receipt }) => review(value, receipt)}
      />
      {proposal && (
        <Modal wide title="Review AI draft" close={close}>
          <div className="stack author-preview">
            <p className="hint">
              {proposal.evidence[0].aiSource?.model} · Check the rule and its scope against the cited
              passage.
            </p>
            <div>
              <div className="eyebrow">{proposal.category}</div>
              <h3>{proposal.title}</h3>
            </div>
            <div>
              <b>Decision rule</b>
              <p>{proposal.rule}</p>
            </div>
            <div>
              <b>When it applies</b>
              <p>{proposal.scope}</p>
            </div>
            <div>
              <b>Exceptions and missing information</b>
              <p>{proposal.exceptions || 'No exceptions proposed. Verify before review.'}</p>
            </div>
            <div>
              <b>Exact excerpt · {section.title}</b>
              <blockquote>{proposal.evidence[0].quote}</blockquote>
            </div>
            {d && confirm && (
              <div className="warning" role="alert">
                This will replace the current decision and its evidence.{' '}
                {d.questions.length > 0 && (
                  <>
                    The {d.questions.length} linked question{d.questions.length === 1 ? '' : 's'} and
                    associated scoring criteria will be cleared.{' '}
                  </>
                )}
                Create a new draft to keep both versions.
              </div>
            )}
            <div className="modalfoot">
              <button type="button" className="btn" onClick={close}>
                Cancel
              </button>
              {d && replace && (
                <button
                  type="button"
                  className={confirm ? 'btn dangerbtn' : 'btn'}
                  onClick={() => {
                    if (!confirm) return ask(true)
                    replace(proposal, proposal.evidence[0])
                    close()
                  }}
                >
                  {confirm ? 'Confirm replacement' : 'Replace current draft…'}
                </button>
              )}
              <button
                type="button"
                className="btn brandbtn"
                onClick={() => {
                  create(proposal)
                  close()
                }}
              >
                {d ? 'Create new draft' : 'Create draft'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export function canGenerateAIQuestions(d: Decision) {
  return !!(
    d.title.trim() &&
    d.rule.trim() &&
    d.scope.trim() &&
    d.evidence.length &&
    d.evidence.every((e) => e.quote.trim())
  )
}

export function AIQuestions({ d, preview }: { d: Decision; preview: (items: Question[]) => void }) {
  const [count, choose] = useState(3)
  const [difficulty, setDifficulty] = useState<Difficulty>(defaultDifficulty)
  const { toast } = useApp()
  const { title, rule, scope, exceptions } = d
  const evidence = d.evidence.map((e) => e.quote)
  const ready = canGenerateAIQuestions(d)
  function review(items: SuggestedQuestion[], receipt: DraftSource) {
    if (difficulty === 'hard' && items.length === 0) {
      toast('No hard questions were supported. Link more evidence or try Standard.')
      return
    }
    if (
      items.length > count ||
      (difficulty === 'standard' && items.length !== count) ||
      items.some((q) => !Number.isInteger(q.evidenceIndex) || !evidence[q.evidenceIndex])
    ) {
      toast('The proposed questions could not be matched to this evidence.')
      return
    }
    preview(
      items.map(({ label, prompt, kind, element, criteria, evidenceIndex }) => ({
        id: uid(),
        label,
        prompt,
        kind,
        element,
        aiSource: { ...sourceOf(receipt), evidenceIndex },
        criteria: criteria.map(({ text, importance, dimension }) => ({
          id: uid(),
          text,
          importance,
          dimension,
          scoring: 'Add',
        })),
      })),
    )
  }
  return (
    <div className="author-count">
      <DifficultySelect compact multiple value={difficulty} onChange={setDifficulty} />
      <AIAction
        key={difficulty}
        operation="questions"
        label="AI questions"
        payload={{ title, rule, scope, exceptions, evidence, count, difficulty }}
        disabled={!ready}
        reason={
          ready
            ? 'Generate questions from the linked evidence'
            : 'Enter a title, rule, scope and evidence in Decision first.'
        }
        onResult={({ value, receipt }) => review(value.questions, receipt)}
      />
      <select
        aria-label="Number of AI questions"
        title="Number of AI questions"
        value={count}
        onChange={(e) => choose(Number(e.target.value))}
      >
        {[1, 2, 3].map((n) => (
          <option value={n} key={n}>
            {n}
          </option>
        ))}
      </select>
    </div>
  )
}

export function ProposedRubric({ q, d }: { q: Question; d: Decision }) {
  const index = q.aiSource?.evidenceIndex
  if (index == null) return null
  return (
    <details className="author-rubric">
      <summary>
        Evidence {index + 1} and scoring criteria ·{' '}
        {q.kind === 'extraction_only' ? 'Extraction' : 'Derivation with R'}
      </summary>
      <blockquote>{d.evidence[index]?.quote}</blockquote>
      {q.criteria.map((c) => (
        <p key={c.id}>
          <b>
            {c.dimension && c.dimension + ' · '}
            {c.importance} · Add
          </b>{' '}
          {c.text}
        </p>
      ))}
    </details>
  )
}

export function QuestionSource({
  q,
  d,
  update,
}: {
  q: Question
  d: Decision
  update?: (q: Partial<Question>) => void
}) {
  const source = q.aiSource
  if (!source) return null
  const idx = source.evidenceIndex
  const evidence = idx == null ? undefined : d.evidence[idx]
  return (
    <details className="author-rubric" open={!evidence || undefined}>
      <summary>
        AI-assisted · {source.model} ·{' '}
        {evidence && idx !== null ? 'Evidence ' + (idx + 1) : 'Relink evidence'}
      </summary>
      <p className="hint">
        Generated {stamp(source.time)} · Request {source.id}
      </p>
      {!evidence && (
        <p role="alert" className="warning">
          The original excerpt was removed. Select supporting evidence and verify the question.
        </p>
      )}
      {update && (
        <label>
          Supporting evidence
          <select
            value={evidence ? String(idx) : ''}
            onChange={(e) => update({ aiSource: { ...source, evidenceIndex: Number(e.target.value) } })}
          >
            <option disabled value="">
              Choose linked evidence…
            </option>
            {d.evidence.map((e, i) => (
              <option key={i} value={i}>
                {i + 1} · {e.quote.slice(0, 68)}
              </option>
            ))}
          </select>
        </label>
      )}
      {evidence && <blockquote>{evidence.quote}</blockquote>}
    </details>
  )
}
