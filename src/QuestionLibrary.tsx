import { useState } from 'react'
import { ArrowRight, GitFork, Plus, Search, X } from 'lucide-react'
import { Badge, Empty, Modal, PageTitle, nav, states, statuses, urlD, useApp } from './core'
import { ReadingView } from './ReadingView'
import type { Decision, Question, Status } from './types'
import './questionLibrary.css'

export function questionPath(d: Decision, q: Question) {
  return urlD(d.id, 'questions') + '/' + q.id
}

export function NewQuestionButton({ trialId }: { trialId?: string }) {
  const { trials, dialog } = useApp()
  const [selected, choose] = useState('')
  return (
    <>
      <button
        className="btn brandbtn"
        onClick={() => {
          if (!trials.length) return dialog('trial')
          choose(trialId || trials[0].id)
        }}
      >
        <Plus />
        New question
      </button>
      {selected && (
        <Modal title="New question" close={() => choose('')}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              nav('trial/' + selected)
            }}
          >
            <label>
              Trial
              <select value={selected} onChange={(event) => choose(event.target.value)}>
                {trials.map((trial) => (
                  <option key={trial.id} value={trial.id}>
                    {trial.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">
              Select a source passage, then describe a case or paste your question. Check the
              suggested decision before saving.
            </p>
            <div className="modalfoot">
              <button
                type="button"
                className="link"
                onClick={() => {
                  choose('')
                  dialog('trial')
                }}
              >
                <Plus /> Add trial
              </button>
              <button type="button" className="btn" onClick={() => choose('')}>
                Cancel
              </button>
              <button type="submit" className="btn brandbtn">
                Start question <ArrowRight />
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}

export function QuestionLibrary({ decision }: { decision?: Decision }) {
  const { ds, trials } = useApp()
  const [trialId, select] = useState(decision?.trialId || '')
  const [term, search] = useState('')
  const [status, filter] = useState<Status | ''>('')
  const query = term.trim().toLowerCase()
  const trialNames = new Map(trials.map((t) => [t.id, t.name]))
  const byId = new Map(ds.map((d) => [d.id, d]))
  const items = ds.flatMap((d) => {
    if (trialId && d.trialId !== trialId) return []
    const trial = trialNames.get(d.trialId)
    return d.questions.flatMap((q) => {
      // A secondary link adds context, never another copy of the question.
      const linked = q.linkedDecisions ?? []
      if (decision && d.id !== decision.id && !linked.some((link) => link.id === decision.id))
        return []
      if (
        query &&
        ![trial, q.label, q.prompt, q.element, d.title, d.category, ...linked.map((l) => l.title)]
          .join(' ')
          .toLowerCase()
          .includes(query)
      )
        return []
      return [{ d, q, trial, linked }]
    })
  })
  const shown = items.filter(({ d }) => !status || d.status === status)
  function reset() {
    if (decision) nav('questions')
    select('')
    search('')
    filter('')
  }
  return (
    <div className="question-catalog">
      <PageTitle
        title="Questions"
        description="Open a question to edit it or use Reading view to check its prompt, answer and rubric."
      >
        <NewQuestionButton trialId={trialId} />
      </PageTitle>
      {decision && (
        <div className="catalog-scope">
          <GitFork size={16} />
          <span>
            Questions linked to <b>{decision.title || 'Untitled decision'}</b>
          </span>
          <a className="link" href="#questions">
            <X /> Clear
          </a>
        </div>
      )}
      <div className="tabs list-tabs">
        {(['', ...statuses] as const).map((s) => (
          <button
            key={s}
            className={status === s ? 'on' : ''}
            aria-pressed={status === s}
            onClick={() => filter(s)}
          >
            {s ? states[s] : 'All'}
            <span>{items.filter(({ d }) => !s || d.status === s).length}</span>
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="with-icon">
          <Search />
          <input
            type="search"
            aria-label="Search questions"
            placeholder="Search questions or decisions…"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        {!decision && (
          <select
            className="compact"
            aria-label="Filter by trial"
            value={trialId}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">All trials</option>
            {trials.map((trial) => (
              <option key={trial.id} value={trial.id}>
                {trial.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <section className="panel" aria-label="Question results">
        {!shown.length &&
          (decision || status || trialId || query ? (
            <Empty title="No matching questions">
              <button className="link" onClick={reset}>
                Clear filters
              </button>
            </Empty>
          ) : (
            <Empty title="No questions yet">
              <p>
                Choose New question to start with{' '}
                {trials.length ? 'a trial in this project' : 'your first trial'}.
              </p>
            </Empty>
          ))}
        {shown.map(({ d, q, trial, linked }) => (
          <article className="catalog-item" key={d.id + '/' + q.id}>
            <div className="catalog-meta">
              <b>{trial}</b>
              <span>{q.kind === 'extraction_only' ? 'Extraction only' : 'Derivation with R'}</span>
              <span>
                {q.criteria.length} {q.criteria.length === 1 ? 'criterion' : 'criteria'}
              </span>
            </div>
            <Badge s={d.status} />
            <a className="catalog-question" href={'#' + questionPath(d, q)}>
              <h2>{q.label.trim() || 'Untitled question'}</h2>
              <p>{q.prompt.trim() || 'No prompt yet.'}</p>
            </a>
            <div className="catalog-links">
              <a href={'#' + urlD(d.id)}>
                <GitFork size={14} /> {d.title || 'Untitled decision'}
              </a>
              {linked.map((link) => {
                const other = byId.get(link.id)
                const label = (link.title || 'Untitled decision') + ' · v' + link.revision
                return other?.trialId === d.trialId ? (
                  <a key={link.id} href={'#' + urlD(link.id)}>
                    <GitFork size={14} /> {label}
                  </a>
                ) : (
                  <span key={link.id}>{label}</span>
                )
              })}
            </div>
            <ReadingView q={q} />
          </article>
        ))}
      </section>
    </div>
  )
}
