import { ArrowUpRight } from 'lucide-react'
import { scoringVersion } from '../scoringVersion'
import type { Decision } from '../types'

export function CalibrationLink({ decision, question }: { decision?: Decision; question: string }) {
  if (
    scoringVersion() !== '2' || decision?.status !== 'approved' ||
    decision.questions.filter((q) => q.id === question).length !== 1
  )
    return null
  const ref = new URLSearchParams({
    project: decision.projectId,
    decision: decision.id,
    question,
    revision: String(decision.revision),
  })
  return (
    <a
      className="btn small soft"
      target="_blank"
      rel="noopener noreferrer"
      title={'Open approved question ' + question + ' · revision ' + decision.revision}
      href={'/judge-calibration#develop?' + ref}
    >
      Develop calibration <ArrowUpRight />
    </a>
  )
}
