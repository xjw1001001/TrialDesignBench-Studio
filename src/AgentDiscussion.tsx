import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, MessagesSquare, Pencil, Plus, Quote, Trash2 } from 'lucide-react'
import { AIAction, supportsConsult, type AIResult } from './ai'
import { ErrorBox } from './core'
import { FoldSection } from './FoldSection'
import { sectionName, type Difficulty } from './authoring'
import { DifficultySelect } from './DifficultySelect'
import type { Evidence, Trial } from './types'
import './agentDiscussion.css'

export type AgentTurn = {
  role: 'user' | 'agent'
  kind?: 'query'
  text: string
  question?: string
  choices?: string[]
  recommended?: number
  citations?: Evidence[]
  model?: string
}

type Props = {
  difficulty: Difficulty
  onDifficulty: (value: Difficulty) => void
  trial: Trial
  topic: string
  evidence: Evidence[]
  existing: string[]
  turns: AgentTurn[]
  onChange: (turns: AgentTurn[]) => void
  onSource: (e: Evidence) => void
}

function TurnText({ text, label }: { text: string; label: string }) {
  if (text.length < 300 && text.split('\n').length < 6) return <p>{text}</p>
  return (
    <FoldSection heading={label} preview={text} initialOpen={false}>
      <p>{text}</p>
    </FoldSection>
  )
}

// Map the model's zero-based offsets back to the same excerpts as the preview.
export function verifiedReply({ value, receipt }: AIResult, sources: Evidence[]): AgentTurn {
  const { reply, question, choices, recommended, citations } = value
  if (
    receipt.operation !== 'consult' ||
    receipt.status !== 'completed' ||
    typeof reply !== 'string' ||
    !reply.trim() ||
    typeof question !== 'string' ||
    !question.trim() ||
    !Array.isArray(choices) ||
    choices.length < 2 ||
    choices.length > 4 ||
    !choices.every((c) => typeof c === 'string' && c.trim()) ||
    !Number.isInteger(recommended) ||
    !choices[recommended] ||
    !Array.isArray(citations) ||
    citations.length > 3 ||
    (sources.length && !citations.length)
  )
    throw Error()
  return {
    role: 'agent',
    text: reply,
    question,
    choices,
    recommended,
    model: receipt.model,
    citations: citations.map(({ sourceIndex, quote }) => {
      const source = sources[sourceIndex]
      if (
        !Number.isInteger(sourceIndex) ||
        !source ||
        typeof quote !== 'string' ||
        !quote.trim() ||
        !source.quote.includes(quote)
      )
        throw Error()
      return { sectionId: source.sectionId, quote }
    }),
  }
}

