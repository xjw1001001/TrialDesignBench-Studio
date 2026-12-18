import { Download } from 'lucide-react'
import { download } from './core'
import { rReviewRecord } from './rChecks'
import './rReview.css'

export function RReview({ code, question }: { code: string; question: string }) {
  const record = rReviewRecord(code, question)
  const { hasCode, seedLine, findings } = record.inspection
  const file = question.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
  return (
    <section className="r-review" aria-label={'R review for ' + question}>
      <div className="between">
        <b>
          {!hasCode
            ? 'Missing R code for this derivation'
            : findings.length
              ? 'Review these calls'
              : 'No listed calls detected'}
        </b>
        <button
          type="button"
          className="btn small"
          onClick={() => download('private_r_review_' + file + '.json', record)}
        >
          <Download /> Private R review
        </button>
      </div>
      {findings.map(({ category, label, calls }) => (
        <div key={category} className="r-finding">
          <b>{label}</b>
          <span>
            {calls.map(({ name, line }) => name + ' (line ' + line + ')').join(', ')}
            {category === 'random' &&
              (seedLine
                ? ' · Check seed use on line ' + seedLine
                : ' · No explicit set.seed call found')}
          </span>
        </div>
      ))}
      {code.trim() && <pre>{code}</pre>}
      <p>{record.notice}</p>
    </section>
  )
}
