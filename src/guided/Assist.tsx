import { useState } from 'react'
import { AIAction } from '../ai'
import { verifiedReply } from '../AgentDiscussion'
import { fromComposition, mergeQuotes, sectionName, type Difficulty } from '../authoring'
import { DifficultySelect } from '../DifficultySelect'
import { blocked, criticPayload, readCritique } from '../critic'
import { criticChecks, type CriticFinding } from '../criticChecks'
import { ErrorBox, useApp } from '../core'
import type { Evidence, Trial, Question } from '../types'
import { applySuggestion, changeDifficulty, question, sessionDifficulty, type Session } from './state'
import { protocolTrial } from './protocol'
import { startQA } from './qa'

export type Props = { s: Session; trial: Trial; update: (patch: Partial<Session>) => void }
export function QuestionCard({ q, previous }: { q: Question; previous?: Question }) {
  return (
    <div className="wf-question">
      <small>
        {q.element} · {q.kind === 'extraction_only' ? 'Extraction' : 'Derivation with R'}
      </small>
      <div className="wf-overline">Public question</div>
      <p className="wf-prompt">{q.prompt || 'Empty prompt'}</p>
      <div className="wf-overline">Private answer</div>
      <p>{q.referenceAnswer || 'No reference answer recorded'}</p>
      <div className="wf-overline">Private rubric · {q.criteria.length}</div>
      {q.criteria.map((c, i) => {
        const changed =
          previous &&
          !previous.criteria.some(
            (old) =>
              old.text === c.text &&
              old.scoring === c.scoring &&
              old.dimension === c.dimension &&
              old.importance === c.importance,
          )
        return (
          <div className={'wf-criterion' + (changed ? ' wf-new' : '')} key={c.id}>
            <b>
              {changed ? 'New / changed · ' : ''}
              {i + 1} · {c.scoring} · {c.importance}
              {c.dimension && ' · ' + c.dimension}
            </b>
            <p>{c.text || 'Empty criterion'}</p>
          </div>
        )
      })}
    </div>
  )
}

export function EvidenceAssist({
  difficulty,
  candidates: matches,
  query,
  selected,
  add,
  trial,
}: {
  difficulty?: Difficulty
  candidates: Evidence[]
  query: string
  selected: Evidence[]
  add: (e: Evidence[]) => void
  trial: Trial
}) {
  const [results, set] = useState<Evidence[]>([])
  const [error, bad] = useState('')
  const [pages, pick] = useState('')
  const numbers = pages.trim()
    ? pages
        .trim()
        .split(/[,，\s]+/)
        .map(Number)
    : []
  const selectedPages = numbers.map((n) => trial.workflowProtocol?.sections[n - 1])
  const invalid =
    numbers.length > 80 ||
    !!numbers.find((n) => !Number.isInteger(n)) ||
    new Set(numbers).size !== numbers.length ||
    selectedPages.some((p) => !p?.text.trim())
  const candidates = numbers.length
    ? selectedPages.flatMap((p) => (p ? [{ sectionId: p.id, quote: p.text }] : []))
    : matches
  const tooLarge = !!numbers.length && candidates.reduce((n, c) => n + c.quote.length, 0) > 40000
  if (!query.trim()) return null
  return (
    <div className="wf-assist">
      <details>
        <summary>Choose specific protocol pages for AI</summary>
        <label>
          Page numbers
          <input
            data-testid="qa-pages"
            value={pages}
            placeholder="e.g. 7, 14, 31"
            onChange={(e) => {
              pick(e.target.value)
              set([])
              bad('')
            }}
          />
        </label>
        <small>
          Send these complete pages with the search text. Clear to use the search excerpts.
        </small>
      </details>
      {invalid && <small>Enter unique page numbers with selectable text.</small>}
      {tooLarge && <small>Choose fewer pages, up to 40,000 characters.</small>}
      <AIAction
        operation="evidence"
        label="Find evidence with AI"
        disabled={invalid || tooLarge || !candidates.length}
        payload={{
          difficulty: difficulty ?? 'standard',
          query: query.slice(0, 4000),
          evidence: candidates.map((e) => e.quote),
        }}
        onResult={({ value, receipt }) => {
          try {
            const matches = value.citations.map(
              ({ sourceIndex, quote }: { sourceIndex: number; quote: string }) => {
                const source = candidates[sourceIndex]
                if (
                  !Number.isInteger(sourceIndex) ||
                  !source ||
                  !quote.trim() ||
                  !source.quote.includes(quote)
                )
                  throw Error('Could not verify this quote. Search manually.')
                return {
                  sectionId: source.sectionId,
                  quote,
                  aiSource: { id: receipt.id, time: receipt.time, model: receipt.model },
                }
              },
            )
            set(matches)
            bad(value.missing || '')
          } catch (e) {
            bad((e as Error).message)
          }
        }}
      />
      <small>
        Optional · Inspect the search text and {candidates.length}{' '}
        {numbers.length ? 'selected pages' : 'excerpts'} before sending.
      </small>
      <ErrorBox error={error} />
      {results.map((e, i) => (
        <div key={i}>
          <b>{sectionName(trial, e.sectionId)}</b>
          <p>{e.quote}</p>
          <button
            className="link"
            disabled={mergeQuotes(selected, [e]).length === selected.length}
            onClick={() => add(mergeQuotes(selected, [e]))}
          >
            Use this verified quote
          </button>
        </div>
      ))}
    </div>
  )
}

