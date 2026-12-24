// Every step must be addressable from a fresh link in either language.
const { checkPages, base, assert } = require('./pages_browser.cjs')

checkPages(async (page, lang, width) => {
  const counts = {
    create: 5,
    review: 5,
    question: 5,
    submit: 4,
    compare: 4,
    rfeedback: 5,
    skills: 4,
    ratings: 4,
  }
  const hub = base + 'workflows/?lang=' + lang
  await page.goto(hub)
  const content = page.locator('#guide-main')
  for (const [key, count] of Object.entries(counts)) {
    for (let n = 1; n <= count; n++) {
      const hash = '#' + key + '/' + n
      await page.goto(hub + hash)
      await page
        .locator('#guide-steps [aria-current=step][href^="' + hash + '"]')
        .waitFor({ state: 'attached' })
      assert.equal(await page.locator('#guide-steps a').count(), count)
      assert.equal(
        await page.locator('#chapters [aria-current=page]').getAttribute('href'),
        '#' + key + '/1',
      )
      assert.ok((await content.locator('h1').innerText()).trim())
      assert.ok((await content.locator('.lesson').innerText()).trim())
      assert.equal(await page.locator('html').getAttribute('lang'), lang === 'zh' ? 'zh-Hans' : 'en')
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        hash + ' overflow',
      )
      assert.equal(await page.locator('#site-header select').count(), 1)
    }
  }
  console.log('Verified 36 steps across eight guide chapters', lang, width)
})
