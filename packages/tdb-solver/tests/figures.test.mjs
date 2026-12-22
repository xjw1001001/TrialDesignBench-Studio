import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSolver, publicQuestion } from '../index.js'
import { figureLength, figureTexts, withFigureText, withoutFigureText } from '../figures.js'

const model = 'synthetic'
const question = publicQuestion('Which station receives the violet route?', {
  kind: 'extraction_only',
})
const plan = { requirements: 'Identify the station.', search_terms: 'violet route' }
const confirm = () => true
const reviewed = 'Figure 2. Violet route\r\nNorth -> South [0.60]'

test('Reviewed text preserves blank physical pages and exact PDF text-layer matches', () => {
  const pages = [' Intro\n', '', '  Third page. ']
  const next = withFigureText(pages, [
    { page: 2, text: reviewed },
    { page: 3, text: 'Square' },
  ])
  assert.deepEqual(pages, [' Intro\n', '', '  Third page. '])
  assert.deepEqual(withoutFigureText(next), pages)
  assert.deepEqual(figureTexts(next), [
    { page: 2, text: reviewed.replace('\r\n', '\n') },
    { page: 3, text: 'Square' },
  ])
  assert.deepEqual(figureTexts(pages), [])
  assert.equal(next[0], pages[0])
  assert.match(next[1], /Violet route\nNorth -> South/)
  assert.equal(figureLength(next[1], 2), next[1].length)
  assert.equal(figureLength(next[1], 1), 0)
  assert.equal(figureLength(next[1].slice(0, -1), 2), 0)
  for (const page of [0, 4, 1.5, '1', null]) {
    assert.throws(() => withFigureText(pages, [{ page, text: reviewed }]))
  }
  for (const text of [' ', '\x00', 'x'.repeat(4801), next[1], '[End of figure transcript]']) {
    assert.throws(() => withFigureText(pages, [{ page: 2, text }]))
  }
  const entry = { page: 2, text: reviewed }
  assert.throws(() => withFigureText(pages, [entry, entry]))
  assert.throws(() => withFigureText(next, [entry]))
  assert.throws(() => withFigureText(['x'.repeat(4_000_000)], [{ ...entry, page: 1 }]))
})

test('Review changes the checkpoint binding and makes the graph discoverable in a late page', async () => {
  const original = Array(75).fill('Other section. '.repeat(80))
  const pages = withFigureText(original, [{ page: 74, text: reviewed }])
  const s = await createSolver({ pages, question }, { model })
  assert.doesNotMatch(s.preview().content, /South/)
  const checkpoint = await s.advance(() => ({ value: plan }), confirm)
  await assert.rejects(createSolver({ pages: original, question }, { model, checkpoint }))
  const resumed = await createSolver({ pages, question }, { model, checkpoint })
  assert.deepEqual(resumed.preview(), s.preview())
  assert.equal(JSON.parse(s.preview().content).source[0].page, 74)
  assert.match(s.preview().content, /North -> South/)
  await s.advance(() => ({ value: { facts: 'South', pages: '74', gaps: 'none' } }), confirm)
  assert.match(s.preview().content, /North -> South/)
})

test('A reduced source budget never cuts an arrow list in half', async () => {
  const pages = withFigureText(
    ['a'.repeat(6400), 'b'.repeat(6400), '', 'Further text'],
    [{ page: 3, text: 'Violet route\n' + 'North -> South [0.60]\n'.repeat(75) }],
  )
  const s = await createSolver({ pages, question }, { model })
  await s.advance(() => ({ value: plan }), confirm)
  assert.equal(JSON.parse(s.preview().content).source[0].text, pages[2])
  await s.advance(() => ({ value: { facts: 'Other', pages: '1,2', gaps: 'none' } }), confirm)
  const { source } = JSON.parse(s.preview().content)
  assert.deepEqual(
    source.map((p) => p.page),
    [1, 2, 4],
  )
  assert.doesNotMatch(s.preview().content, /reviewed figure/)
})
