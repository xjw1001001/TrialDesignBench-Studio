import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  latestEdition,
  latestPaperUrl,
  paperUrl,
  recentStudyIds,
  studyTab,
  studyTabUrl,
} from '../src/paper/navigation'
import type { Version } from '../src/paper/types'

function version(paper: string, number: number, day: string, count = 1): Version {
  return {
    id: paper + '-' + number,
    paper,
    number,
    created: '2026-11-' + day + 'T12:15:00+00:00',
    count,
    owner: 'Fictional author',
    note: '',
    parent: number === 1 ? null : paper + '-' + (number - 1),
  }
}

test('the newest whole paper wins across papers regardless of local version or question count', () => {
  const old = version('previous-paper', 9, '03', 13)
  const next = version('new-paper', 1, '04', 8)
  assert.equal(latestEdition([old, next]), next)
  assert.equal(latestEdition([next, old]), next)
  assert.equal(latestEdition([]), undefined)
  assert.equal(latestEdition([next, version('new-paper', 2, '04', 8)])?.number, 2)
})

test('a later single-question regrade and empty draft leave the latest complete paper selected', () => {
  const original = version('exam', 1, '01', 8)
  const question = version('review', 1, '02')
  const merged = version('exam', 2, '03', 8)
  const regrade = version('review', 2, '04')
  const draft = version('draft', 1, '05', 0)
  assert.equal(latestEdition([question, original]), original)
  const editions = [original, question, merged, regrade, draft]
  assert.equal(latestEdition(editions), merged)
  assert.equal(latestEdition(editions.reverse()), merged)
})

test('a paper reduced to one question never resurrects an older full edition', () => {
  const other = version('other', 1, '01', 6)
  const original = version('exam', 1, '02', 8)
  const reduced = version('exam', 2, '03', 1)
  const cleared = version('exam', 3, '04', 0)
  const draft = version('draft', 1, '05', 0)
  assert.equal(latestEdition([reduced, original, other]), other)
  assert.equal(latestEdition([original, reduced, draft]), reduced)
  assert.equal(latestEdition([cleared, original, reduced]), cleared)
  assert.equal(latestEdition([cleared, draft]), draft)
})

test('study shortcuts are distinct from exact historical links and the study chooser', () => {
  const name = 'trial + / ? 3'
  const read = (s: string) => new URLSearchParams(s.split('?')[1])
  assert.equal(read(latestPaperUrl(name)).get('trial'), name)
  assert.equal(read(latestPaperUrl(name)).get('latest'), '1')
  assert.equal(read(paperUrl(name, 'v1')).get('edition'), 'v1')
  assert.equal(read(paperUrl(name, 'v1')).has('latest'), false)
  assert.equal(read(paperUrl(name)).has('latest'), false)
  for (const index of [0, 1, 2]) {
    const tab = read(studyTabUrl(name, 'set-2', index))
    assert.equal(tab.get('trial'), name)
    assert.equal(tab.get('edition'), 'set-2')
    assert.equal(studyTab(tab), index)
  }
  assert.equal(studyTab(read(latestPaperUrl(name))), 0)
  assert.equal(studyTab(read(paperUrl(name, 'v1') + '&item=L-001')), 1)
})

test('recent studies stay project-local and unique, with the open study always visible', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  assert.deepEqual(recentStudyIds(ids, ['x', 'd', 'e', 'd'], ['x', 'a', 'c'], 'f'), ['f', 'd', 'e', 'a', 'c'])
  assert.deepEqual(recentStudyIds([], ['a'], ['b'], 'a'), [])
  assert.deepEqual(recentStudyIds(['a', 'b'], [], ['b']), ['b', 'a'])
})
