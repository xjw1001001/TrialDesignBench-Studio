import { useState } from 'react'
import { ArrowRight, CheckCircle2, ClipboardList, FilePenLine, History, X } from 'lucide-react'
import { AIAction, type AIResult } from './ai'
import { fromComposition, sectionName, type Difficulty } from './authoring'
import { DifficultySelect } from './DifficultySelect'
import { DraftReview, type Stage } from './quickDraft'
import { stamp, ErrorBox, Modal, urlD } from './core'
import type { Decision, Trial } from './types'
import type { SaveSession } from './AgentWorkspace'
import {
  activePlan,
  agentPath,
  buildBrief,
  choices,
  findings,
  instructions,
  putCandidate,
  tasks,
  topicFor,
  type AgentSession,
  type Candidate,
  type Plan,
} from './agentSession'
import { compositionInput, localProposal } from './agentProposals'
import { findRepeatedPrompt } from './placement'

type Task = ReturnType<typeof tasks>[number]
function local(t: Trial, ds: Decision[], { plan, direction }: Task): Candidate {
  const draft = localProposal(buildBrief(t, ds, plan, direction))
  return {
    planId: plan.id,
    direction,
    stage: {
      draft,
      origin: 'Local template',
      warnings: [
        'Check the question, decision rule and criteria against the selected source before submitting.',
        ...(instructions(plan).length
          ? ['Apply your written directions while editing this template.']
          : []),
      ],
    },
  }
}

