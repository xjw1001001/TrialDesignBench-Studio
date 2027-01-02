import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, LockKeyhole, Minus, Plus } from 'lucide-react'
import { Modal } from './core'
import { FoldSection } from './FoldSection'
import { answerGrid } from './quickParse'
import { scoringVersion } from './scoringVersion'
import type { Question } from './types'
import './readingView.css'

// Display the current in-memory question, including edits that have not auto-saved yet.
export function ReadingView({ q }: { q: Question }) {
  const [open, show] = useState(false)
  return (
    <>
      <button type="button" className="btn small read-question" onClick={() => show(true)}>
        <BookOpen /> Reading view
      </button>
      {/* Keep article paragraphs outside the question list's two-line preview styles. */}
      {open && createPortal(<ReadingDialog q={q} close={() => show(false)} />, document.body)}
    </>
  )
}

function ReadingDialog({ q, close }: { q: Question; close: () => void }) {
  const [size, zoom] = useState(17)
  const question = useRef<HTMLElement>(null)
  const answer = useRef<HTMLElement>(null)
  const rubric = useRef<HTMLElement>(null)
  const hasAnswer = !!q.referenceAnswer?.trim()
  const grid = hasAnswer ? answerGrid(q.referenceAnswer!) : null
  const sections = [
    { label: 'Prompt', ref: question },
    ...(hasAnswer ? [{ label: 'Answer', ref: answer }] : []),
    { label: 'Rubric (' + q.criteria.length + ')', ref: rubric },
  ]
  return (
    <Modal wide title="Reading view" close={close}>
      <div className="question-reading" style={{ fontSize: size }}>
        <nav className="reading-jumps" aria-label="Question sections">
          {sections.map(({ label, ref }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                const fold = ref.current?.querySelector('details')
                if (fold) fold.open = true
                ref.current?.focus({ preventScroll: true })
                ref.current?.scrollIntoView({ block: 'start' })
              }}
            >
              {label}
            </button>
          ))}
          <div className="reading-size">
            <button
              type="button"
              aria-label="Decrease text size"
              disabled={size <= 15}
              onClick={() => zoom(size - 2)}
            >
              <Minus size={15} />
            </button>
            <span>Aa</span>
            <button
              type="button"
              aria-label="Increase text size"
              disabled={size >= 23}
              onClick={() => zoom(size + 2)}
            >
              <Plus size={15} />
            </button>
          </div>
        </nav>
        <article>
          <section ref={question} tabIndex={-1}>
            <div className="reading-kicker">Prompt shown to the agent</div>
            <FoldSection
              heading={q.label.trim() || 'Untitled question'}
              headingTag="h2"
              preview={q.prompt}
            >
              <p>{q.prompt || 'No prompt yet.'}</p>
            </FoldSection>
          </section>
          {hasAnswer && (
            <section ref={answer} tabIndex={-1}>
              <div className="reading-kicker">
                <LockKeyhole size={14} />
                Private
              </div>
              <FoldSection heading="Reference answer" headingTag="h2" preview={q.referenceAnswer}>
                {grid ? (
                  <table className="read-answer-grid">
                    <thead>
                      <tr>
                        {grid.rows[0].map((col, i) => (
                          <th key={i}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {grid.rows.slice(1).map((row, i) => (
                        <tr key={i}>
                          {row.map((cell, j) => (
                            <td key={j}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>{q.referenceAnswer}</p>
                )}
              </FoldSection>
            </section>
          )}
          <section ref={rubric} tabIndex={-1}>
            <div className="reading-kicker">
              <LockKeyhole size={14} />
              Private
            </div>
            <FoldSection
              heading="Scoring rubric"
              headingTag="h2"
              preview={q.criteria[0]?.text || 'No criteria yet.'}
            >
              {q.criteria.length === 0 && <p>No criteria yet.</p>}
              <ol>
                {q.criteria.map((c, i) => (
                  <li key={c.id}>
                    <span className="criterion-number">{i + 1}</span>
                    <div>
                      <b>
                        {[
                          c.dimension,
                          c.importance,
                          c.scoring === 'Deduct'
                            ? scoringVersion() === '2' ? 'Deduct · penalty on fail' : 'Deduct · excluded from scoring'
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </b>
                      <p>{c.text || 'Empty criterion'}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </FoldSection>
          </section>
        </article>
      </div>
    </Modal>
  )
}
