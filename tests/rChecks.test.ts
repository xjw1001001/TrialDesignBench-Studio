import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { inspectR, rReviewRecord } from '../src/rChecks'

test('empty and comment-only derivations have no code', () => {
  assert.equal(inspectR('').hasCode, false)
  assert.equal(inspectR(' # no calculation\r\n# missing').hasCode, false)
  assert.equal(inspectR('42').hasCode, true)
  assert.deepEqual(inspectR('min(c(12, 18)) + 1').findings, [])
})

test('quoted examples, escapes and trailing comments do not become calls', () => {
  const sample = [
    '# system("comment")',
    'print("example \\"read.csv()\\" #") # rnorm(1)',
    "value <- 'source(file)'",
    'data <- readRDS("input.rds")',
  ].join('\r\n')
  const { findings } = inspectR(sample)
  assert.deepEqual(
    findings.map((x) => x.category),
    ['files'],
  )
  assert.deepEqual(findings[0].calls, [{ name: 'readRDS', line: 4 }])
})

test('reports namespaces, dependencies, external calls and dynamic evaluation with first lines', () => {
  const sample = [
    'library(survival)',
    'stats::median(x)',
    'utils::download.file(url, destfile)',
    '\x60system2\x60 ("example")',
    'system2("second")',
    'eval(parse(text = input))',
    'Sys.getenv("VARIABLE")',
  ].join('\n')
  const { findings } = inspectR(sample)
  assert.deepEqual(
    findings.map((x) => x.category),
    ['packages', 'network', 'process', 'dynamic', 'environment'],
  )
  assert.deepEqual(
    findings[0].calls.map((c) => c.name),
    ['library', 'stats::', 'utils::'],
  )
  assert.deepEqual(findings[2].calls, [{ name: 'system2', line: 4 }])
})

test('randomness remains flagged when a seed call appears', () => {
  assert.equal(inspectR('rnorm(2)').seedLine, null)
  const checked = inspectR('# fixture\nset.seed(19)\nx <- sample(1:4, 1)')
  assert.equal(checked.seedLine, 2)
  assert.equal(checked.findings[0].category, 'random')
})

test('the private artifact keeps literal code and explicitly records no execution', () => {
  const code = 'x <- "<script>"\nstop("review")'
  const record = JSON.parse(JSON.stringify(rReviewRecord(code, 'P-003')))
  assert.equal(record.executed, false)
  assert.equal(record.question, 'P-003')
  assert.equal(record.code, code)
  assert.ok(record.notice.includes('independent review'))
})
