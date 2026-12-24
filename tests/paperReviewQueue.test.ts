import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { reviewQueue } from '../src/paper/reviewQueue'

test('trial decisions show unresolved items from each current paper only', async (t) => {
  const calls: string[] = []
  const project = 'fictional'
  const trial = 't 1'
  const failed = { grade: {}, marks: { c: { verdict: 'fail' } } }
  const results: Record<string, object> = {
    '/api/papers?project=fictional&trial=t+1': [
      { id: 'empty', paper: 'A', number: 2, count: 0 },
      { id: 'old', paper: 'A', number: 1, count: 1 },
      { id: 'current', paper: 'B', number: 2, count: 3 },
      { id: 'past', paper: 'B', number: 1, count: 2 },
      { id: 'other', paper: 'C', number: 1, count: 1 },
    ],
    '/api/papers/current': {
      edition: {
        project,
        trial,
        id: 'current',
        number: 2,
        created: '2026-01-01',
        items: ['q1', 'q2', 'q3'].map((id) => ({ id, prompt: id })),
      },
      reviews: { q1: failed, q2: { ...failed, decision: {} }, q3: {} },
    },
    '/api/papers/other': {
      edition: {
        project,
        trial,
        id: 'other',
        number: 1,
        created: '2026-01-02',
        items: [{ id: 'q4', prompt: 'Timing' }],
      },
      reviews: { q4: { grade: {}, finding: {} } },
    },
  }
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    return results[url] ? Response.json(results[url]) : new Response('', { status: 503 })
  })
  const queue = await reviewQueue(project, [trial, 'offline'], new AbortController().signal)
  assert.deepEqual(queue.failed, ['offline'])
  assert.deepEqual(
    queue.findings.map((f) => f.id),
    ['q4', 'q1'],
  )
  assert.equal(queue.findings[1].href, '#workflow?mode=paper&trial=t+1&edition=current&item=q1')
  assert.equal(calls.length, 4)
})

test('an aborted queue stops requesting study data', async (t) => {
  const signal = new AbortController()
  signal.abort()
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  await reviewQueue('fictional', ['trial'], signal.signal)
  assert.equal(fetch.mock.callCount(), 0)
})
