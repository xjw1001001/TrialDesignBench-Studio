import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { assemble, hashRelease, matchManual } from '../src/contribute/release'
import { indexProtocol } from '../src/guided/protocol'
import { parseProgress } from '../src/intakeProgress'
import { setScoringVersion } from '../src/scoringVersion'
import type { Decision, Project, Question, Review, Trial } from '../src/types'

const trialId = '10.0000_example'
const username = 'fictional'
const submittedAt = '2026-01-02T09:00:00.000Z'
const record = (version = 'one', count = 2) => ({
  submittedAt,
  trial_id: trialId,
  username,
  version,
  submissionId: 'submissions/10_0000_example__fictional/' + version + '.json',
  comparison: {
    trial_id: trialId,
    username,
    prompts: Array.from({ length: count }, (_, i) => ({
      id: 'P-00' + (i + 1),
      design_element: 'Interim analyses',
      design_element_other: '',
      question: 'What is window ' + (i + 1) + '?',
      question_type: 'extraction_only',
      privateNote: 'skip',
      rubrics: [
        {
          artifact: 'output.json',
          dimension: '',
          criteria: [{ criterion: 'Day ' + (i + 1), importance: 'High', scoring: 'Add' }],
        },
      ],
    })),
  },
})

async function fixture(raw = record()) {
  const workflowProtocol = await indexProtocol('Fictional protocol', ['The visit is due on day 4.'])
  const trial: Trial = {
    id: 't',
    name: 'Synthetic',
    title: 'Synthetic visit study',
    doi: '10.0000/example',
    phase: '',
    indication: '',
    sourceUrl: '',
    sourceName: 'SAP',
    sections: [],
    workflowProtocol,
  }
  const project: Project = {
    id: 'p',
    trialIds: ['t'],
    name: 'p',
    description: '',
    submissions: await parseProgress([raw]),
  }
  const original = project.submissions![0]
  const q: Question = {
    id: 'q',
    prompt: 'What day is the visit due?',
    element: 'Interim analyses',
    kind: 'extraction_only',
    label: '',
    referenceAnswer: 'Do not send this answer',
    criteria: [{ id: 'c', dimension: '', text: 'Day 4', importance: 'High', scoring: 'Add' }],
  }
  const decision: Decision = {
    id: 'd',
    projectId: 'p',
    trialId: 't',
    title: 'Window',
    author: username,
    revision: 1,
    status: 'approved',
    history: [],
    updated: submittedAt,
    scope: 'All visits',
    rule: 'Local notes only',
    category: 'Other',
    exceptions: '',
    questions: [q],
    evidence: [{ sectionId: workflowProtocol.sections[0].id, quote: 'day 4' }],
  }
  const replacement: Decision = {
    ...decision,
    id: 'second',
    intake: { hash: original.hash, promptId: 'P-002' },
    questions: [{ ...original.questions[1].question, prompt: 'What is the second window?' }],
  }
  const review: Review = {
    id: 'r',
    decisionId: decision.id,
    revision: 1,
    reviewer: 'Second',
    target: 'question',
    time: submittedAt,
    action: 'approved',
    note: 'Private feedback',
  }
  const reviews = [review, { ...review, id: 'r2', decisionId: replacement.id }]
  return { trial, project, decision, replacement, reviews }
}

test('new derivation exports match compiler order and preserve the original intake order', async () => {
  const prior = ['Inputs used', 'Calculated value', 'Method']
  const raw = record()
  const original = raw.comparison.prompts[0]
  original.question_type = 'derivation_required'
  original.rubrics = prior.map((dimension) => ({ ...original.rubrics[0], dimension }))
  const { trial, project, decision, reviews } = await fixture(raw)
  const q = decision.questions[0]
  q.kind = 'derivation_required'
  q.criteria = prior.map((dimension) => ({
    ...q.criteria[0], id: dimension, text: 'Check ' + dimension, dimension,
  }))
  const release = assemble(trial, project, decision, [decision], reviews, username)
  assert.deepEqual(release.rows[0].after.rubrics.map((r) => r.dimension), prior)
  assert.deepEqual(release.rows[2].after.rubrics.map((r) => r.dimension),
    ['Inputs used', 'Method', 'Calculated value'])
})

test('full diff carries untouched originals, preserves IDs, and strips private fields', async () => {
  const { trial, project, decision, replacement, reviews } = await fixture()
  const original = structuredClone(project)
  const release = assemble(
    trial,
    project,
    decision,
    [
      { ...decision, id: 'draft', status: 'draft' },
      decision,
      replacement,
      { ...decision, projectId: 'other' },
      { ...decision, trialId: 'other' },
    ],
    reviews,
    username,
  )
  assert.deepEqual(
    release.rows.map((r) => [r.after.id, r.status]),
    [
      ['P-001', 'Unchanged'],
      ['P-002', 'Revised'],
      ['P-003', 'Added'],
    ],
  )
  assert.equal(release.rows[0].approved, undefined)
  assert.equal(release.rows[1].before?.question, 'What is window 2?')
  assert.deepEqual(release.warnings, [])
  assert.equal(release.excluded, 1)
  assert.doesNotMatch(
    JSON.stringify(release.comparison),
    /skip|Private|Do not send|Local notes|sectionId/,
  )
  assert.deepEqual(project, original)
})

test('one new question has the same digest used by the saved-state server', async () => {
  const { trial, project, decision, reviews } = await fixture()
  const release = assemble(
    trial,
    { ...project, submissions: [] },
    decision,
    [decision],
    reviews,
    username,
  )
  assert.equal(
    await hashRelease(release.comparison),
    'd23f3e03e3aee2660275a70cc5a6f7462d0ecd683dcd339d8eb71684a482bda9',
  )
})

