import type { HarborPair, HarborScore } from '../src/harbor'
import type { SolverAttempt } from '../src/solverTypes'

// One Low Add earns a point. A failed High Deduct loses one point at the floor.
export function mixedReplay(pair: HarborPair, attempt?: SolverAttempt) {
  const contract = { scoringVersion: '2' as const, contractHash: 'e'.repeat(64) }
  Object.assign(pair, contract)
  if (attempt) Object.assign(attempt, contract)
  pair.question.criteria[0].importance = 'Low'
  pair.question.criteria[1].scoring = 'Deduct'
  function score(row: HarborScore, fail: boolean) {
    Object.assign(row, {
      version: '2', schemaVersion: '2', packageVersion: '1.8.0',
      revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
      contractHash: contract.contractHash, weights: { High: 3, Medium: 2, Low: 1 },
      earned: 1, possible: 1, penalty: fail ? 3 : 0, rubricPenalty: fail ? 1 : 0,
      mean: fail ? 0 : 1, dimensions: { extraction: fail ? 0 : 1 },
      counts: { pass: fail ? 1 : 2, fail: fail ? 1 : 0, unclear: 0, error: 0 },
    })
    row.criteria[0].importance = 'Low'
    row.criteria[0].scoring = 'Add'
    row.criteria[1].scoring = 'Deduct'
    row.criteria[1].verdict = fail ? 'fail' : 'pass'
  }
  score(pair.scores!.control, true)
  score(pair.scores!.skill, false)
  if (attempt) score(attempt.score!, true)
}
