import { Fragment, useId, useMemo, useState, type ReactNode } from 'react'
import { Check, ChevronRight, Info, Plus } from 'lucide-react'
import { topics } from '../guided/studySet'
import { designGroup, interimExcerpts, type questionCoverage } from './coverage'
import { protocolCoverage, type ProtocolPoint } from './protocolCoverage'
import type { Page, PaperItem, Quote, Topic } from './types'
import './designCoverage.css'

type Props = {
  items: PaperItem[]
  pages: Page[]
  select: (q: PaperItem) => void
}

function QuestionLinks({ items, select }: Pick<Props, 'items' | 'select'>) {
  return items.map((q) => (
    <button
      key={q.id}
      data-kind={q.kind}
      className="link"
      aria-label={`Open ${q.id} · ${q.label || q.prompt}`}
      title={q.prompt}
      onClick={() => select(q)}
    >
      {q.id}
    </button>
  ))
}

function Excerpts({ quotes }: { quotes: Quote[] }) {
  return quotes.map(({ doc, page, quote }) => (
    <small key={doc}>
      <strong>
        {doc} · p. {page}
      </strong>{' '}
      <q>{quote}</q>
    </small>
  ))
}

type PointActions = Pick<Props, 'items' | 'select'> & {
  feedback: string
  setFeedback?: (text: string) => void
}
type TableProps = Props &
  PointActions & {
    coverage: ReturnType<typeof questionCoverage<PaperItem>>
    renderQuestion: (q: PaperItem) => ReactNode
    topics: Topic[]
    openMap: () => void
    initialElement: string
  }

const labels = { asked: 'Asked', check: 'Check', unasked: 'Unasked' }
function PointRow({ point, items, feedback, setFeedback, select }: PointActions & { point: ProtocolPoint }) {
  const { title, evidence, matches, status } = point
  const related = matches.map(({ id }) => items.find((item) => item.id === id)!)
  const request =
    'Add a question on “' + title.replace(/\s+/g, ' ') + '” (Protocol p. ' + evidence[0].page + ').'
  const included = feedback.split('\n').includes(request)
  const next = included
    ? feedback
        .split('\n')
        .filter((line) => line !== request)
        .join('\n')
    : [feedback, request].filter(Boolean).join('\n')
  const tooLong = next.length > 16000
  const action = (included ? 'Remove from feedback' : 'Add to feedback') + ' · ' + title
  return (
    <div className="pw-point" data-status={status}>
      <details>
        <summary>
          <ChevronRight size={14} aria-hidden="true" />
          <span>
            {title} <small>p. {evidence[0].page}</small>
          </span>
        </summary>
        <div className="pw-proof">
          {point.rule && (
            <p>
              <strong>Design map</strong> · {point.rule}
            </p>
          )}
          <Excerpts quotes={evidence} />
          {matches.map(({ id, requirement }) => (
            <small key={id}>
              <strong>
                {id} · {requirement ? 'Rubric' : 'Possible match'}
              </strong>{' '}
              {requirement || 'Check the question. No matching scoring requirement was found.'}
            </small>
          ))}
        </div>
      </details>
      <div className="pw-point-actions">
        <span>{labels[status]}</span>
        <QuestionLinks items={related} select={select} />
        {status === 'unasked' && setFeedback && (
          <button
            className="pw-suggest"
            aria-label={action}
            aria-pressed={included}
            disabled={tooLong}
            title={tooLong ? 'Feedback is full' : action}
            onClick={() => setFeedback(next)}
          >
            {included ? <Check size={14} /> : <Plus size={14} />}
            {included ? 'Added' : 'Feedback'}
          </button>
        )}
      </div>
    </div>
  )
}

function counts(points: ProtocolPoint[]) {
  const asked = points.filter((p) => p.status === 'asked').length
  const unasked = points.filter((p) => p.status === 'unasked').length
  const check = points.length - asked - unasked
  return [asked + ' asked', unasked + ' unasked', ...(check ? [check + ' to check'] : [])].join(' · ')
}

