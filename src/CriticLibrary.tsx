import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Search } from 'lucide-react'
import { Empty, PageTitle, nav, useApp } from './core'
import { listPath, questionPath, TrialSelect } from './ListViews'
import { CriticButton } from './CriticAgent'
import { criticChecks } from './criticChecks'
import './criticLibrary.css'

const groups = ['All', 'Question & rubric', 'Evidence only', 'No flags'] as const

export function CriticLibrary({
  trialId,
  initialQuery,
}: {
  trialId: string
  initialQuery: string
}) {
  const { ds, trials, project } = useApp()
  const [term, setTerm] = useState(initialQuery)
  const [group, setGroup] = useState<(typeof groups)[number]>('All')
  useEffect(() => setTerm(initialQuery), [initialQuery])

  // Use the editable project copies, never the archived intake submissions.
  const rows = useMemo(() => {
    const byId = new Map(trials.map((t) => [t.id, t]))
    const reports = project.criticReports ?? []
    return ds
      .flatMap((d) => {
        const t = byId.get(d.trialId)
        if (!t) return []
        return d.questions.map((q, i) => {
          const findings = criticChecks(q, d, t, ds)
          const issues = findings.filter((f) => f.category !== 'grounding')
          const evidence = findings.length - issues.length
          const bucket = issues.length ? 1 : evidence ? 2 : 3
          const number = d.intake?.promptId === q.label ? q.label : 'Q' + (i + 1)
          const saved = reports.filter(
            (r) => r.decisionId === d.id && r.questionId === q.id && r.trialId === t.id,
          ).length
          const searchable = [
            t.name,
            t.title,
            t.doi,
            number,
            q.label,
            q.prompt,
            q.element,
            d.title,
            ...findings.map((f) => f.category + ' ' + f.issue),
          ]
            .join(' ')
            .toLowerCase()
          return { d, q, t, number, issues, findings, evidence, bucket, searchable, saved }
        })
      })
      .sort(
        (a, b) =>
          a.bucket - b.bucket ||
          b.issues.length - a.issues.length ||
          a.t.name.localeCompare(b.t.name) ||
          a.number.localeCompare(b.number, undefined, { numeric: true }),
      )
  }, [ds, trials, project.criticReports])
  const terms = term.trim().toLowerCase().split(/\s+/)
  const matched = rows.filter(
    ({ t, searchable }) =>
      (!trialId || trialId === t.id) && terms.every((word) => searchable.includes(word)),
  )
  const shown = matched.filter((row) => group === 'All' || groups[row.bucket] === group)

  // Preserve a public deep link and its query when narrowing the trial.
  // Text typed into the search box stays in this view.
  function selectTrial(id: string) {
    const [path, query] = location.hash.slice(1).split('?', 2)
    const params = new URLSearchParams(query)
    if (id) params.set('trial', id)
    else params.delete('trial')
    nav(params.size ? path + '?' + params : path)
  }

  function clear() {
    setGroup('All')
    setTerm('')
    nav(location.hash.slice(1).split('?')[0])
  }

  return (
    <div className="question-catalog critic-library">
      <PageTitle
        title="Critic Agent"
        description="Local checks flag possible gaps. Open a critique to test an answer or request a model review. Nothing is sent automatically."
      >
        <a className="btn" href={'#' + listPath('questions', trialId)}>
          <ArrowLeft /> Questions
        </a>
        <a className="btn soft" href="https://xjw1001001.github.io/TrialDesignBench-Studio/tutorial/#critic/1" target="_blank" rel="noreferrer">
          Try three examples <ArrowUpRight />
        </a>
      </PageTitle>
      <div className="tabs list-tabs">
        {groups.map((name, index) => (
          <button
            key={name}
            className={group === name ? 'on' : ''}
            aria-pressed={group === name}
            onClick={() => setGroup(name)}
          >
            {name}
            <span>
              {index ? matched.filter((row) => row.bucket === index).length : matched.length}
            </span>
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="with-icon">
          <Search />
          <input
            type="search"
            aria-label="Search critique results"
            placeholder="Search by trial, question ID or finding…"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        </div>
        <TrialSelect value={trialId} on={selectTrial} />
        {(group !== 'All' || trialId || term) && (
          <button className="link" onClick={clear}>
            Clear filters
          </button>
        )}
      </div>
      <section className="panel" aria-label="Critique results">
        {!shown.length && (
          <Empty title={rows.length ? 'No matching questions' : 'No questions yet'}>
            {!rows.length && (
              <a className="link" href="#questions">
                Go to Questions
              </a>
            )}
          </Empty>
        )}
        {shown.map(({ t, d, q, number, issues, findings, evidence, saved }) => (
          <article
            key={d.id + '/' + q.id}
            className="critic-row"
            aria-label={t.name + ' ' + number}
          >
            <div className="critic-row-summary">
              <div className="catalog-meta">
                <b>{t.name}</b>
                <span>
                  {number} · v{d.revision}
                </span>
                <span>{q.element || d.category || 'Unclassified'}</span>
                {!!saved && (
                  <span>
                    {saved} saved {saved === 1 ? 'critique' : 'critiques'}
                  </span>
                )}
              </div>
              <h2>
                {(q.label !== number && q.label.trim()) || q.prompt.trim() || 'Untitled question'}
              </h2>
              {issues.slice(0, 2).map((f, i) => (
                <p key={i} className="critic-flag">
                  <b>{f.category}</b> {f.issue}
                </p>
              ))}
              {issues.length > 2 && <p>+ {issues.length - 2} more in critique</p>}
              {!!evidence && (
                <p>{issues.length ? 'Also check source evidence.' : findings[0].issue}</p>
              )}
              {!findings.length && <p>No local flags. Human review still applies.</p>}
            </div>
            <div className="critic-row-actions">
              <CriticButton trial={t} content={d} question={q} decision={d} />
              <a className="link" href={'#' + questionPath(d, q)}>
                Open question <ArrowUpRight />
              </a>
            </div>
          </article>
        ))}
      </section>
    </div>
  )
}
