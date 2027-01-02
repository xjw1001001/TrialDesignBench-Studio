import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PaperItem } from '../src/paper/types'
import {
  dimensions, editedCriteria, isKey, missingDimensions, rubricIssue, scoreBreakdown, verdictLabel,
} from '../src/paper/scoring'

const row: PaperItem['criteria'][number] = {
  id: 'C01', text: 'States the end date', importance: 'High', dimension: '', checks: [],
}
const deduct = { ...row, id: 'C02', text: 'Invents a visit', scoring: 'Deduct' as const }

test('editing old Add-only criteria keeps their old shape until a deduction is added', () => {
  assert.deepEqual(editedCriteria([row], [row]), [row])
  const mixed = editedCriteria([row], [row, deduct])
  assert.deepEqual(mixed.map(c => c.scoring), ['Add', 'Deduct'])
  assert.equal('scoring' in row, false)
  assert.equal(rubricIssue(mixed), '')
  assert.deepEqual(editedCriteria(mixed, [row]), [{ ...row, scoring: 'Add' }])
  assert.match(rubricIssue([row, deduct]), /every criterion/)
  assert.match(rubricIssue([deduct]), /one Add/)
  assert.match(rubricIssue([mixed[0], { ...deduct, checks: ['a', 'b'] }]), /single verdict/)
})

test('only Add rows can serve as High keys and cover a derivation dimension', () => {
  assert.equal(isKey(row), true)
  assert.equal(isKey(deduct), false)
  const criteria = dimensions.map(dimension => ({ ...row, dimension, scoring: 'Add' as const }))
  const question = { kind: 'derivation_required', criteria } as PaperItem
  assert.equal(missingDimensions(question), false)
  question.criteria[1].scoring = 'Deduct'
  assert.equal(missingDimensions(question), true)
})

test('display uses recorded net scores and identifies when deductions apply', () => {
  assert.equal(verdictLabel(deduct, 'pass'), 'PASS · No penalty')
  assert.equal(verdictLabel(deduct, 'unclear'), 'UNCLEAR · No penalty')
  assert.equal(verdictLabel(deduct, 'fail'), 'FAIL · Penalty applied')
  assert.equal(verdictLabel(row, 'fail'), 'FAIL')
  assert.equal(scoreBreakdown({ score: 0 }), undefined)
  assert.equal(scoreBreakdown({ earned: 1, possible: 1, penalty: 3, score: 0 }),
    'Gross 1 / 1 · Raw penalty 3 · Net 0%')
  assert.equal(scoreBreakdown({ earned: 3, possible: 3, penalty: 1, score: 2 / 3 }),
    'Gross 3 / 3 · Raw penalty 1 · Net 66.7%')
})