export function CoverageTable({
  coverage,
  pages,
  topics: mapped,
  renderQuestion,
  openMap,
  initialElement,
  ...actions
}: TableProps) {
  const [expanded, expand] = useState(initialElement)
  const [gapsOnly, showGaps] = useState(false)
  const { items, select } = actions
  const points = useMemo(() => protocolCoverage(pages, items, mapped), [pages, items, mapped])
  const gaps = points.filter((p) => p.status === 'unasked')
  const pointRow = (point: ProtocolPoint) => <PointRow {...actions} key={point.title} point={point} />
  const id = useId()
  const { rows, extractions, derivations, total } = coverage
  const excerpts = useMemo(() => interimExcerpts(pages), [pages])
  const share = (count: number) => (total ? (100 * count) / total : 0) + '%'
  return (
    <div className="pw-panel pw-topics">
      <div className="pw-topic-header">
        <details>
          <summary>
            <strong>Suggested protocol topics</strong>
            {points.length > 0 && <span>{counts(points)}</span>}
            <Info size={14} aria-label="How topics are matched" />
          </summary>
          <p>
            This first pass uses text patterns in English protocol passages and cited design map entries. It
            may miss topics. Asked means the question and a scoring requirement matched. Check means a
            possible link. Unasked means no match was found in this version. A question can address topics
            outside its assigned element.
          </p>
        </details>
        {gaps.length > 0 && (
          <button className="pw-link" aria-pressed={gapsOnly} onClick={() => showGaps(!gapsOnly)}>
            {gapsOnly ? 'Show all' : 'Unasked only'}
          </button>
        )}
      </div>
      {gapsOnly && gaps.length > 0 ? (
        rows.map(({ element }) => {
          const missing = gaps.filter((p) => p.element === element)
          return missing.length ? (
            <section key={element} className="pw-gaps">
              <h3>{element}</h3>
              {missing.map(pointRow)}
            </section>
          ) : null
        })
      ) : (
        <table className="pw-matrix" aria-label="Question coverage by design element and type">
          <thead>
            <tr>
              <th scope="col">Design element</th>
              <th scope="col" className="pw-extraction-heading">
                Extractions <b>{extractions}</b>
              </th>
              <th scope="col" className="pw-derivation-heading">
                Derivations <b>{derivations}</b>
              </th>
              <th scope="col">
                Total <b>{total}</b>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ element, questions, extractions, derivations }, index) => {
              const quotes = element === 'Interim analyses' ? excerpts : []
              const group = points.filter((p) => p.element === element)
              const open = expanded === element
              const detail = id + '-' + index
              const title = (
                <span>
                  {element === 'Hypotheses/Endpoints' ? (
                    <>
                      Hypotheses/
                      <wbr />
                      Endpoints
                    </>
                  ) : (
                    element
                  )}
                  <small>
                    {group.length
                      ? counts(group)
                      : quotes.length
                        ? 'No interim analysis planned'
                        : pages.length
                          ? 'No topics mapped'
                          : 'Checking sources…'}
                  </small>
                </span>
              )
              return (
                <Fragment key={element}>
                  <tr>
                    <th scope="row">
                      <button
                        aria-label={element}
                        aria-expanded={open}
                        aria-controls={open ? detail : undefined}
                        onClick={() => expand(open ? '' : element)}
                      >
                        <ChevronRight size={15} aria-hidden="true" />
                        {title}
                      </button>
                    </th>
                    <td>
                      <div className="pw-extract">
                        {extractions.length ? <QuestionLinks items={extractions} select={select} /> : '—'}
                      </div>
                    </td>
                    <td>
                      <div className="pw-derive">
                        {derivations.length ? <QuestionLinks items={derivations} select={select} /> : '—'}
                      </div>
                    </td>
                    <td>
                      <div className="pw-distribution" title={`${questions.length} of ${total} questions`}>
                        <span aria-hidden="true">
                          <i style={{ width: share(extractions.length) }} />
                          <i style={{ width: share(derivations.length) }} />
                        </span>
                        <b>{questions.length}</b>
                      </div>
                    </td>
                  </tr>
                  {open && (
                    <tr id={detail}>
                      <td colSpan={4} className="pw-breakdown">
                        {group.map(pointRow)}
                        <Excerpts quotes={quotes} />
                        {!group.length && !quotes.length && !!pages.length && (
                          <p className="pw-no-topics">
                            No supported protocol topics found here.{' '}
                            <button className="link" onClick={openMap}>
                              Review design map
                            </button>
                          </p>
                        )}
                        {!!questions.length &&
                          (group.length ? (
                            <details className="pw-topic-questions">
                              <summary>Questions in this element ({questions.length})</summary>
                              {questions.map(renderQuestion)}
                            </details>
                          ) : (
                            questions.map(renderQuestion)
                          ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

export function DesignCoverage({ items, pages, select }: Props) {
  return (
    <dl className="pw-coverage" aria-label="Questions by design element">
      {topics.map((element) => {
        const questions = items.filter((item) => designGroup(item) === element)
        return (
          <div key={element}>
            <dt>{element}</dt>
            <dd>
              {questions.length ? (
                <div className="pw-line">
                  <QuestionLinks items={questions} select={select} />
                </div>
              ) : (
                <small>No questions</small>
              )}
              {element === 'Interim analyses' && <Excerpts quotes={interimExcerpts(pages)} />}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