function PlanInfo({ plan, t }: { plan: Plan; t: Trial }) {
  return (
    <details className="ag-reference">
      <summary>
        {findings[plan.status]} · {plan.evidence.length} excerpts · {stamp(plan.time)}
      </summary>
      <p>Recorded by {plan.author}</p>
      {instructions(plan).map((s, i) => (
        <p key={i}>
          <b>Direction · </b>
          {s}
        </p>
      ))}
      {plan.evidence.map((e, i) => (
        <blockquote key={i}>
          <b>{sectionName(t, e.sectionId)}</b> {e.quote}
        </blockquote>
      ))}
    </details>
  )
}
function Slot({
  t,
  ds,
  task,
  save,
  difficulty,
}: {
  t: Trial
  ds: Decision[]
  task: Task
  save: SaveSession
  difficulty: Difficulty
}) {
  const { plan, direction, candidate, feedback } = task
  const [reuse, include] = useState(false)
  const [editing, edit] = useState(false)
  const [decline, ask] = useState(false)
  const [reason, note] = useState('')
  const [error, fail] = useState('')
  const put = (c: Candidate) => save((s) => putCandidate(s, c))
  const q = candidate?.stage.draft.questions[0]
  function result({ value, receipt }: AIResult) {
    try {
      if (receipt.status !== 'completed' || receipt.operation !== 'compose')
        throw Error('The model did not complete this draft.')
      if (!value.drafts?.[0])
        throw Error(value.missing || 'Choose more supporting evidence and try again.')
      const draft = fromComposition(value.drafts[0], plan.evidence, receipt)
      if (findRepeatedPrompt(ds, t.id, draft.questions[0].prompt))
        throw Error(
          'The suggested question already exists. Revise your direction to test another aspect.',
        )
      const stage: Stage = { draft, origin: 'AI draft · ' + receipt.model, warnings: [], difficulty }
      put({ planId: plan.id, direction, stage })
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  let input, problem
  try {
    const brief = buildBrief(t, ds, plan, direction)
    if (!candidate && reuse && feedback)
      brief.instructions.push('Revision requested by the author: ' + feedback)
    input = compositionInput(brief)
  } catch (e) {
    problem = (e as Error).message
  }
  return (
    <div className="ag-slot">
      <div className="ag-row">
        <h3>{choices[direction]}</h3>
        {candidate?.decisionId ? (
          <a className="link" href={'#' + urlD(candidate.decisionId, 'questions') + '/' + q?.id}>
            <CheckCircle2 /> Open saved question
          </a>
        ) : candidate ? (
          <small>{candidate.stage.origin} · Unsubmitted</small>
        ) : null}
      </div>
      {q && <p>{q.prompt || 'Write a prompt in the editor.'}</p>}
      <ErrorBox error={error || problem || ''} />
      {!candidate && feedback && feedback !== 'Rejected by author' && (
        <label className="ag-option">
          <input type="checkbox" checked={reuse} onChange={(e) => include(e.target.checked)} />
          <span>
            <b>Use my feedback in the next AI draft</b>
            <small>{feedback}</small>
          </span>
        </label>
      )}
      {!candidate && (
        <div className="actions">
          {input && (
            <AIAction
              key={difficulty}
              operation="compose"
              label="Draft with AI"
              payload={{ ...input, difficulty }}
              onResult={result}
            />
          )}
          <button
            className="btn small"
            onClick={() => {
              try {
                put(local(t, ds, task))
                fail('')
              } catch (e) {
                fail((e as Error).message)
              }
            }}
          >
            Use local template
          </button>
        </div>
      )}
      {candidate && !candidate.decisionId && (
        <div className="actions">
          <button
            className="btn small brandbtn"
            disabled={!!problem && !candidate.stage.origin.startsWith('Local')}
            onClick={() => edit(true)}
          >
            <FilePenLine /> Review draft
          </button>
          <button className="link" onClick={() => ask(true)}>
            Reject &amp; retry
          </button>
        </div>
      )}
      {editing && candidate && (
        <DraftReview
          trial={t}
          stage={candidate.stage}
          close={() => edit(false)}
          change={(stage) => put({ ...candidate, stage })}
          done={(decision) => {
            put({ ...candidate, decisionId: decision.id })
            edit(false)
          }}
        />
      )}
      {decline && candidate && (
        <Modal title="Reject this proposal?" close={() => ask(false)}>
          <div className="stack">
            <p>
              Keep the proposal in local history and reopen this direction. No question is
              submitted.
            </p>
            <label>
              What should change? (optional)
              <textarea
                rows={3}
                maxLength={1200}
                value={reason}
                onChange={(e) => note(e.target.value)}
              />
            </label>
            <div className="modalfoot">
              <button className="btn" onClick={() => ask(false)}>
                Cancel
              </button>
              <button
                className="btn brandbtn"
                onClick={() => {
                  put({ ...candidate, rejected: reason.trim() || 'Rejected by author' })
                  include(false)
                  ask(false)
                  note('')
                }}
              >
                Reject proposal
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function AgentPlan({
  t,
  work,
  ds,
  save,
}: {
  t: Trial
  work: AgentSession
  ds: Decision[]
  save: SaveSession
}) {
  const [error, fail] = useState('')
  const queue = tasks(work)
  const difficulty = work.difficulty ?? 'standard'
  const pending = queue.filter((x) => !x.candidate)
  const more = work.scope.filter((topic) => !activePlan(work, topic))
  const archive = work.candidates.filter((c) => !queue.some((x) => x.candidate === c))
  function prepare() {
    try {
      const next = pending.map((task) => local(t, ds, task))
      save((s) => next.reduce(putCandidate, s))
      fail('')
    } catch (e) {
      fail((e as Error).message)
    }
  }
  return (
    <div className="ag-plan">
      <section className="panel ag-panel">
        <div className="ag-eyebrow">
          <ClipboardList size={16} /> Proposed work
        </div>
        <h2>
          Question plan · {queue.length} {queue.length === 1 ? 'item' : 'items'}
        </h2>
        <p>
          AI drafts use your selected directions, excerpts and existing prompts after a request
          preview. Local templates follow the chosen question type. Apply free-text instructions
          manually when using a template.
        </p>
        {pending.length > 0 && (
          <DifficultySelect
            value={difficulty}
            onChange={(level) => save((s) => ({ ...s, difficulty: level }))}
          />
        )}
        <div className="actions">
          {pending.length > 0 && (
            <button className="btn brandbtn" onClick={prepare}>
              Prepare local drafts ({pending.length}) <ArrowRight />
            </button>
          )}
          {more.length > 0 && (
            <a className="btn soft" href={'#' + agentPath(t.id, more[0])}>
              Continue investigation ({more.length})
            </a>
          )}
          <a className="link" href={'#' + agentPath(t.id)}>
            Edit scope
          </a>
        </div>
        <ErrorBox error={error} />
      </section>
      {work.scope.map((id) => {
        const plan = activePlan(work, id)
        if (!plan) return null
        return (
          <section key={plan.id} className="panel ag-panel">
            <div className="ag-row">
              <h2>{topicFor(id).label}</h2>
              <a className="link" href={'#' + agentPath(t.id, id)}>
                Revise choices <ArrowRight />
              </a>
            </div>
            <PlanInfo plan={plan} t={t} />
            {plan.recordOnly && (
              <p className="ag-notice">Finding recorded. No question requested.</p>
            )}
            {queue
              .filter((x) => x.plan.id === plan.id)
              .map((task) => (
                <Slot
                  key={task.direction}
                  t={t}
                  task={task}
                  ds={ds}
                  save={save}
                  difficulty={difficulty}
                />
              ))}
          </section>
        )
      })}
      {!!work.plans.length && (
        <details className="panel ag-panel ag-history">
          <summary>
            <History size={16} /> Plan history · {work.plans.length}
          </summary>
          {work.plans.map((p) => (
            <section key={p.id}>
              <b>{topicFor(p.topic).label}</b>
              <small>
                {p.recordOnly ? 'Finding only' : p.directions.map((k) => choices[k]).join(' · ')}
              </small>
              <PlanInfo t={t} plan={p} />
              {archive
                .filter((c) => c.planId === p.id)
                .map((c) => (
                  <details className="ag-archive" key={c.stage.draft.questions[0].id}>
                    <summary>
                      {choices[c.direction]} ·{' '}
                      {c.rejected ? 'Rejected' : c.decisionId ? 'Saved' : 'Earlier proposal'}
                    </summary>
                    {c.rejected && (
                      <p>
                        <X size={14} /> {c.rejected}
                      </p>
                    )}
                    <p>{c.stage.draft.questions[0].prompt}</p>
                    {c.stage.draft.questions[0].criteria.map((k) => (
                      <p key={k.id}>· {k.text}</p>
                    ))}
                    {c.decisionId && (
                      <a
                        className="link"
                        href={
                          '#' +
                          urlD(c.decisionId, 'questions') +
                          '/' +
                          c.stage.draft.questions[0].id
                        }
                      >
                        Open saved question
                      </a>
                    )}
                  </details>
                ))}
            </section>
          ))}
        </details>
      )}
    </div>
  )
}
