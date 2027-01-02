/* Run against a temporary loopback server, with three separate browser contexts. */
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { mkdtempSync, rmSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { chromium } = require('playwright')
const { createInterface } = require('node:readline')

async function run(publicExamples) {
  const dir = mkdtempSync(path.join(tmpdir(), 'studio-jc-'))
  const server = spawn(
    process.env.STUDIO_PYTHON || 'python',
    [
      '-B',
      '-c',
      [
        'import socket,sys,threading,uvicorn',
        'from backend.app import app,data_dir,WorkspaceStore',
        'from scripts.dev import synthetic_workspace',
        publicExamples
          ? ''
          : 'WorkspaceStore(data_dir()/"studio.sqlite3",synthetic_workspace).read()',
        's=socket.socket()',
        's.bind(("127.0.0.1",0))',
        's.listen()',
        'print(s.getsockname()[1],flush=True)',
        'server=uvicorn.Server(uvicorn.Config(app,log_level="error"))',
        'def stop_on_eof():',
        '    sys.stdin.buffer.read()',
        '    server.should_exit=True',
        'threading.Thread(target=stop_on_eof,daemon=True).start()',
        'server.run(sockets=[s])',
      ].join('\n'),
    ],
    {
      env: { ...process.env, STUDIO_DATA_DIR: dir },
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  )
  let browser
  try {
    const lines = createInterface({ input: server.stdout })
    const port = await Promise.race([
      once(lines, 'line').then(([n]) => Number(n)),
      once(server, 'exit').then(() => {
        throw Error('Temporary server exited')
      }),
    ])
    assert(port)
    const origin = 'http://127.0.0.1:' + port
    const chrome =
      process.env.STUDIO_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    browser = await chromium.launch({
      headless: true,
      channel: process.env.STUDIO_BROWSER_CHANNEL,
      executablePath: !process.env.STUDIO_BROWSER_CHANNEL && existsSync(chrome) ? chrome : undefined,
    })
    const failures = []
    async function page(width) {
      const p = await browser.newPage({ viewport: { width, height: 900 } })
      p.setDefaultTimeout(6500)
      p.on('pageerror', (e) => failures.push(e.message))
      p.on('request', (r) => {
        const url = new URL(r.url())
        if (
          url.origin !== origin ||
          (url.pathname.startsWith('/api/') &&
            !(url.pathname === '/api/scoring-policy' && r.method() === 'GET') &&
            !url.pathname.startsWith('/api/judge-calibration/'))
        )
          failures.push(url.pathname)
      })
      return p
    }
    const owner = await page(1300)
    const a = await page(1280)
    const b = await page(390)
    const button = (p, name) => p.getByRole('button', { name })
    async function capture(p, name) {
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        name + ' overflows viewport',
      )
      if (process.env.STUDIO_CAPTURE)
        await p.screenshot({ path: path.join(process.env.STUDIO_CAPTURE, name + '.png') })
    }
    if (publicExamples) {
      await require('./rationale_variants.cjs')(browser, origin, capture)
      return
    }
    const legacy = await page(920)
    const calls = []
    legacy.on('request', (request) => {
      const url = new URL(request.url())
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname)
    })
    await legacy.route('**/api/scoring-policy', (route) => route.fulfill({
      json: { scoringVersion: '1', schemaVersion: '1', packageVersion: '1.7.3' },
    }))
    await legacy.goto(origin + '/judge-calibration#fixture')
    await legacy.getByRole('alert').filter({ hasText: '1.8.0' }).waitFor()
    assert.deepEqual(calls, ['/api/scoring-policy'])
    await legacy.close()
    await require('./judge_development.cjs')(browser, origin, capture)
    await owner.goto(origin + '/judge-calibration')
    await owner.getByLabel('Author ID').fill('fixture-owner')
    await owner.getByLabel('Reviewer 1 ID').fill('fixture-one')
    await owner.getByLabel('Reviewer 2 ID').fill('fixture-two')
    await owner.getByRole('checkbox').check()
    await capture(owner, 'develop')
    await button(owner, 'Freeze 6 answers').click()
    const links = await Promise.all(
      [1, 2].map((i) => owner.getByLabel('Private link ' + i).inputValue()),
    )
    await Promise.all([a.goto(links[0]), b.goto(links[1])])
    for (const [i, p] of [a, b].entries()) {
      await p.getByText('Independent assessment').waitFor()
      assert.doesNotMatch(
        await p.locator('body').innerText(),
        /fixture-owner|Equal weighting in prose|Reference answer|Author notes/,
      )
      await capture(p, i ? 'mobile' : 'independent')
      for (let j = 0; j < 6; j++) {
        const original = await p.locator('h1').innerText()
        const answer = await p.locator('.jc-answer').innerText()
        const values = [
          false,
          /mean\(x \/ n\)|equal weights/.test(answer),
          !i && answer.includes('20.3%'),
          answer.includes('imputed'),
        ]
        for (let k = 0; k < 4; k++) {
          const rule = p.locator('.jc-rule').nth(k)
          await rule.locator('[data-mark="' + (values[k] ? 'fail' : 'pass') + '"]').click()
          await rule.getByRole('textbox').fill('Simulated rationale ' + k)
        }
        if (!j) {
          await button(p, 'Save privately').click()
          await p.getByText('Private draft saved.').waitFor()
          await p.reload()
          assert.equal(await p.getByLabel('Reason 1').inputValue(), 'Simulated rationale 0')
        }
        await p.getByRole('checkbox').check()
        await button(p, 'Lock case').click()
        await p.getByText(original, { exact: true }).waitFor({ state: 'hidden' })
      }
      if (!i) assert.equal(await p.getByText('Reconcile the evidence').count(), 0)
    }
    await button(owner, 'Refresh').click()
    await owner.getByLabel('Agreed verdict').selectOption('fail')
    await owner.getByPlaceholder('Agreed rationale and source').fill('85 / 420 rounds to 20.2%.')
    await button(owner, 'Record resolution').click()
    await owner.getByText('Release signatures · 0 / 2').waitFor()
    assert(await button(owner, 'Export calibration ZIP').isDisabled())
    for (const [i, p] of [a, b].entries()) {
      await p.reload()
      await p.getByRole('checkbox').check()
      await button(p, 'Sign edition').click()
      await p.getByText('Release signatures · ' + (i + 1) + ' / 2').waitFor()
    }
    await button(owner, 'Refresh').click()
    await owner.getByText('Release signatures · 2 / 2').waitFor()
    const [download] = await Promise.all([
      owner.waitForEvent('download'),
      button(owner, 'Export calibration ZIP').click(),
    ])
    assert.equal(await download.failure(), null)
    assert.match(download.suggestedFilename(), /^calibration-.*\.zip$/)
    const python = process.env.STUDIO_PYTHON || 'python'
    const zip = path.join(dir, 'release.zip')
    const set = path.join(dir, 'set')
    const out = path.join(dir, 'report')
    await download.saveAs(zip)
    execFileSync(python, ['-m', 'zipfile', '-e', zip, set], { windowsHide: true })
    execFileSync(
      python,
      [
        '-c',
        'from trialdesignbench.cli.main import main; main()',
        'calibrate',
        set,
        '--judge',
        'fake',
        '--fake-verdict',
        'pass',
        '--repeats',
        '3',
        '--out',
        out,
      ],
      { windowsHide: true, stdio: 'pipe' },
    )
    const upload = owner.getByLabel('Calibration report')
    await upload.setInputFiles({
      name: 'duplicate.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"labels":{"id":"pass","id":"fail"}}'),
    })
    await owner.getByText('Duplicate JSON field.').waitFor()
    await upload.setInputFiles(path.join(out, 'calibration.json'))
    await owner.getByText('FakeJudge · simulation only').waitFor()
    await owner.getByText('60 / 72', { exact: true }).waitFor()
    await owner.getByText('4 labels with differences or errors').click()
    await owner.getByText('Signed fail — 85 / 420 rounds to 20.2%.').waitFor()
    assert.deepEqual(failures, [])
    console.log(
      'PASS: 3 contexts, mobile, resumed drafts, 12 locks, disagreement, two signatures, ZIP, upstream FakeJudge, report preview.',
    )
  } finally {
    if (browser) await browser.close()
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.stdin.end()
      await exited
    }
    rmSync(dir, { recursive: true, force: true })
  }
}
run(true)
  .then(() => run(false))
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