export function Proposer({ s, trial, update }: Props) {
  const { ds } = useApp()
  const [error, bad] = useState('')
  const advice = s.focusAdvice
  const excerpts = s.draft.evidence
  if (!excerpts.length)
    return <p>Link a passage to get optional suggestions for an untested case.</p>
  const prompt = question(s)
  const existing = ds
    .filter((d) => d.trialId === trial.id)
    .flatMap((d) => d.questions)
    .sort((a, b) => Number(b.element === prompt.element) - Number(a.element === prompt.element))
    .map((q) => q.prompt.trim().slice(0, 1200))
    .filter(Boolean)
    .slice(0, 8)
  const payload = {
    difficulty: sessionDifficulty(s),
    topic: prompt.element.slice(0, 512),
    existing,
    history: [],
    evidence: excerpts.map((e) => e.quote),
    message: (
      'Find a distinct, reproducible application of a rule in these protocol excerpts. Suggest two or three cases for a single new question and explain how the recommended case differs from the existing prompts. Keep design parameters fixed. No open-ended redesign. ' +
      s.direction +
      ' · ' +
      s.intent
    ).slice(0, 4000),
  }
  const large = excerpts.length > 12 || excerpts.reduce((n, e) => n + e.quote.length, 0) > 30000
  return (
    <div className="wf-assist stack">
      <h3>Propose Agent</h3>
      <p>
        Compare the linked protocol text with {existing.length} existing prompts. Pick a suggested
        case or keep your own focus.
      </p>
      <div>
        <AIAction
          operation="consult"
          label="Suggest cases"
          payload={payload}
          disabled={large}
          onResult={(result) => {
            try {
              update({ focusAdvice: verifiedReply(result, excerpts) })
              bad('')
            } catch {
              bad('The suggested cases did not match the excerpts. Check the source and retry.')
            }
          }}
        />
      </div>
      {large && <small>Use up to 12 passages and 30,000 characters to request suggestions.</small>}
      <ErrorBox error={error} />
      {advice && (
        <>
          <p>{advice.text}</p>
          {advice.citations?.map((c, i) => (
            <blockquote key={i}>
              <b>{sectionName(trial, c.sectionId)}</b> · {c.quote}
            </blockquote>
          ))}
          <b>{advice.question}</b>
          {advice.choices?.map((x, i) => (
            <button
              className="wf-option"
              key={i}
              aria-pressed={s.intent === x}
              onClick={() => update({ intent: x, verified: false })}
            >
              {advice.recommended === i ? 'Suggested · ' : ''}
              {x}
            </button>
          ))}
          <label>
            Focus for Write Agent
            <textarea
              rows={3}
              value={s.intent}
              onChange={(e) => update({ intent: e.target.value, verified: false })}
            />
          </label>
        </>
      )}
    </div>
  )
}

