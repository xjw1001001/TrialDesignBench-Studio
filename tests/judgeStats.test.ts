import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { judgeStats } from '../src/judgeStats'
import type { Judgments, Verdict } from '../src/calibration'

type Pair = [Verdict, Verdict]
function stats(...groups: Pair[][]) {
  const human: Judgments = {},
    judge: Judgments = {}
  const links = groups.map((pairs, i) => ({
    question: 'Q' + i,
    criteria: pairs.map(([h, j], k) => {
      const id = i + '-' + k
      human[id] = h
      judge[id] = j
      return { id }
    }),
  }))
  return judgeStats(links, human, judge)
}

const pp: Pair = ['pass', 'pass'],
  ff: Pair = ['fail', 'fail']
const fp: Pair = ['fail', 'pass'],
  pf: Pair = ['pass', 'fail']

test('two-category kappa uses category frequencies and weights each criterion equally', () => {
  const a = stats([pp, pp, pp, pp, pf], [fp, ff, ff, ff, ff])
  assert.equal(a.observedAgreement, 0.8)
  assert.equal(a.expectedAgreement, 0.5)
  assert.equal(a.kappa, 0.6)
  assert.equal(a.judgeOnlyPass, 1)
  assert.equal(a.humanOnlyPass, 1)
  assert.equal(a.differentNonPass, 0)
  assert.deepEqual(a.omitOneQuestion, [])
  assert.equal(stats([fp, pf]).kappa, -1)
  assert.equal(stats([pp, ff]).kappa, 1)
})

test('all four categories remain distinct with humans in rows and judges in columns', () => {
  const a = stats([pp, fp, ['error', 'pass'], ['unclear', 'unclear'], ['fail', 'unclear'], pf])
  assert.deepEqual(a.matrix.error, { pass: 1, fail: 0, unclear: 0, error: 0 })
  assert.equal(a.matrix.pass.error, 0)
  assert.equal(a.matrix.fail.unclear, 1)
  assert.equal(a.matrix.unclear.fail, 0)
  assert.deepEqual(a.human, { pass: 2, fail: 2, unclear: 1, error: 1 })
  assert.deepEqual(a.judge, { pass: 3, fail: 1, unclear: 2, error: 0 })
  assert.equal(a.kappa, 2 / 26)
  assert.equal(a.judgeOnlyPass, 2)
  assert.equal(a.humanOnlyPass, 1)
  assert.equal(a.differentNonPass, 1)
  assert.equal(a.same + a.judgeOnlyPass + a.humanOnlyPass + a.differentNonPass, a.total)
})

test('empty, single and constant verdict sets report an unavailable kappa without NaN', () => {
  const none = stats([])
  assert.equal(none.observedAgreement, null)
  assert.equal(none.expectedAgreement, null)
  assert.equal(none.kappa, null)
  assert.equal(none.questionCount, 0)
  assert.equal(stats([pf]).kappa, null)
  const uniform = stats([pp, pp])
  assert.equal(uniform.observedAgreement, 1)
  assert.equal(uniform.kappa, null)
  assert.equal(stats([pp, pf]).kappa, 0)
  assert.deepEqual(JSON.parse(JSON.stringify(uniform)), uniform)
})

test('sensitivity drops whole questions and preserves undefined values in the download', () => {
  const a = stats([fp, pf], [pp, pp], [pp, pp])
  assert.equal(a.kappa, -0.2)
  assert.deepEqual(
    a.omitOneQuestion.map((q) => q.kappa),
    [null, -1 / 3, -1 / 3],
  )
  assert.equal(a.omitOneQuestion[0].omittedQuestion, 'Q0')
  assert.equal(a.omitOneQuestion[0].observedAgreement, 1)
  assert.equal(a.omitOneQuestion[1].observedAgreement, 0.5)
})

test('missing and duplicate ID inputs fail before any criterion can change the counts', () => {
  const link = { question: 'Q1', criteria: [{ id: 'A' }] }
  const values: Judgments = { A: 'fail' }
  assert.throws(() => judgeStats([link], {}, values), /verdict/)
  assert.throws(() => judgeStats([link, link], values, values), /unique ID/)
})
