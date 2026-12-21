import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseProgress } from '../src/intakeProgress'
import { mergeProgress } from '../src/progressMerge'
import type { Studio, Trial } from '../src/types'

const submittedAt = '2026-01-01T09:00:00Z'
const trial: Trial = {
  id: 'local-source',
  name: 'Synthetic window',
  title: 'Fictional visit rules',
  doi: 'https://doi.org/10.0000/Fictional.Visit',
  phase: '',
  indication: '',
  sourceUrl: '',
  sourceName: 'Fictional protocol',
  sections: [{ id: 'visit', section: '1', page: '1', title: 'Window', text: 'Days 26 to 30.' }],
}

function workspace(): Studio {
  return {
    projects: [
      { id: 'other', name: 'Other project', description: '', trialIds: ['other-source'] },
      { id: 'pilot', name: 'Pilot', description: 'Synthetic data', trialIds: [trial.id] },
    ],
    // A second project has its own copy of the same study.
    trials: [{ ...trial, id: 'other-source' }, trial],
    decisions: [],
    reviews: [],
    aiAttempts: [
      {
        id: 'earlier-run',
        projectId: 'other',
        trialId: 'other-source',
        taskId: 'earlier-task',
        instructionHash: 'a'.repeat(64),
        rubricHash: 'b'.repeat(64),
        items: [{ id: 'P-001', prompt: 'Which day?', answer: 'Day 30', code: '' }],
        receipt: {
          id: 'example',
          operation: 'answer',
          time: submittedAt,
          model: 'Example',
          requestedModel: 'Example',
          host: 'localhost',
          inputTokens: null,
          outputTokens: null,
          elapsedMs: 1,
          status: 'completed',
          requestHash: 'c'.repeat(64),
        },
      },
    ],
  }
}

function submission(version = 'v1') {
  return {
    submissionId: 'submissions/window__author/' + version + '.json',
    version,
    submittedAt: version === 'v1' ? submittedAt : '2026-01-02T09:00:00Z',
    trial_id: '10.0000_fictional.visit',
    username: 'author',
    comparison: {
      trial_id: '10.0000/FICTIONAL.VISIT',
      prompts: [26, 30].map((day, i) => ({
        id: 'P-00' + (i + 1),
        question_type: 'extraction_only',
        question: 'Is day ' + day + ' eligible?',
        design_element: 'Interim analyses',
        rubrics: [
          {
            artifact: 'output.json',
            criteria: [{ criterion: 'Includes day ' + day, importance: 'High', scoring: 'Add' }],
          },
        ],
      })),
    },
  }
}

test('normalized DOI matches only this project and imports independent, unverified drafts', async () => {
  const data = workspace()
  const before = structuredClone(data)
  const file = submission()
  const [source] = await parseProgress([file])
  const { next, drafts, added } = await mergeProgress(data, 'pilot', [file, file])
  assert.deepEqual(data, before)
  assert.equal(added, 1)
  assert.equal(drafts.length, 2)
  assert.deepEqual(next.projects[0], before.projects[0])
  assert.deepEqual(next.projects[1], { ...before.projects[1], submissions: [source] })
  assert.deepEqual(next.trials, before.trials)
  assert.deepEqual(next.aiAttempts, before.aiAttempts)
  assert.deepEqual(next.reviews, [])
  for (const [i, draft] of drafts.entries()) {
    const entry = source.questions[i]
    assert.equal(draft.projectId, 'pilot')
    assert.equal(draft.trialId, trial.id)
    assert.deepEqual(draft.intake, { hash: source.hash, promptId: entry.id })
    assert.deepEqual(draft.questions, [entry.question])
    assert.equal(draft.status, 'draft')
    assert.equal(draft.revision, 1)
    assert.deepEqual(draft.history, [])
    assert.deepEqual(draft.evidence, [])
    assert.equal(draft.rule, '')
  }
})

test('reimport after local edits preserves the draft and untouched submission snapshot', async () => {
  const file = submission()
  const { next } = await mergeProgress(workspace(), 'pilot', [file])
  next.decisions[0].questions[0].prompt = 'Locally edited question'
  next.decisions[0].questions[0].criteria[0].text = 'Local rubric'
  next.decisions[0].rule = 'Locally authored rule'
  const saved = structuredClone(next)
  assert.deepEqual(saved.projects[1].submissions, await parseProgress([file]))
  const retry = await mergeProgress(next, 'pilot', [structuredClone(file)])
  assert.equal(retry.added, 0)
  assert.equal(retry.reviews, 0)
  assert.deepEqual(retry.drafts, [])
  assert.deepEqual(retry.next, saved)
})

test('later reviews attach to the exact submission and prompt without approving or revising', async () => {
  const first = submission()
  const second = submission('v2')
  const initial = await mergeProgress(workspace(), 'pilot', [first])
  const { next } = await mergeProgress(initial.next, 'pilot', [second])
  assert.equal(new Set(next.decisions.map((d) => d.id)).size, 4)
  assert.ok(next.decisions.every((d) => d.revision === 1 && !d.history.length))
  assert.deepEqual(next.decisions.slice(0, 2), initial.next.decisions)
  const before = structuredClone(next)
  const overall = {
    submissionId: second.submissionId,
    at: '2026-01-03T13:00:00Z',
    reviewer: 'Example reviewer',
    status: 'reviewed',
    note: 'Read both prompts.',
  }
  const individual = {
    ...overall,
    submissionId: first.submissionId,
    question_id: 'P-002',
    status: 'needs_fix',
    note: 'Explain the boundary.',
  }
  const result = await mergeProgress(next, 'pilot', [
    { reviews: [overall, individual, individual] },
  ])
  assert.equal(result.added, 0)
  assert.equal(result.reviews, 2)
  assert.deepEqual(result.drafts, [])
  assert.deepEqual(result.next.decisions, before.decisions)
  assert.deepEqual(result.next.reviews, [])
  assert.deepEqual(next, before)
  const expected = await parseProgress([first, second, overall, individual])
  assert.deepEqual(result.next.projects[1].submissions, expected)
  const retry = await mergeProgress(result.next, 'pilot', [first, second, individual, overall])
  assert.equal(retry.reviews, 0)
  assert.deepEqual(retry.next, result.next)
  await assert.rejects(
    mergeProgress(result.next, 'pilot', [{ ...individual, submissionId: 'unknown' }]),
    /matching submission/,
  )
})

test('missing and ambiguous DOI matches fail without adding partial records', async () => {
  const data = workspace()
  const file = submission()
  const other = submission('v2')
  other.trial_id = other.comparison.trial_id = '10.0000/missing'
  const before = structuredClone(data)
  await assert.rejects(mergeProgress(data, 'pilot', [file, other]), /add a source/i)
  assert.deepEqual(data, before)
  data.projects[1].trialIds.push('other-source')
  const ambiguous = structuredClone(data)
  await assert.rejects(mergeProgress(data, 'pilot', [file]), /more than one trial/i)
  assert.deepEqual(data, ambiguous)
})
