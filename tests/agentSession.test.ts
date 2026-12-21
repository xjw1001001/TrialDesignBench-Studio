import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { localProposal } from '../src/agentProposals'
import {
  activePlan,
  buildBrief,
  confirmAnswer,
  putCandidate,
  sessionFor,
  tasks,
  topicFor,
  updateSession,
  type Answer,
  type Candidate,
} from '../src/agentSession'
import type { Studio, Trial } from '../src/types'

const text = 'No interim analyses are planned for this study.'
const trial: Trial = {
  id: 'fiction',
  name: 'Synthetic study',
  title: '',
  phase: '',
  indication: '',
  doi: '',
  sourceUrl: '',
  sourceName: 'example.txt',
  sections: [{ id: 'p1', page: '1', section: '', title: 'Study plan', text }],
}
const topic = topicFor('interim')
const answer: Answer = {
  status: 'absent',
  directions: ['extract'],
  evidence: [{ sectionId: 'p1', quote: text }],
  recordOnly: false,
  turns: [],
}
const discussion: Answer = {
  ...answer,
  turns: [
    { role: 'user', kind: 'query', text: 'What else should we test?' },
    { role: 'agent', text: 'Consider safety monitoring.' },
  ],
}
const confirmed = (a = answer) => confirmAnswer(sessionFor(trial.id), topic, a, trial, 'Author')

test('session updates stay within one project and one enrolled trial', () => {
  const other = sessionFor('second')
  const studio: Studio = {
    projects: ['one', 'two'].map((id) => ({
      id,
      name: id,
      description: '',
      trialIds: [trial.id, other.trialId],
      agentSessions: [other],
    })),
    trials: [trial],
    decisions: [],
    reviews: [],
  }
  const after = updateSession(studio, 'one', trial.id, () => confirmed())
  assert.equal(studio.projects[0].agentSessions?.length, 1)
  assert.equal(after.projects[1], studio.projects[1])
  const sessions = after.projects[0].agentSessions
  assert.equal(sessionFor('second', sessions), other)
  assert.deepEqual(sessionFor(trial.id, sessions).scope, ['interim'])
  assert.deepEqual(
    updateSession(after, 'one', 'unrelated', () => assert.fail()),
    after,
  )
})

test('discussion preserves the plan until a direction is applied to the brief', () => {
  const first = confirmed()
  const unchanged = confirmAnswer(first, topic, discussion, trial, 'Author')
  assert.equal(unchanged.plans.length, 1)
  assert.equal(activePlan(unchanged, topic.id), first.plans[0])
  assert.deepEqual(unchanged.answers.interim?.turns, discussion.turns)
  const revised: Answer = {
    ...discussion,
    turns: [...discussion.turns, { role: 'user', text: '  Use one example.  ' }],
  }
  const editing = { ...unchanged, answers: { interim: revised } }
  assert.equal(activePlan(editing, topic.id), undefined)
  assert.deepEqual(tasks(editing), [])
  const next = confirmAnswer(editing, topic, revised, trial, 'Author')
  assert.equal(next.plans.length, 2)
  assert.equal(next.plans[1], first.plans[0])
  const plan = activePlan(next, topic.id)!
  assert.deepEqual(buildBrief(trial, [], plan, 'extract').instructions, ['Use one example.'])
  assert.throws(() => buildBrief(trial, [], plan, 'scenario'), /not selected/)
  assert.throws(() => confirmed({ ...discussion, directions: ['custom'] }), /Add a direction/)
})

test('only confirmed and in-scope drafting directions enter the queue', () => {
  const work = confirmed({ ...answer, directions: ['extract', 'scenario'] })
  const unresolved: Answer = { ...answer, status: 'uncertain', evidence: [], recordOnly: true }
  const next = confirmAnswer(work, topicFor('sample-size'), unresolved, trial, 'Author')
  assert.deepEqual(next.scope, ['interim', 'sample-size'])
  assert.deepEqual(
    tasks(next).map((t) => t.direction),
    ['extract', 'scenario'],
  )
  assert.deepEqual(tasks({ ...next, scope: ['sample-size'] }), [])
  assert.throws(() => buildBrief(trial, [], next.plans[0], 'extract'), /not selected/)
  assert.throws(() => confirmed({ ...answer, status: 'present' }), /clear statement/)
})

test('rejection retains the old draft and a saved retry cannot be overwritten', () => {
  const work = confirmed()
  const plan = work.plans[0]
  const propose = (): Candidate => ({
    planId: plan.id,
    direction: 'extract',
    stage: {
      draft: localProposal(buildBrief(trial, [], plan, 'extract')),
      origin: 'Local',
      warnings: [],
    },
  })
  const first = propose()
  const retry = propose()
  const pending = putCandidate(work, first)
  assert.equal(putCandidate(pending, retry), pending)
  const declined = putCandidate(pending, { ...first, rejected: 'Clarify the scope' })
  assert.equal(tasks(declined)[0].candidate, undefined)
  assert.equal(tasks(declined)[0].feedback, 'Clarify the scope')
  const saved = putCandidate(putCandidate(declined, retry), { ...retry, decisionId: 'd1' })
  assert.equal(saved.candidates.length, 2)
  assert.equal(saved.candidates[1].rejected, 'Clarify the scope')
  assert.equal(tasks(saved)[0].candidate?.decisionId, 'd1')
  assert.equal(putCandidate(saved, retry), saved)
  assert.equal(putCandidate(saved, { ...retry, rejected: 'Late rejection' }), saved)
})
