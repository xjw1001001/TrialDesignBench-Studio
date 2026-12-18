import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { dapaHF, fillInfo, lookupTrial, publicID, registryMatches } from '../src/trialLookup'

test('DAPA-HF example works offline for an NCT number, ClinicalTrials.gov link or DOI', async () => {
  for (const input of [
    'NCT03036124',
    'https://clinicaltrials.gov/study/NCT03036124?tab=results#publications',
    'https://www.clinicaltrials.gov/ct2/show/nct03036124',
    '10.1056/NEJMoa1911303',
    'https://doi.org/10.1056/nejmoa1911303',
  ]) {
    const { matches } = await lookupTrial(input)
    assert.deepEqual(matches, [dapaHF])
    assert.equal(matches[0].info.phase, 'Phase III')
    assert.equal(
      matches[0].documents[0].url,
      'https://cdn.clinicaltrials.gov/large-docs/24/NCT03036124/SAP_001.pdf',
    )
  }
})

test('only a public identifier is sent to the registry', () => {
  for (const invalid of [
    'https://example.org/study/NCT03036124',
    'A note on NCT03036124',
    'https://clinicaltrials.gov/ct2/show/NCT03036124/other',
    '10.1234/doi with private notes',
    'NCT123',
  ])
    assert.equal(publicID(invalid), '')
  assert.equal(publicID('doi: 10.1234/xyz-777'), '10.1234/xyz-777')
})

test('fill empty fields never replaces a user value or mutates the example', () => {
  const existing = { name: ' Another study ', title: '', phase: 'Other', doi: '10.1234/abcd' }
  assert.deepEqual(fillInfo(existing, dapaHF.info), { ...existing, title: dapaHF.info.title })
  assert.equal(existing.title, '')
  assert.equal(dapaHF.info.name, 'DAPA-HF')
})

function study(nctId: string, type: string) {
  return {
    protocolSection: {
      identificationModule: { nctId, briefTitle: 'Example' },
      designModule: { phases: ['PHASE2'] },
      referencesModule: {
        references: [{ type, citation: 'Study results. doi: 10.1234/XYZ. Epub 2020.' }],
      },
    },
    documentSection: {
      largeDocumentModule: {
        largeDocs: [
          { hasProtocol: true, hasSap: true, date: '2020-01-01', filename: 'Prot_SAP_007.pdf' },
          { hasProtocol: true, filename: '../other.pdf' },
          { filename: 'ICF.pdf' },
        ],
      },
    },
  }
}

test('DOI candidates preserve multiple matches, excluding unrelated background citations', () => {
  const matches = registryMatches(
    [
      study('NCT01234567', 'BACKGROUND'),
      study('NCT12345678', 'DERIVED'),
      study('NCT23456789', 'RESULT'),
    ],
    '10.1234/xyz',
  )
  assert.deepEqual(
    matches.map((m) => m.nct),
    ['NCT12345678', 'NCT23456789'],
  )
  assert.equal(matches[0].info.doi, '10.1234/XYZ')
  assert.equal(matches[0].info.phase, 'Phase II')
  assert.deepEqual(matches[0].documents, [
    {
      name: 'Prot_SAP_007.pdf',
      label: 'Protocol + SAP',
      date: '2020-01-01',
      url: 'https://cdn.clinicaltrials.gov/large-docs/78/NCT12345678/Prot_SAP_007.pdf',
    },
  ])
})

test('NCT lookup lists related papers without guessing the primary publication', () => {
  const [match] = registryMatches([study('NCT12345678', 'DERIVED')], 'NCT12345678')
  assert.equal(match.info.doi, '')
  assert.equal(match.publications[0].doi, '10.1234/XYZ')
})

test('lookup requests use the public identifier only and keep study candidates separate', async (t) => {
  const urls: URL[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    urls.push(url)
    assert.equal(url.origin, 'https://clinicaltrials.gov')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
    const record = study('NCT12345678', 'RESULT')
    return Response.json(
      url.pathname.endsWith('NCT12345678')
        ? record
        : {
            studies: [record, study('NCT23456789', 'DERIVED')],
            nextPageToken: 'example',
          },
    )
  })
  await assert.rejects(lookupTrial('private notes'))
  await lookupTrial('NCT03036124')
  assert.equal(urls.length, 0)
  const direct = await lookupTrial('https://clinicaltrials.gov/study/NCT12345678?other=test')
  assert.equal(direct.matches[0].nct, 'NCT12345678')
  assert.equal(urls[0].pathname, '/api/v2/studies/NCT12345678')
  assert.equal(urls[0].searchParams.has('other'), false)
  const doi = await lookupTrial('10.1234/xyz')
  assert.equal(doi.matches.length, 2)
  assert.equal(doi.truncated, true)
  assert.equal(urls[1].searchParams.get('query.term'), 'AREA[ReferenceCitation]"10.1234/xyz"')
})
