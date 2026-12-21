import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { parseProgress } from '../src/intakeProgress'

function submission(day = '01') {
  const version = 'v' + day
  return {
    submissionId: 'submissions/visit__author/' + version + '.json',
    version,
    submittedAt: '2026-01-' + day + 'T10:00:00.123456+00:00',
    trial_id: 'VISIT',
    username: 'author',
    comparison: {
      username: 'author',
      trial_id: 'visit',
      prompts: [
        {
          id: 'P-001',
          question_type: 'extraction_only',
          question: 'Is day 30 included? α',
          design_element: 'Interim analyses',
          design_element_other: '',
          rubrics: [
            {
              artifact: 'output.json',
              dimension: '',
              criteria: [
                {
                  criterion: 'States that day 30 is included.',
                  importance: 'High',
                  scoring: 'Add',
                },
              ],
            },
          ],
        },
      ],
    },
  }
}

const overall = {
  submissionId: submission().submissionId,
  reviewer: 'Reviewer',
  status: 'needs_fix',
  note: 'Check the upper boundary.',
  at: '2026-01-01T12:01:00Z',
  question_id: '',
}
const specific = {
  ...overall,
  question_id: 'P-001',
  status: 'reviewed',
  // Generated with HF lib/schema.py semantics, including spaces and unescaped Unicode.
  question_hash: '37bfa7feb67f736145dc0d721ef7be89f1003193',
}

test('joins reviews to exact versions and question IDs, without mutating original records', async () => {
  const older = submission()
  const newer = submission('02')
  newer.comparison.prompts[0].rubrics[0].criteria[0].importance = 'Medium'
  const records = [
    [specific, overall],
    {
      submissions: [newer, older],
      reviews: [
        { ...specific, submissionId: newer.submissionId, at: '2026-01-02T13:00:00Z' },
        { ...overall, status: 'pending', at: '2026-01-01T12:00:00Z' },
      ],
    },
  ]
  const before = structuredClone(records)
  const versions = await parseProgress(records)
  assert.deepEqual(records, before)
  assert.equal(versions.length, 2)
  const [first, last] = versions
  assert.deepEqual(first.raw, older)
  assert.equal(first.trialId, 'VISIT')
  assert.equal(first.author, 'author')
  assert.equal(first.version, 'v01')
  assert.equal(first.submittedAt, older.submittedAt)
  assert.equal(first.questions[0].id, 'P-001')
  assert.equal(first.questions[0].reviews[0].stale, false)
  assert.deepEqual(first.questions[0].reviews[0].raw, specific)
  assert.deepEqual(
    first.reviews.map((r) => r.status),
    ['pending', 'needs_fix'],
  )
  assert.equal(last.reviews.length, 0)
  assert.equal(last.questions[0].reviews[0].stale, true)
  assert.notEqual(first.questions[0].question.id, last.questions[0].question.id)
  assert.notEqual(first.hash, last.hash)
})

test('IDs are stable across JSON key order, unique by version and preserve Deduct criteria', async () => {
  const record = submission()
  const prompt = record.comparison.prompts[0]
  prompt.rubrics[0].criteria.push({
    criterion: 'Contradicts the stated boundary.',
    importance: 'Low',
    scoring: 'Deduct',
  })
  record.comparison.prompts.push({ ...prompt, id: 'P-002' })
  const reversed = Object.fromEntries(Object.entries(record).reverse())
  const entries = await parseProgress([record, reversed])
  assert.equal(entries.length, 1)
  const [result] = entries
  assert.match(result.hash, /^[a-f0-9]{64}$/)
  assert.deepEqual(entries, await parseProgress([record]))
  const questions = result.questions.map((e) => e.question)
  assert.equal(new Set(questions.map((q) => q.id)).size, 2)
  assert.equal(new Set(questions.flatMap((q) => q.criteria.map((c) => c.id))).size, 4)
  assert.equal(questions[0].criteria[1].scoring, 'Deduct')
})

test('invalid identities, ambiguous records and unsupported rubric artifacts block the import', async () => {
  const base = submission()
  const prompt = base.comparison.prompts[0]
  const comparison = base.comparison
  await assert.rejects(parseProgress([]), /submission/)
  await assert.rejects(parseProgress([{ ...base, submittedAt: 'not a date' }]), /timestamp/)
  await assert.rejects(parseProgress([{ ...base, trial_id: 'unrelated' }]), /trial identifiers/)
  await assert.rejects(parseProgress([{ ...base, username: 'other' }]), /usernames/)
  await assert.rejects(parseProgress([{ ...base, version: 'v02' }]), /version/)
  await assert.rejects(
    parseProgress([{ ...base, comparison: { ...comparison, prompts: [prompt, prompt] } }]),
    /Duplicate question ID/,
  )
  await assert.rejects(
    parseProgress([base, { ...base, submittedAt: overall.at }]),
    /Conflicting content/,
  )
  prompt.rubrics[0].artifact = 'output.R'
  await assert.rejects(parseProgress([base]), /output.json/)
})

test('unknown or mismatched reviews are never skipped or attached to another revision', async () => {
  await assert.rejects(parseProgress([submission('02'), specific]), /matching submission/)
  await assert.rejects(parseProgress([submission(), { ...specific, trial_id: 'another' }]), /trial/)
  await assert.rejects(
    parseProgress([submission(), { ...specific, username: 'another' }]),
    /author/,
  )
  await assert.rejects(parseProgress([{ ...submission(), ...specific }]), /separate records/)
  await assert.rejects(
    parseProgress([submission(), { ...specific, question_id: 'p-001' }]),
    /matching question/,
  )
  await assert.rejects(
    parseProgress([submission(), { ...specific, question_hash: 'wrong' }]),
    /question hash/,
  )
  await assert.rejects(parseProgress([submission(), { ...specific, version: 'v02' }]), /version/)
  await assert.rejects(parseProgress([submission(), { ...overall, status: 'approved' }]), /status/)
  await assert.rejects(parseProgress([submission(), { ...overall, at: 'broken' }]), /timestamp/)
  await assert.rejects(
    parseProgress([submission(), { ...overall, at: '2026-02-30T01:23:45Z' }]),
    /timestamp/,
  )
  await assert.rejects(
    parseProgress([submission(), { ...overall, question_id: 42 }]),
    /question_id/,
  )
  await assert.rejects(parseProgress([submission(), { runId: 'run' }]), /submissionId/)
})
