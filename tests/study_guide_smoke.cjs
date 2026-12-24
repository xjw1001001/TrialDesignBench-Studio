const { checkPages, base, assert } = require('./pages_browser.cjs')

checkPages(async (page, lang, width) => {
  const other = lang === 'zh' ? 'en' : 'zh'
  const setLang = (locale) => page.selectOption('#site-lang', locale)
  const go = (hash) => page.goto(base + 'workflows/?lang=' + lang + '#' + hash)
  const visit = async (hash) => {
    await page.waitForURL((url) => url.hash === '#' + hash)
    await page
      .locator('#guide-steps [aria-current=step][href^="#' + hash + '"]')
      .waitFor({ state: 'attached' })
  }
  const action = (name) => page.locator('[data-act=' + name + ']')
  const next = () => page.locator('[data-next]').click()
  const lesson = page.locator('.lesson')
  await go('create/1')
  await page.locator('.st-targets summary').click()
  const targets = page.locator('[data-quota]')
  assert.deepEqual(await targets.evaluateAll((nodes) => nodes.map((x) => x.value)), [
    '1',
    '1',
    '1',
    '1',
    '1',
  ])
  await targets.last().selectOption('4')
  await setLang(other)
  assert.equal(await targets.last().inputValue(), '4')
  assert.match(await page.locator('output').innerText(), /8.*2.*6/)
  await action('one').click()
  await next()
  await visit('create/2')
  assert.equal(await lesson.locator('.tag').count(), 5)
  await next()
  await visit('create/3')
  await action('add').click()
  await setLang(lang)
  assert.match(await lesson.innerText(), /5 → 6/)
  await next()
  await visit('create/4')
  assert.equal(await lesson.locator('.tag').count(), 0)
  await next()
  assert.equal(await lesson.locator('.tag').count(), 3)
  await next()
  await visit('create/5')
  await next()
  assert.equal(await action('freeze').getAttribute('aria-pressed'), 'true')
  await next()
  await page.locator('.home-path.review').click()
  await visit('review/1')
  assert.equal(await lesson.locator('.qid').count(), 8)
  await next()
  await visit('review/2')
  await action('unasked').click()
  assert.equal(await lesson.locator('.row').count(), 1)
  await action('gap').click()
  await setLang(other)
  assert.equal(await action('gap').getAttribute('aria-pressed'), 'true')
  await next()
  await visit('review/3')
  assert.equal(await lesson.locator('.tag').count(), 0)
  await next()
  assert.equal(await lesson.locator('.tag').count(), 4)
  await next()
  await visit('review/4')
  await next()
  await visit('review/5')
  assert.match(await lesson.innerText(), /3 \/ 4/)
  await page.locator('.back').click()
  await action('rewrite').click()
  await setLang(lang)
  await visit('review/4/rewrite')
  await next()
  await visit('review/5/rewrite')
  await page.reload()
  assert.deepEqual(await lesson.locator('.scores b').allTextContents(), ['4 / 4', '4 / 4'])
  await next()
  await page.locator('.home-path').first().waitFor()
  console.log(
    'Verified VISIT-01 targets, coverage, grading, both P-007 branches and finish paths',
    lang,
    width,
  )
})