export function AgentDiscussion({
  difficulty,
  onDifficulty,
  trial,
  topic,
  evidence,
  existing,
  turns,
  onChange,
  onSource,
}: Props) {
  const [enabled, enable] = useState(false)
  const [text, write] = useState('')
  const [error, fail] = useState('')
  const [editing, edit] = useState<number>()
  const [revision, revise] = useState('')
  const [picked, pick] = useState<number>()
  const input = useRef<HTMLTextAreaElement>(null)
  const group = useId()
  useEffect(() => {
    let active = true
    supportsConsult().then((ok) => {
      if (active) enable(ok)
    })
    return () => {
      active = false
    }
  }, [])
  const directions = turns.filter((turn) => turn.role === 'user' && turn.kind !== 'query')
  const latest = turns.at(-1)
  const history = turns
    .slice(0, latest?.role === 'agent' ? -2 : turns.length)
    .filter((turn) => turn.role === 'agent' || turn.kind === 'query')
  const invalidSource =
    evidence.length > 12 ||
    evidence.reduce((total, e) => total + e.quote.length, 0) > 30000 ||
    evidence.some(
      (e) =>
        !e.quote.trim() ||
        !trial.sections.some((s) => s.id === e.sectionId && s.text.includes(e.quote)),
    )
  const selected = latest?.role === 'agent' ? latest.choices?.[picked ?? -1] : undefined
  const message = [selected, text.trim()].filter(Boolean).join('\n')
  const suggest = !message && picked === undefined
  const query = suggest
    ? 'Ask me one question about what to test next. Offer distinct, evidence-based options that avoid repeating existing questions. Recommend one and briefly explain why.'
    : message
  const over = message.length > 4000
  const blocked = editing !== undefined || over || !message
  const payload = {
    difficulty,
    topic: topic.trim().slice(0, 512),
    message: query,
    evidence: evidence.map((e) => e.quote),
    existing: existing
      .map((s) => s.trim().slice(0, 1200))
      .filter(Boolean)
      .slice(0, 8),
    history: turns
      .slice(-10)
      .map((t) =>
        [
          t.role === 'agent' ? 'Agent' : t.kind === 'query' ? 'Question' : 'Author direction',
          t.text,
          t.question,
          ...(t.choices ?? []),
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
      ),
  }
  function update(next: AgentTurn[]) {
    fail('')
    edit(undefined)
    pick(undefined)
    onChange(next)
  }
  function add(direction: string) {
    if (!direction.trim()) return
    update([...turns, { role: 'user', text: direction.trim() }])
    write('')
  }
  function reply(result: AIResult) {
    try {
      const answer = verifiedReply(result, evidence)
      update([...turns, { role: 'user', kind: 'query', text: query }, answer])
      write('')
    } catch {
      fail('Could not verify this reply against the previewed sources. Your plan is unchanged.')
    }
  }
  function citations(turn: AgentTurn) {
    return turn.citations?.map((e, i) => {
      const page = trial.sections.find((s) => s.id === e.sectionId)?.page
      return (
        <button type="button" className="ad-quote" key={i} onClick={() => onSource(e)}>
          <b>
            <Quote size={13} />
            {page ? 'Page ' + page : sectionName(trial, e.sectionId)}
          </b>
          <span>{e.quote}</span>
        </button>
      )
    })
  }
  return (
    <details className="agent-discussion panel" open>
      <summary>
        <MessagesSquare size={17} />
        Your directions{directions.length > 0 && <span>{directions.length}</span>}
        <ChevronDown size={16} />
      </summary>
      <div className="ad-body">
        {enabled && <DifficultySelect value={difficulty} onChange={onDifficulty} />}
        {directions.map((t) => {
          const i = turns.indexOf(t)
          return (
            <div className="ad-note" key={i}>
              {editing === i ? (
                <>
                  <textarea
                    aria-label="Edit direction"
                    autoFocus
                    rows={3}
                    maxLength={4000}
                    value={revision}
                    onChange={(e) => revise(e.target.value)}
                  />
                  <div className="actions">
                    <button
                      type="button"
                      className="link"
                      disabled={!revision.trim()}
                      onClick={() =>
                        update(
                          turns.map((turn, n) =>
                            n === i ? { ...turn, text: revision.trim() } : turn,
                          ),
                        )
                      }
                    >
                      Save change
                    </button>
                    <button type="button" className="link" onClick={() => edit(undefined)}>
                      Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <TurnText text={t.text} label="Direction" />
                  <div>
                    <button
                      type="button"
                      className="icon"
                      title="Edit direction"
                      aria-label="Edit direction"
                      disabled={editing !== undefined}
                      onClick={() => {
                        edit(i)
                        revise(t.text)
                      }}
                    >
                      <Pencil />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title="Remove direction"
                      aria-label="Remove direction"
                      disabled={editing !== undefined}
                      onClick={() => update(turns.filter((_, n) => n !== i))}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </>
              )}
            </div>
          )
        })}
        {history.length > 0 && (
          <details className="ad-history">
            <summary>Earlier discussion</summary>
            {history.map((turn, i) => (
              <div key={i}>
                <b>{turn.role === 'user' ? 'You' : turn.model || 'Agent'}</b>
                <TurnText text={turn.text} label="Message" />
                {citations(turn)}
                {turn.question && <p>{turn.question}</p>}
              </div>
            ))}
          </details>
        )}
        {latest?.role === 'agent' && (
          <div className="ad-response">
            {turns.at(-2)?.kind === 'query' && (
              <div className="ad-request">
                <TurnText text={turns.at(-2)!.text} label="Your question" />
              </div>
            )}
            <small>{latest.model || 'Agent'}</small>
            <TurnText text={latest.text} label="Agent reply" />
            {citations(latest)}
            <fieldset disabled={editing !== undefined}>
              <legend>{latest.question}</legend>
              {latest.choices?.map((c, i) => (
                <label key={i}>
                  <input
                    type="radio"
                    name={group}
                    checked={picked === i}
                    onChange={() => pick(i)}
                  />
                  <span>
                    {c}
                    {latest.recommended === i && <small>Recommended</small>}
                  </span>
                </label>
              ))}
              <label>
                <input
                  type="radio"
                  name={group}
                  checked={picked === -1}
                  onChange={() => {
                    pick(-1)
                    input.current?.focus()
                  }}
                />
                <span>Write my own answer</span>
              </label>
            </fieldset>
          </div>
        )}
        <ErrorBox
          error={
            over
              ? 'Shorten your direction including the selected choice to 4,000 characters.'
              : error
          }
        />
        <label>
          {enabled ? 'Guide the agent (optional)' : 'Guide the next draft'}
          <textarea
            ref={input}
            aria-label="Your direction"
            rows={3}
            maxLength={4000}
            placeholder={
              enabled
                ? 'Ask a question or add a preference…'
                : 'Focus on reasoning. Use one hypothetical case.'
            }
            value={text}
            disabled={editing !== undefined}
            onChange={(e) => {
              write(e.target.value)
              fail('')
            }}
          />
        </label>
        <div className="actions">
          {(!enabled || !suggest) && (
            <button
              type="button"
              className="btn brandbtn small"
              disabled={blocked}
              onClick={() => add(message)}
            >
              <Plus /> Add direction
            </button>
          )}
          {enabled && (
            <AIAction
              key={difficulty}
              operation="consult"
              label={suggest ? 'Suggest options' : 'Ask agent'}
              className={suggest ? 'btn soft small' : 'btn small'}
              disabled={
                editing !== undefined ||
                over ||
                (!suggest && !text.trim()) ||
                !payload.topic ||
                invalidSource
              }
              payload={payload}
              onResult={reply}
            />
          )}
        </div>
        {enabled && invalidSource && (
          <p className="warning">
            Check the selected source text before asking the agent. Select up to 12 exact passages
            totaling 30,000 characters.
          </p>
        )}
        <small>
          {enabled
            ? suggest
              ? 'Preview a request for 2–4 options. Choose one to guide your draft.'
              : 'Only added directions guide your draft. Asking the agent opens a request preview.'
            : 'Directions are saved locally and included in your next drafting request.'}
        </small>
      </div>
    </details>
  )
}
