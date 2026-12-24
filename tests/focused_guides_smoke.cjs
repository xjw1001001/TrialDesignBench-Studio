const { checkPages, base: site, assert, live } = require('./pages_browser.cjs')

checkPages(async (page, lang, width) => {
  const main = page.locator('#guide-main')
  const choice = (name, value) => main.locator(`[data-fx="${name}"][data-value="${value}"]`)
  const choose = async (name, value) => {
    await choice(name, value).click()
    assert.equal(await choice(name, value).getAttribute('aria-pressed'), 'true')
  }
  const layout = async (id) => {
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(extra <= 1, id + ' overflow at width ' + width + ' by ' + extra)
  }
  const button = main.locator('button[data-next]')
  const expectScores = async (values) => {
    const shown = await main.locator('.fx-scores b').allInnerTexts()
    assert.deepEqual(
      shown.map((s) => s.slice(1).trim()),
      values,
    )
  }
  async function critic() {
    const expected = [
      [
        ['8/8', '8/8'],
        ['10/10', '8/10'],
      ],
      [
        ['6/8', '8/8'],
        ['6/6', '6/6'],
      ],
      [
        ['17/17', '17/17'],
        ['20/20', '17/20'],
      ],
    ]
    for (const [index, [before, after]] of expected.entries()) {
      await choose('criticCase', index + 1)
      assert.equal(new URL(page.url()).hash, '#question/3/critic/' + (index + 1))
      assert.equal(await main.locator('.fx-scores').count(), 0)
      await choose('vote' + index, 1)
      await expectScores(before)
      await choose('mode' + index, 1)
      await expectScores(after)
      const detail = main.locator('details').filter({ has: page.locator('table') })
      await detail.locator('summary').click()
      await layout('critic example ' + (index + 1))
      await detail.locator('summary').click()
    }
    await page.selectOption('#site-lang', lang === 'zh' ? 'en' : 'zh')
    await expectScores(expected[2][1])
    await page.selectOption('#site-lang', lang)
    await page.reload()
    await main.locator('.fx-scores').waitFor()
    await expectScores(expected[2][1])
  }
  const choices = {
    question: [['task', 2], ['evidence', 1], null, ['draft', 1, '2/4'], ['qa', 1]],
    submit: [
      ['scope', 1],
      ['approval', 2, '3 / 3'],
      ['bundle', 2],
      ['receipt', 2, 'uploaded'],
    ],
    skills: [
      ['model', 1],
      ['pair', 2, '3/4'],
      ['solver', 1, 'Try a protocol and question'],
      ['retest', 1],
    ],
    ratings: [
      ['workshop', 1, '8767/#feedback'],
      ['mark', 1, '100%'],
      ['issue', 1],
      ['metric', 1, '87.5%'],
    ],
  }
  for (const [id, samples] of Object.entries(choices)) {
    await page.goto(site + 'workflows/?lang=' + lang + '#' + id + '/1')
    await main.locator('.fx-content').waitFor()
    assert.equal(await page.locator('#guide-steps a').count(), samples.length)
    for (const [index, sample] of samples.entries()) {
      const hash = '#' + id + '/' + (index + 1)
      await page.waitForURL((url) => url.hash === hash)
      await page
        .locator(`#guide-steps a[aria-current="step"][href^="${hash}"]`)
        .waitFor({ state: 'attached' })
      assert.equal(await page.locator('html').getAttribute('lang'), lang === 'zh' ? 'zh-Hans' : 'en')
      if (sample) {
        const [key, value, text] = sample
        await choose(key, value)
        if (text) assert.ok((await main.innerText()).includes(text), hash + ' missing ' + text)
        if (key === 'receipt') {
          await choose('receipt', 1)
          assert.match(await main.innerText(), /manual/)
        }
        if (key === 'mark') {
          await choose('mark', 0)
          assert.match(await main.innerText(), /87.5%/)
        }
      } else {
        await critic()
      }
      await layout(hash)
      await button.click()
    }
    await page.waitForURL((url) => url.hash === '#guides')
  }

  console.log(
    lang,
    width,
    'verified 17 focused steps and three rubric comparisons',
    live ? 'live' : 'offline',
  )
})
