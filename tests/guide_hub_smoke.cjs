// Check the same tabs and destination hashes a reader sees from the public gallery.
const { checkPages, base, assert } = require('./pages_browser.cjs')

checkPages(async (page, lang, width) => {
  await page.goto(base)
  await page.locator('.study h2').waitFor()
  const choose = page.locator('#site-lang')
  const other = lang === 'zh' ? 'en' : 'zh'
  assert.equal(await choose.inputValue(), lang)
  const guide = page.locator('[data-site=guides]')
  await guide.click()
  await page.locator('.home-path').first().waitFor()
  assert.equal(await page.locator('#chapters a').count(), 8)
  assert.equal(await page.locator('.home-task').count(), 6)
  await choose.selectOption(other)
  await page.locator('.home-path.review').click()
  await page.locator('.qid').first().waitFor()
  assert.equal(await page.locator('.qid').count(), 8)
  await page.locator('.qid[href$="P-007"]').first().click()
  await page.locator('article.selected').waitFor()
  assert.equal(await choose.inputValue(), other)
  await guide.click()
  await page.waitForURL(base + 'workflows/?lang=' + other + '#review/1')
  const menu = page.locator('#guide-index .nav-toggle')
  const toc = page.locator('#guide-toc .nav-toggle')
  if (width <= 760) {
    await menu.click()
    await page.keyboard.press('Escape')
    assert.equal(await menu.getAttribute('aria-expanded'), 'false')
    await menu.click()
  }
  await page.locator('#chapters a[href="#create/1"]').click()
  if (width <= 1060) await toc.click()
  await page.locator('#guide-steps a[href="#create/3"]').click()
  await page.locator('[data-act=add]').click()
  await choose.selectOption(lang)
  assert.match(await page.locator('.lesson').innerText(), /5 → 6/)
  await page.locator('[data-site=gallery]').click()
  await page.waitForURL(base + '?lang=' + lang + '#rationale-302/P-007')
  await guide.click()
  await page.waitForURL(base + 'workflows/?lang=' + lang + '#create/3')
  assert.match(await page.locator('.lesson').innerText(), /5 → 6/)
  await page.locator('.crumbs a').click()
  await page.locator('.home-path').first().waitFor()

  const legacy = [
    ['study/' + lang + '.html#review/4/rewrite', 'review/4/rewrite'],
    ['study/' + lang + '.html#create/2', 'create/2'],
    ['workflows/' + lang + '.html#review/3', 'question/3'],
    ['workflows/' + lang + '.html#contribute/4', 'submit/4'],
    ['workflows/' + lang + '.html#solver/6', 'skills/4'],
    ['tutorial/?lang=' + lang + '#critic/2', 'question/3/critic/2'],
    ['tutorial/?lang=' + lang + '#ratings/4', 'ratings/4'],
  ]
  for (const [from, hash] of legacy) {
    await page.goto(base + from)
    await page.waitForURL(base + 'workflows/?lang=' + lang + '#' + hash)
    await page.locator('#guide-main h1').waitFor()
    assert.equal(await choose.inputValue(), lang)
  }
  console.log(
    'Verified gallery and guide navigation, language, session choices and legacy links',
    lang,
    width,
  )
})
