import { useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, Lightbulb, MessagesSquare, X } from 'lucide-react'
import { Badge, Empty, PageTitle, nav, urlD, useApp } from './core'
import { listPath } from './ListViews'
import { NewQuestionButton, questionPath } from './QuestionLibrary'
import { coverageMetrics, type CoverageRow } from './coverageMetrics'
import './coverage.css'

const filters = [
  { name: 'All decisions', test: () => true },
  { name: 'No question', test: (row: CoverageRow) => !row.items.length },
  { name: 'Rubric gaps', test: (row: CoverageRow) => row.rubricGaps.length > 0 },
  { name: 'Missing evidence', test: (row: CoverageRow) => row.needsEvidence },
  { name: 'Changed links', test: (row: CoverageRow) => row.staleLinks.length > 0 },
  { name: 'Awaiting scores', test: (row: CoverageRow) => row.untested.length > 0 },
]

function nextStep(row: CoverageRow, filter: string) {
  const { decision: d, items, untested, rubricGaps, staleLinks, needsEvidence } = row
  const score = ['Test rubric', '#exports/' + d.trialId]
  if (filter === 'Awaiting scores') return score
  if (filter === 'Rubric gaps') return ['Check rubric', '#' + questionPath(d, rubricGaps[0])]
  if (filter === 'Changed links') return ['Check link', '#' + questionPath(d, staleLinks[0])]
  if (needsEvidence) return ['Link evidence', '#' + urlD(d.id)]
  if (staleLinks.length) return ['Check link', '#' + questionPath(d, staleLinks[0])]
  if (!items.length && !d.questions.length) return ['Add question', '#trial/' + d.trialId]
  if (rubricGaps.length) return ['Check rubric', '#' + questionPath(d, rubricGaps[0])]
  if (untested.length) return score
  if (d.status === 'review') return ['Review', '#' + urlD(d.id, 'review')]
  return ['View questions', '#questions/' + d.id]
}

function DecisionRow({ row, trial, filter }: { row: CoverageRow; trial: string; filter: string }) {
  const { decision: d, items, secondary, untested, rubricGaps, staleLinks, needsEvidence } = row
  const [action, href] = nextStep(row, filter)
  const problems = [
    needsEvidence && 'Missing evidence',
    rubricGaps.length > 0 && 'Check rubric',
    staleLinks.length > 0 && 'Linked rule changed',
    untested.length > 0 && untested.length + ' unscored',
  ].filter(Boolean)
  return (
    <article className="cov-row">
      <div>
        <small>
          {trial} · {d.category || 'Other'}
        </small>
        <a className="cov-rule" href={'#' + urlD(d.id)}>
          {d.title || 'Untitled decision'}
        </a>
        {!!problems.length && <small className="cov-gap">{problems.join(' · ')}</small>}
      </div>
      <Badge s={d.status} />
      <a className="cov-questions" href={'#questions/' + d.id}>
        {items.length} {items.length === 1 ? 'question' : 'questions'}
        {secondary > 0 && <small>{secondary} via links</small>}
      </a>
      <a className="link" href={href}>
        {action} <ArrowRight />
      </a>
    </article>
  )
}

