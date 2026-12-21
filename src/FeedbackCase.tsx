import { BookOpen, ExternalLink } from 'lucide-react'
import { useApp } from './core'
import { FoldSection } from './FoldSection'
import { aiTrace } from './ModelRun'
import { sourceHref } from './sourceLink'
import type { Finding } from './feedback'
import type { ReactNode } from 'react'

function Passage({
  heading,
  text,
  source = false,
}: {
  heading: ReactNode
  text: string
  source?: boolean
}) {
  const body = source ? <blockquote>{text}</blockquote> : <p>{text}</p>
  if (text.length > 480 || text.split('\n').length > 6)
    return (
      <FoldSection heading={heading} preview={text}>
        {body}
      </FoldSection>
    )
  return (
    <>
      <h3>{heading}</h3>
      {body}
    </>
  )
}

export function FeedbackCase({ finding: f }: { finding: Finding }) {
  const { data, trials } = useApp()
  const { report: r, q, c } = f
  const trial = trials.find((t) => t.id === r.trialId)
  const { attempt } = aiTrace(r, data)
  const ratings = [r, ...f.peers].sort((a, b) => Number(b.mode === 'ai') - Number(a.mode === 'ai'))
  const answer = r.answers[q.question]
  const code = attempt?.items.find((i) => i.id === q.question)?.code
  return (
    <>
      <div className="loop-source">
        {q.evidence.length === 0 && (
          <>
            <h3>Source evidence</h3>
            <p>
              This scorecard has no saved excerpt. Check the study document before judging the
              answer.
            </p>
            {trial && (
              <a className="link" target="_blank" rel="noreferrer" href={'#trial/' + trial.id}>
                Open study <ExternalLink />
              </a>
            )}
          </>
        )}
        {q.evidence.map((e, i) => {
          const section = trial?.sections.find((s) => s.id === e.sectionId)
          const page = /^page-(\d+)$/.exec(e.sectionId)?.[1]
          const notes = !!trial?.sourceUrl && !page
          const source = notes
            ? 'Study notes'
            : page
              ? 'PDF excerpt'
              : trial?.sourceName || 'Source excerpt'
          const location = page ? 'Page ' + page : section?.title
          return (
            <div key={i} className="loop-excerpt">
              <div className="between">
                <span>
                  <BookOpen size={16} />
                  {source}
                  {location && location !== source ? ' · ' + location : ''}
                </span>
                {trial && (
                  <a className="link" href={sourceHref(r, q, i)} target="_blank" rel="noreferrer">
                    Open source <ExternalLink />
                  </a>
                )}
              </div>
              {notes && <small>Study summary. Verify the wording in the original document.</small>}
              {e.quote.length > 600 || e.quote.split('\n').length > 8 ? (
                <Passage heading="Cited passage" text={e.quote} source />
              ) : (
                <blockquote>{e.quote}</blockquote>
              )}
            </div>
          )
        })}
      </div>
      <div className="loop-qa">
        <div>
          <Passage heading="Question" text={q.prompt} />
        </div>
        <div>
          <Passage
            heading={attempt ? 'Agent answer · ' + attempt.receipt.model : 'Recorded answer'}
            text={answer || 'No answer text was recorded.'}
          />
          {code && (
            <details>
              <summary>Submitted R code · Not executed</summary>
              <pre className="answer-copy">{code}</pre>
            </details>
          )}
        </div>
      </div>
      <div className="loop-ruling">
        <div className="between">
          <h3>Scoring criterion</h3>
          <span className="hint">
            {c.importance} weight{c.dimension && ' · ' + c.dimension}
          </span>
        </div>
        <p>{c.text}</p>
        <div className="loop-ratings">
          {ratings.map((card) => {
            const isAI = card.mode === 'ai'
            const rationale = isAI
              ? data.aiGrades?.find((g) => g.id === card.gradeId)?.marks.find((m) => m.id === c.id)
                  ?.rationale
              : undefined
            const verdict = card.verdicts[c.id]
            const multiple = ratings.filter((p) => p.mode === card.mode).length > 1
            return (
              <div className="loop-rating" key={card.id}>
                <div className="between">
                  <strong>
                    {isAI ? 'AI judge' : 'Human reviewer'}
                    {multiple ? ' · ' + card.reviewer : ''}
                  </strong>
                  <span className={'loop-verdict ' + verdict}>{verdict}</span>
                </div>
                {rationale ? <p>{rationale}</p> : <p className="hint">No explanation recorded.</p>}
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
}