test('mixed handoff preserves the exact server digest and checks every retained polarity', async (t) => {
  const raw = record()
  raw.comparison.prompts[0].rubrics[0].criteria.unshift({
    criterion: 'Invents a visit.', scoring: 'Deduct', importance: 'Low',
  })
  const { trial, project, decision, reviews } = await fixture(raw)
  const assembleWith = (p: Project) => assemble(trial, p, decision, [decision], reviews, username)
  const v1 = assembleWith(project)
  assert.match(v1.rows[0].issues.join(' '), /Deduct/)
  assert.ok(v1.warnings.length)
  decision.questions[0].criteria.unshift({
    id: 'penalty', text: 'Invents an extra visit.', importance: 'Low', scoring: 'Deduct', dimension: '',
  })
  assert.throws(() => assembleWith(project), /review/)
  t.after(() => setScoringVersion('1'))
  setScoringVersion('2')
  const release = assembleWith(project)
  assert.deepEqual(release.warnings, [])
  assert.deepEqual(release.rows[0].after.rubrics, raw.comparison.prompts[0].rubrics)
  assert.deepEqual(release.rows[2].after.rubrics[0].criteria.map((c) => c.scoring), ['Deduct', 'Add'])
  const standalone = assembleWith({ ...project, submissions: [] })
  assert.equal(await hashRelease(standalone.comparison),
    'f33d24d7e930acf3400ffc27c8acadaf1ff0f99ca01f76fe76e1a6a693f84739')
  assert.doesNotMatch(JSON.stringify(release.comparison), /Private|Do not send|Local notes|sectionId/)
  const saved = { ...record('two'), submittedAt: '2026-01-03T10:00:00Z',
    comparison: structuredClone(release.comparison) }
  assert.equal((await matchManual(release, saved)).count, 3)
  saved.comparison.prompts[0].rubrics[0].criteria[0].scoring = 'Add'
  await assert.rejects(matchManual(release, saved), /does not match/)
  raw.comparison.prompts[0].rubrics[0].criteria.pop()
  const invalid = await fixture(raw)
  assert.match(assembleWith(invalid.project).rows[0].issues.join(' '), /Missing Add/)
})

test('unresolved source items remain in a draft export and are flagged for review', async () => {
  const raw = record('one', 8)
  raw.comparison.prompts[3].question_type = 'derivation_required'
  raw.comparison.prompts[3].rubrics[0].dimension = 'Inputs used'
  raw.comparison.prompts[7].design_element = 'Others'
  const { trial, project, decision, reviews } = await fixture(raw)
  const release = assemble(trial, project, decision, [decision], reviews, username)
  assert.equal(release.comparison.prompts.length, 9)
  assert.ok(release.warnings.some((w) => w.includes('2 question')))
  assert.deepEqual(release.rows[3].issues, ['Missing Method', 'Missing Calculated value'])
  assert.deepEqual(release.rows[7].issues, ['Specify Others'])
})

test('stale or self approval, missing evidence and duplicate text cannot ship', async () => {
  const { trial, project, decision, reviews } = await fixture()
  const build = (d: Decision, r = reviews) => assemble(trial, project, d, [d], r, username)
  assert.throws(() => build({ ...decision, revision: 2 }), /review/)
  assert.throws(() => build(decision, [{ ...reviews[0], reviewer: 'FICTIONAL' }]), /review/)
  assert.throws(
    () => build({ ...decision, evidence: [{ sectionId: 'sap', quote: 'day 4' }] }),
    /evidence/,
  )
  assert.throws(
    () =>
      build({ ...decision, questions: [{ ...decision.questions[0], prompt: ' What is window 1?' }] }),
    /Duplicate/,
  )
})

test('review against an older baseline keeps that version intact and prevents uploading', async () => {
  const { trial, project, replacement, reviews } = await fixture()
  const latest = record('two')
  latest.submittedAt = '2026-01-03T09:00:00Z'
  project.submissions!.push(...(await parseProgress([latest])))
  const release = assemble(trial, project, replacement, [replacement], reviews, username)
  assert.equal(release.baseline?.version, 'one')
  assert.match(release.warnings.join(' '), /newer/)
  assert.equal(project.submissions?.length, 2)
})

test('manual receipt requires the same contributor, DOI, immutable version and complete content', async () => {
  const { trial, project, decision, reviews } = await fixture()
  const release = assemble(trial, project, decision, [decision], reviews, username)
  const raw = { ...record('two'), submittedAt: '2026-01-03T10:00:00Z', comparison: release.comparison }
  const receipt = await matchManual(release, raw)
  assert.equal(receipt.mode, 'manual')
  assert.equal(receipt.commit, undefined)
  assert.equal(receipt.count, 3)
  await assert.rejects(matchManual(release, { ...raw, username: 'other' }))
  await assert.rejects(matchManual(release, { ...raw, submittedAt }))
  await assert.rejects(matchManual(release, { ...raw, submissionId: 'submissions/other/two.json' }))
  await assert.rejects(matchManual(release, { ...raw, trial_id: 'other' }))
  await assert.rejects(matchManual(release, { ...record('one'), comparison: release.comparison }))
  await assert.rejects(matchManual(release, record('two')))
})

test('re-imported prior contributions stay in their original slots', async () => {
  const { trial, project, replacement, decision, reviews } = await fixture()
  const prior = { ...decision, questions: [project.submissions![0].questions[0].question] }
  const release = assemble(trial, project, replacement, [prior, replacement], reviews, username)
  assert.deepEqual(
    release.rows.map((r) => r.status),
    ['Unchanged', 'Revised'],
  )
  assert.deepEqual(release.warnings, [])
})