export function Coverage({ trialId: trial }: { trialId: string }) {
  const { data, project, trials } = useApp()
  const [category, group] = useState('')
  const [filter, choose] = useState(0)
  const result = useMemo(() => coverageMetrics(data, project.id, trial), [data, project.id, trial])
  const names = new Map(trials.map((t) => [t.id, t.name]))
  const scope = result.categories.find((c) => c.category === category)?.rows ?? result.rows
  const rows = scope.filter(filters[filter].test)
  const next = scope.find((r) => !r.items.length) ?? scope.find((r) => r.items.length === 1)
  const proposal = next?.decision
  const firstUnscored = scope.find((row) => row.untested.length)?.decision
  return (
    <div className="coverage">
      <PageTitle
        title="Coverage"
        description="See which decisions have questions and which approved questions still need a score."
      >
        <select
          className="compact"
          aria-label="Filter by trial"
          value={trial}
          onChange={(e) => {
            nav(listPath('coverage', e.target.value))
            group('')
            choose(0)
          }}
        >
          <option value="">All trials</option>
          {trials.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <a className="btn" href={'#' + listPath('map', trial)}>
          Coverage map
        </a>
        <NewQuestionButton trialId={trial} />
      </PageTitle>
      <section className="panel cov-metrics" aria-label="Current coverage">
        <div>
          <span>Questions</span>
          <b>{result.questions}</b>
          <small>{result.linked} linked to multiple decisions</small>
        </div>
        <div>
          <span>Decisions with questions</span>
          <b>
            {result.represented} <i>/ {result.rows.length}</i>
          </b>
          <small>{result.rows.length - result.represented} without a prompt</small>
        </div>
        <div>
          <span>Approved questions</span>
          <b>{result.approved}</b>
          <small>{result.questions - result.approved} pending approval</small>
        </div>
        <div>
          <span>Scored questions</span>
          <b>
            {result.scored} <i>/ {result.approved}</i>
          </b>
          <small>{result.untested} awaiting a score</small>
        </div>
      </section>
      {!result.rows.length ? (
        <section className="panel">
          <Empty title="No decisions in this selection">
            <p>
              Start with a passage from a trial and write a question about the rule it describes.
            </p>
            <NewQuestionButton trialId={trial} />
          </Empty>
        </section>
      ) : (
        <>
          <div className="cov-grid">
            <section className="panel cov-panel">
              <h2>Decisions by category</h2>
              <div className="cov-legend">
                <span>
                  <i />
                  Scored
                </span>
                <span>
                  <i />
                  Question only
                </span>
                <span>
                  <i />
                  No question
                </span>
              </div>
              {result.categories.map((c) => (
                <button
                  key={c.category}
                  className="cov-bar"
                  aria-pressed={c.category === category}
                  aria-label={
                    c.category +
                    ', ' +
                    c.represented +
                    ' of ' +
                    c.rows.length +
                    ' decisions with questions, ' +
                    c.withScores +
                    ' scored'
                  }
                  onClick={() => {
                    group(c.category === category ? '' : c.category)
                    choose(0)
                  }}
                >
                  <span>{c.category}</span>
                  <span className="cov-track">
                    <i style={{ width: (100 * c.withScores) / c.rows.length + '%' }} />
                    <i
                      style={{
                        width: (100 * (c.represented - c.withScores)) / c.rows.length + '%',
                      }}
                    />
                  </span>
                  <span>
                    {c.represented} / {c.rows.length}
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))}
              <p className="cov-note">
                Each row shows decisions with a question out of all decisions in that category.
                Select a row to filter the list.
              </p>
              {result.unlisted.length > 0 && (
                <details className="cov-method">
                  <summary>
                    Categories with no recorded decisions ({result.unlisted.length})
                  </summary>
                  <p>{result.unlisted.join(' · ')}</p>
                  <p>Check the protocol to decide which of these categories apply.</p>
                </details>
              )}
            </section>
            <section className="panel cov-panel cov-next">
              <h2>
                <Lightbulb size={18} /> What to try next
              </h2>
              {next && proposal ? (
                <>
                  <small>
                    {names.get(proposal.trialId)} · {proposal.category || 'Other'}
                  </small>
                  <a className="cov-rule" href={'#' + urlD(proposal.id)}>
                    {proposal.title || 'Untitled decision'}
                  </a>
                  <p>
                    {!next.items.length
                      ? 'No current question covers this decision. Choose a supporting passage and ask the agent to apply the rule to a case.'
                      : proposal.exceptions.trim()
                        ? 'One question covers this rule. Consider a second case in which the stated exception changes the answer.'
                        : 'One question covers this rule. Try changing a single case detail and check whether the rule still applies.'}
                  </p>
                  <a className="link" href={'#trial/' + proposal.trialId}>
                    Draft from source <ArrowRight />
                  </a>
                </>
              ) : firstUnscored ? (
                <>
                  <small>{names.get(firstUnscored.trialId)} · Approved</small>
                  <a className="cov-rule" href={'#questions/' + firstUnscored.id}>
                    {firstUnscored.title}
                  </a>
                  <p>
                    Build a task with this decision. Score one answer independently, then compare
                    your verdicts with the agent’s.
                  </p>
                  <a className="link" href={'#exports/' + firstUnscored.trialId}>
                    Build and score <ArrowRight />
                  </a>
                </>
              ) : (
                <>
                  <p>
                    Compare human and agent ratings. Use disagreements to decide which questions or
                    criteria to revise.
                  </p>
                </>
              )}
              <a className="link cov-feed" href="#feedback">
                <MessagesSquare /> Open feedback <ArrowRight />
              </a>
            </section>
          </div>
          <section className="panel cov-inspect">
            <div className="between">
              <h2>Inspect decisions · {rows.length}</h2>
              {category && (
                <button className="link" onClick={() => group('')}>
                  {category} <X />
                </button>
              )}
            </div>
            <div className="cov-filters">
              {filters.map(({ name, test }, i) => (
                <button key={name} aria-pressed={filter === i} onClick={() => choose(i)}>
                  {name} <span>{scope.filter(test).length}</span>
                </button>
              ))}
            </div>
            {!rows.length && <p className="cov-note">No decisions match this filter.</p>}
            {rows.map((row) => (
              <DecisionRow
                key={row.decision.id}
                row={row}
                trial={names.get(row.decision.trialId) ?? 'Unknown trial'}
                filter={filters[filter].name}
              />
            ))}
          </section>
          <details className="cov-method">
            <summary>How coverage is counted</summary>
            <p>
              Each question with a prompt counts once under its primary decision. A secondary link
              also covers its target when the saved rule and revision are current. Counts describe
              the decisions recorded here. Completeness and statistical independence require
              separate review.
            </p>
            <p>
              A scored question requires a saved human or AI scorecard, a nonempty answer and the
              current approved revision and rubric. Repeated ratings count once. Simulations are
              excluded. Review and scoring filters apply to the primary decision.
            </p>
            <p>
              Rubric checks flag absent, blank, repeated or unsupported criteria, and missing
              dimensions on derivation questions. They do not assess scientific validity.
            </p>
            {result.blank > 0 && <p>Excluded empty prompts · {result.blank}</p>}
          </details>
        </>
      )}
    </div>
  )
}