export function Writer({ s, update }: Props) {
  const { ds, data } = useApp()
  const [error, bad] = useState('')
  const q = question(s)
  const difficulty = sessionDifficulty(s) ?? 'standard'
  const notes = data.reviews.filter((r) => r.guidedId === s.id && r.note).map((r) => r.note)
  const text = JSON.stringify({
    task:
      s.mode === 'propose'
        ? 'Write one new question testing a distinct protocol rule or branch.'
        : 'Revise this one question. Preserve all supported scenarios.',
    scope:
      'Use only the selected protocol passages. Distinguish hypothetical inputs from fixed rules. No external assumptions or open design choices. Test only what the prompt requests.',
    element: q.element,
    goal: s.intent,
    approach: s.direction,
    ...(q.prompt && {
      workingPrompt: q.prompt,
      criteria: q.criteria.map(({ text, importance, dimension, scoring }) => ({
        text,
        importance,
        dimension,
        scoring,
      })),
    }),
    ...(s.notesToWriter && { feedback: notes }),
    ...(s.anchor && { startingPrompt: s.anchor.prompt }),
    otherPrompts: ds
      .filter((d) => d.trialId === s.trialId && d.id !== s.decisionId)
      .flatMap((d) => d.questions.map((x) => x.prompt))
      .join('\n')
      .slice(0, 5500),
  })
  const evidence = s.draft.evidence
  const tooLarge =
    text.length > 16000 ||
    evidence.length > 80 ||
    evidence.reduce((n, e) => n + e.quote.length, 0) > 40000
  return (
    <div className="wf-assist stack">
      <h3>Write Agent</h3>
      <p>
        Draft one prompt, private answer and rubric from the verified passages. You can also write
        directly below.
      </p>
      {s.mode === 'propose' && !s.questionSetId && (
        <DifficultySelect
          value={difficulty}
          onChange={(level) => {
            bad('')
            update(changeDifficulty(level))
          }}
        />
      )}
      {!!notes.length && (
        <label className="wf-check">
          <input
            type="checkbox"
            checked={s.notesToWriter}
            onChange={(e) => update({ notesToWriter: e.target.checked, candidate: undefined })}
          />
          Include the saved feedback text in this request
        </label>
      )}
      <div>
        <AIAction
          key={difficulty}
          operation="compose"
          label="Preview draft request"
          disabled={tooLarge}
          payload={{ difficulty, mode: 'idea', text, evidence: evidence.map((e) => e.quote) }}
          onResult={({ value, receipt }) => {
            try {
              if (!value.drafts?.length)
                throw Error(value.missing || 'Find more evidence before drafting.')
              update({ candidate: fromComposition(value.drafts[0], evidence, receipt) })
              bad('')
            } catch (e) {
              bad((e as Error).message)
            }
          }}
        />
      </div>
      {tooLarge && <p>Shorten the draft or select fewer passages to preview the request.</p>}
      <ErrorBox error={error} />
      {s.candidate && (
        <div className="wf-card stack" data-testid="wf-candidate">
          <b>Suggested replacement · {s.candidate.questions[0].aiSource?.model}</b>
          <p>
            {s.candidate.rule} {s.candidate.scope} {s.candidate.exceptions}
          </p>
          <QuestionCard q={s.candidate.questions[0]} previous={q} />
          {s.candidate.evidence.map((e, i) => (
            <blockquote key={i}>{e.quote}</blockquote>
          ))}
          <div className="actions">
            <button
              className="btn brandbtn"
              onClick={() => update(applySuggestion(s, s.candidate!))}
            >
              Apply draft and rubric
            </button>
            <button className="btn" onClick={() => update({ candidate: undefined })}>
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function Critic({ s, trial, update, canUse = true }: Props & { canUse?: boolean }) {
  const { ds, user } = useApp()
  const review = s.mode === 'review' && s.step === 1
  const qa = s.qa || startQA()
  const [error, bad] = useState('')
  const q = question(s),
    doc = protocolTrial(trial)
  const input = {
    ...criticPayload(q, s.draft, doc, s.draft.evidence),
    difficulty: sessionDifficulty(s),
  }
  const why = !input.evidence.length
    ? 'Select a protocol passage to enable AI critique.'
    : blocked(input)
  const local = criticChecks(q, s.draft, doc, ds).filter((f) => f.category !== 'ambiguity')
  function finding(f: CriticFinding, i: number, ai = false) {
    const c = f.criterionIndex === null ? undefined : q.criteria[f.criterionIndex]
    const source = f.sourceIndex === null ? undefined : s.draft.evidence[f.sourceIndex]
    const text = f.issue + ' ' + f.suggestion
    const choice = qa.decisions[i]
    function decide(action: 'adopt' | 'dismiss' | 'defer', reason = '') {
      update({ qa: { ...qa, decisions: { ...qa.decisions, [i]: { action, reason, by: user } } } })
    }
    return (
      <div className="wf-finding" key={i}>
        <b>
          {f.severity} · {f.category}
          {c ? ' · criterion ' + (f.criterionIndex! + 1) : ''}
          {source ? ' · ' + sectionName(trial, source.sectionId) : ''}
        </b>
        <p>{f.issue}</p>
        <p>{f.suggestion}</p>
        {f.quote && <blockquote>{f.quote}</blockquote>}
        {review && ai && (
          <div className="stack" data-testid={'qa-finding-' + i}>
            <div className="actions">
              {(['adopt', 'dismiss', 'defer'] as const).map((action, index) => (
                <button
                  key={action}
                  className="btn"
                  aria-pressed={choice?.action === action}
                  onClick={() => decide(action, choice?.action === action ? choice.reason : '')}
                >
                  {['Adopt', 'Dismiss', 'Defer'][index]}
                </button>
              ))}
            </div>
            {choice && choice.action !== 'adopt' && (
              <label>
                Reason for {choice.action === 'dismiss' ? 'dismissal' : 'deferral'}
                <input
                  value={choice.reason}
                  onChange={(e) => decide(choice.action, e.target.value)}
                />
              </label>
            )}
          </div>
        )}
        {canUse && (
          <button
            className="link"
            disabled={s.note.includes(text)}
            onClick={() =>
              update({
                note: [s.note, text].filter(Boolean).join('\n'),
                target: c?.id || (source ? 'evidence' : 'prompt'),
              })
            }
          >
            Copy to my feedback
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="wf-assist stack">
      <h3>Critic · {local.length} local checks flagged</h3>
      <p>
        Check every requested output against an Add criterion, then look for criteria the prompt
        never asks for. Confirm all rules in the protocol.
      </p>
      {local.map((f, i) => finding(f, i))}
      <div>
        <AIAction
          key={input.difficulty}
          operation="critic"
          label="Preview AI critique"
          payload={input}
          disabled={!!why}
          reason={why}
          onResult={(result) => {
            try {
              update({
                critique: readCritique(result, input),
                ...(review ? { qa: { ...qa, decisions: {} } } : {}),
              })
              bad('')
            } catch (e) {
              bad((e as Error).message)
            }
          }}
        />
      </div>
      <small>
        {why ||
          'Optional second opinion from one model. Verify claims and calculations independently.'}
      </small>
      <ErrorBox error={error} />
      {s.critique && (
        <section>
          <b>
            {s.critique.receipt.model} · {s.critique.findings.length} findings
          </b>
          {s.critique.findings.map((f, i) => finding(f, i, true))}
          {!!s.critique.challenges.length && (
            <details>
              <summary>Suggested answers to check</summary>
              {s.critique.challenges.map((item, i) => (
                <div className="wf-finding" key={i}>
                  <b>
                    {item.kind} · expected {item.expected}
                  </b>
                  <p>{item.answer}</p>
                  <p>{item.reason}</p>
                </div>
              ))}
            </details>
          )}
        </section>
      )}
    </div>
  )
}
