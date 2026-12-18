import type { Judgments, Verdict } from './calibration'

export const categories = ['pass', 'fail', 'unclear', 'error'] as const satisfies readonly Verdict[]

type Question = { question: string; criteria: { id: string }[] }
const counts = (): Record<Verdict, number> => ({ pass: 0, fail: 0, unclear: 0, error: 0 })
const margins = () => ({ same: 0, total: 0, human: counts(), judge: counts() })

// Compute kappa from integers, including when the chance agreement is close to one.
function summarize(all: ReturnType<typeof margins>, omit = margins()) {
  const n = all.total - omit.total
  const same = all.same - omit.same
  const expectedPairs = categories.reduce(
    (sum, k) => sum + (all.human[k] - omit.human[k]) * (all.judge[k] - omit.judge[k]),
    0,
  )
  const denominator = n * n - expectedPairs
  return {
    observedAgreement: n ? same / n : null,
    expectedAgreement: n ? expectedPairs / (n * n) : null,
    kappa: n >= 2 && denominator ? (n * same - expectedPairs) / denominator : null,
  }
}

// Called after agreement() has established the same task, question order and rubric.
// Count each paired criterion once, preserving every recorded category including Error.
export function judgeStats(questions: Question[], human: Judgments, judge: Judgments) {
  const matrix = { pass: counts(), fail: counts(), unclear: counts(), error: counts() }
  const all = margins()
  const perQuestion = new Map<string, ReturnType<typeof margins>>()
  const ids = new Set<string>()
  for (const { question, criteria } of questions) {
    const subtotal = perQuestion.get(question) ?? margins()
    for (const { id } of criteria) {
      if (ids.has(id)) throw Error('Each paired criterion must have a unique ID.')
      ids.add(id)
      const h = human[id],
        j = judge[id]
      if (!categories.includes(h) || !categories.includes(j))
        throw Error('Each criterion needs two valid verdicts.')
      matrix[h][j]++
      for (const m of [all, subtotal]) {
        m.total++
        m.human[h]++
        m.judge[j]++
        if (h === j) m.same++
      }
    }
    if (subtotal.total) perQuestion.set(question, subtotal)
  }

  const humanOnlyPass = all.human.pass - matrix.pass.pass
  const judgeOnlyPass = all.judge.pass - matrix.pass.pass
  // To assess sensitivity to the choice of questions, remove all criteria for
  // one question at a time and leave undefined estimates visible.
  const omitOneQuestion =
    perQuestion.size < 3
      ? []
      : Array.from(perQuestion, ([question, m]) => ({
          omittedQuestion: question,
          ...summarize(all, m),
        }))
  return {
    method: 'Unweighted nominal Cohen’s kappa across paired criteria',
    matrixRows: 'human',
    matrixColumns: 'judge',
    matrix,
    questionCount: perQuestion.size,
    ...all,
    ...summarize(all),
    humanOnlyPass,
    judgeOnlyPass,
    differentNonPass: all.total - all.same - humanOnlyPass - judgeOnlyPass,
    omitOneQuestion,
  }
}
