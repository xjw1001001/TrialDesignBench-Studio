import { useState } from 'react'
import { ArrowRight, GitFork, Plus, ScanSearch, Search, X } from 'lucide-react'
import { Empty, Modal, PageTitle, nav, states, statuses, useApp } from './core'
import { WorkflowLinks } from './guided/Hub'
import type { Decision, Status } from './types'
import {
  ListContent,
  TrialSelect,
  listPath,
  useListGroups,
  questionCount,
  useListView,
} from './ListViews'
export { questionPath } from './ListViews'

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

export function QuestionLibrary({
  decision,
  statusFilter,
  trialId,
}: {
  decision?: Decision
  statusFilter: string | null
  trialId: string
}) {
  const { trials } = useApp()
  const { view, selector } = useListView()
  const [term, search] = useState('')
  const status = statuses.find((s) => s === statusFilter) ?? ''
  const query = term.trim().toLowerCase()
  const groups = useListGroups(decision?.trialId || trialId)
    .map((group) => {
      const { d, trial } = group
      const questions = group.questions.filter((q) => {
        const linked = q.linkedDecisions ?? []
        if (decision && d.id !== decision.id && !linked.some((link) => link.id === decision.id))
          return false
        return (
          !query ||
          [trial, q.label, q.prompt, q.element, d.title, d.category, ...linked.map((l) => l.title)]
            .join(' ')
            .toLowerCase()
            .includes(query)
        )
      })
      return { ...group, questions }
    })
    .filter((g) => g.questions.length)
  const shown = groups.filter(({ d }) => !status || d.status === status)
  function path(s: Status | '') {
    return listPath(decision ? 'questions/' + decision.id : 'questions', trialId, s)
  }
  function reset() {
    nav('questions')
    search('')
  }
  return (
    <div className="question-catalog">
      <PageTitle
        title="Questions"
        description="Open a question to edit it or use Reading view to check its prompt, answer and rubric."
      >
        <a className="btn" href={'#' + listPath('critic', decision?.trialId || trialId)}>
          <ScanSearch /> Critic Agent
        </a>
        <a className="btn" href={'#' + listPath('decisions', trialId)}>
          <GitFork /> Decision library
        </a>
        <NewQuestionButton trialId={decision?.trialId || trialId} />
      </PageTitle>
      <WorkflowLinks trialId={decision?.trialId || trialId} />
      {decision && (
        <div className="catalog-scope">
          <GitFork size={16} />
          <span>
            Questions linked to <b>{decision.title || 'Untitled decision'}</b>
          </span>
          <a className="link" href={'#' + listPath('questions', trialId)}>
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
            onClick={() => nav(path(s))}
          >
            {s ? states[s] : 'All'}
            <span>{questionCount(groups.filter(({ d }) => !s || d.status === s))}</span>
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
          <TrialSelect value={trialId} on={(id) => nav(listPath('questions', id, status))} />
        )}
        {selector}
      </div>
      <section className={shown.length ? '' : 'panel'} aria-label="Question results">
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
        {!!shown.length && (
          <ListContent
            key={[trialId, status, query].join('/')}
            groups={shown}
            mode="questions"
            view={view}
            searching={!!query}
          />
        )}
      </section>
    </div>
  )
}
