;(() => {
  const zh = document.documentElement.lang.startsWith('zh')
  const t = (en, cn) => (zh ? cn : en)
  const guide = document.getElementById('guide')
  const icons = {
    set: 'M12 3 2 8l10 5 10-5-10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
    propose: 'm14 6 4 4M4 20l4-1L21 6l-4-4L4 15Zm0-14h6M4 10h2m8 10h6',
    review: 'M16 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6M8 12l3 3L21 4',
    contribute: 'M4 15v5h16v-5m-8 0V3m-5 5 5-5 5 5',
    draft: 'M5 3h10l4 4v14H5zM14 3v5h5m-9 2 5 3-5 3z',
    harbor: 'M6 4h13v5H6zM6 15h13v5H6zM2 6.5h.1M2 17.5h.1M10 4v5m5 6v5',
    solver: 'M21 9a9 9 0 0 0-15-4L3 8m0-5v5h5m-5 7a9 9 0 0 0 15 4l3-3m0 5v-5h-5M12 9v6m-3-3h6',
    user: 'M8 8a4 4 0 1 1 8 0 4 4 0 1 1-8 0ZM4 21v-1a8 6 0 0 1 16 0v1',
    ai: 'M10 3c0 6-3 9-8 9 5 0 8 3 8 9 0-6 3-9 8-9-5 0-8-3-8-9Zm9 0v5m-2.5-2.5h5',
    checkpoint: 'm9 12 2 2 5-5M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9Z',
    link: 'm10 14 4-4M8 11l-3 3a4 4 0 0 0 5 6l4-4m2-3 3-3a4 4 0 0 0-5-6l-4 4',
    prev: 'M20 12H4m6-6-6 6 6 6',
    next: 'M4 12h16m-6-6 6 6-6 6',
    help: 'M9 9a3 3 0 1 1 5 2c-1 1-2 1-2 3m0 3h.1M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9Z',
    check: 'm4 12 5 5L20 6',
    info: 'M12 11v5m0-9h.1M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9Z',
    down: 'm6 9 6 6 6-6',
  }
  const icon = (name) =>
    `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`
  const num = (n) => String(n).padStart(2, '0')
  const key = 'tdb-walkthrough-v1'
  // Save only guide positions, never Studio data. Progress is optional on file://.
  const memory = new Map()
  function remember(id, n) {
    memory.set(id, n)
    try {
      localStorage.setItem(key + '-' + id, String(n))
    } catch {}
  }
  function recalled(route) {
    let n = memory.get(route.id)
    if (!n)
      try {
        n = Number(localStorage.getItem(key + '-' + route.id))
      } catch {}
    return Number.isInteger(n) && n > 0 && n <= route.steps.length ? n : 1
  }
  const addr = (route, n) => '#' + route.id + '/' + n
  let route, step, chapter
  const links = {
    draft: ['#draft/1', t('Try a draft while editing', '编辑时试跑草稿')],
    stress: ['#review/4', t('See the fixed test samples', '查看固定压测样例')],
    peer: ['#review/7', t('Continue to peer review', '进入同行复核')],
  }
  function sampleCard(version, publicOnly) {
    const revised = version === 'v2'
    const prompt = revised
      ? t(
          'For each result of A, success and failure, state whether to test B or stop.',
          '请分别说明 A 成功和失败时，应检验 B 还是停止。',
        )
      : t('What happens to test B if A succeeds or fails?', 'A 成功或失败时，检验 B 如何处理？')
    const criterion = (id, text) => `<li><b>${id} · Add · ${t('Medium', '中等')}</b> ${text}</li>`
    const privateFields = `
      <h3>${t('Private answer', '私有参考答案')}</h3>
      <p>${t('Test B on success. Stop on failure.', '成功时检验 B，失败时停止。')}</p>
      <h3>${t('Private rubric', '私有评分标准')} · ${revised ? 2 : 1}</h3>
      <ul>
        ${criterion('C1', t('Tests B if A succeeds.', 'A 成功时检验 B。'))}
        ${revised ? criterion('C2', t('Stops if A fails.', 'A 失败时停止。')) : ''}
      </ul>`
    return `<div class="question-card">
      <h3>${t('Public question · Demo 01', '公开题干 · 示例题 01')} · ${version}</h3>
      <p class="prompt">${prompt}</p>
      ${publicOnly ? '' : privateFields}
    </div>`
  }
  function questionExample({ sample, previous, publicOnly }) {
    if (!sample) return ''
    const before = previous
      ? `<details class="previous"><summary>${t('Before revision · v1', '修订前 · v1')}</summary>${sampleCard('v1')}</details>`
      : ''
    return sampleCard(sample, publicOnly) + before
  }
  function demoCounts(entry) {
    const grid = guide.querySelector('.cells')
    grid.classList.add('quota')
    grid.innerHTML =
      entry.rows
        .map(
          ([name, value]) => `<label>${name}
      <input type="number" min="0" max="10" step="1" inputmode="numeric" required value="${value}">
      </label>`,
        )
        .join('') +
      '<div class="sum"><output aria-live="polite"></output><button type="button">Reset</button></div>'
    const inputs = [...grid.querySelectorAll('input')]
    const update = () => {
      const sum = inputs.reduce((n, input) => n + input.valueAsNumber, 0)
      const calls = Math.ceil(sum / 6)
      const invalid = inputs.some((el) => !el.validity.valid)
      guide.querySelector('.control').disabled = invalid || !sum
      grid.querySelector('output').textContent = invalid
        ? t('Use whole numbers from 0 to 10', '请输入 0 到 10 的整数')
        : sum === 0
          ? t('Select at least one topic', '请至少选择一类')
          : t(
              'Up to ' + sum + ' · ' + calls + (calls === 1 ? ' request' : ' requests'),
              '最多 ' + sum + ' 题 · ' + calls + ' 次请求',
            )
    }
    grid.oninput = update
    grid.querySelector('button').onclick = () => {
      inputs.forEach((el) => {
        el.value = el.defaultValue
      })
      update()
    }
    update()
  }
  function render() {
    const [id, raw] = location.hash.slice(1).split('/')
    route = journeys.find((j) => j.id === id) || journeys[0]
    chapter = journeys.indexOf(route)
    const total = route.steps.length
    step = Number.isInteger(+raw) && +raw > 0 && +raw <= total ? +raw : 1
    remember(route.id, step)
    const entry = route.steps[step - 1]
    const link = links[entry.example.link]
    const hash = addr(route, step)
    const last = step === total
    const prev =
      step > 1
        ? addr(route, step - 1)
        : chapter
          ? addr(journeys[chapter - 1], journeys[chapter - 1].steps.length)
          : ''
    const next = last ? addr(journeys[(chapter + 1) % journeys.length], 1) : addr(route, step + 1)
    const nextText = last
      ? chapter === journeys.length - 1
        ? t('Back to start', '回到起点')
        : t('Next guide', '下一篇')
      : t('Next step', '下一步')
    const heading = t('Workflow guides', '工作流演练')
    const language = t('Language', '语言切换')
    document.title = route.title + ' · ' + entry.name + ' · TrialDesignBench Studio'
    guide.innerHTML = `
      <a class="skip" href="#work">${t('Skip to current step', '跳转到当前步骤')}</a>
      <header class="bar">
        <div class="container">
          <a class="brand" href="../" aria-label="TrialDesignBench Studio">
            <span class="logo">${icon('set')}</span>
            <span>TrialDesignBench <b>Studio</b></span>
          </a>
          <div class="toolbar">
            <a class="guides-home" href="./?lang=${t('en', 'zh')}">${t('All guides', '全部演练')}</a>
            <button class="copy" aria-label="${t('Copy step link', '复制本步链接')}" title="${t('Copy step link', '复制本步链接')}">${icon('link')}<span>${t('Copy link', '复制链接')}</span></button>
            <nav aria-label="${language}" class="lang">
              <a lang="en" hreflang="en" href="./en.html${hash}" ${!zh ? 'aria-current="page"' : ''}>EN</a>
              <a lang="zh-Hans" hreflang="zh-Hans" href="./zh.html${hash}" ${zh ? 'aria-current="page"' : ''}>中文</a>
            </nav>
          </div>
        </div>
      </header>
      <div class="container layout">
        <aside>
          <div class="eyebrow">${heading}</div>
          <nav class="chapters" aria-label="${heading}">
            ${journeys
              .map(
                (
                  j,
                  i,
                ) => `${j.id === 'harbor' ? '<div class="after-approval">' + t('Optional after approval', '获批后可选') + '</div>' : ''}
              <a href="${addr(j, recalled(j))}" ${j === route ? 'aria-current="page"' : ''}>
              ${icon(j.id)}<span>${j.name}</span><small>${num(i + 1)}</small></a>`,
              )
              .join('')}
          </nav>
          <div class="aside-note">
            ${icon('info')}<div><strong>${t('Practice safely', '安全演练')}</strong>
            <p>${t('ORBIT-DEMO is fictional. Illustrations explain Studio controls. No model calls, uploads or live project changes.', 'ORBIT-DEMO 是虚构研究。示意图仅说明 Studio 操作，演练不调用模型、不上传文件，也不修改实际项目。')}</p>
            <p>${t('Guide positions stay in this browser. Studio saves actual project checkpoints separately.', '演练位置仅保存在当前浏览器，实际项目的检查点由 Studio 单独保存。')}</p></div>
          </div>
        </aside>
        <main>
          <label class="jump"><span>${heading}</span><select aria-label="${heading}">${journeys.map((j, i) => `<option value="${addr(j, recalled(j))}" ${j === route ? 'selected' : ''}>${num(i + 1)} · ${j.name}</option>`).join('')}</select></label>
          <div class="intro">
            <div class="eyebrow">${t('Workflow', '工作流')} ${num(chapter + 1)} / ${num(journeys.length)}</div>
            <h1>${route.title}</h1>
            <p>${route.goal}</p>
          </div>
          <nav class="steps" aria-label="${t('Steps', '演练步骤')}">
            ${route.steps.map((s, i) => `<a href="${addr(route, i + 1)}" ${step === i + 1 ? 'aria-current="step"' : ''} class="${i + 1 < step ? 'prior' : ''}" title="${s.title}"><span>${i + 1}</span>${s.name}</a>`).join('')}
          </nav>
          <article id="work" tabindex="-1">
            <section class="screen">
              <div class="caption"><span>${icon(route.id)} ORBIT-DEMO</span><span>${t('Illustration only', '虚构操作示意')}</span></div>
              <div class="window" aria-label="${t('Illustrated Studio view', 'Studio 界面示意图')}">
                <div class="minihead"><span>${icon('set')} Studio</span><i></i><i></i><i></i></div>
                <div class="frame">
                  <div class="screen-title" lang="en">${entry.screen}</div>
                  ${questionExample(entry.example)}
                  <div class="cells">
                    ${entry.rows.map(([k, v, tone]) => `<div class="cell ${tone}"><span>${k}</span><b>${v}</b>${tone === 'ok' ? icon('check') : ''}</div>`).join('')}
                  </div>
                  <button type="button" class="control" aria-label="${t('Show checkpoint for ', '查看检查点 · ')}${entry.action}" aria-controls="checkpoint"><span lang="en">${entry.action}</span> ${icon('down')}</button>
                </div>
              </div>
              <p class="footnote">${t('Click the example action to locate its checkpoint.', '点击示例按钮，定位对应检查点。')}</p>
            </section>
            <section class="guide-copy">
              <div class="eyebrow">${t('Step', '第 ')} ${step} / ${total} ${zh ? '步' : ''}</div>
              <h2>${entry.title}</h2>
              ${[
                ['user', t('Your action', '你来操作'), entry.user],
                ['ai', t('Studio & AI', 'Studio 与 AI'), entry.studio],
                ['checkpoint', t('Checkpoint', '检查点'), entry.checkpoint],
              ]
                .map(
                  ([name, label, text]) =>
                    `<div class="item ${name}"><h3>${icon(name)}${label}</h3><p>${text}</p></div>`,
                )
                .join('')}
              <details class="recovery"><summary>${icon('help')}${t('If you get stuck', '遇到问题怎么办')}${icon('down')}</summary><p>${entry.recovery}</p></details>
              ${link ? `<a class="guide-link" href="${link[0]}">${link[1]} ${icon('next')}</a>` : ''}
            </section>
          </article>
          <div class="move">
            ${prev ? `<a class="button" rel="prev" href="${prev}">${icon('prev')}${t('Previous', '上一步')}</a>` : '<span></span>'}
            <span class="pager">${num(step)} <span>/</span> ${num(total)}</span>
            <a class="button primary" rel="next" href="${next}" title="${last ? journeys[(chapter + 1) % journeys.length].title : route.steps[step].title}">${nextText}${icon('next')}</a>
          </div>
          <p class="mobile-info">${t('Fictional example. No calls or uploads. Guide positions stay in this browser.', '本演练使用虚构示例，不发送请求或上传文件。演练位置仅保存在当前浏览器。')}</p>
        </main>
      </div>
      <div class="toast" role="status" aria-live="polite"></div>
    `
    const point = guide.querySelector('.checkpoint')
    point.id = 'checkpoint'
    point.tabIndex = -1
    guide.querySelector('.control').onclick = () => {
      point.focus({ preventScroll: true })
      point.scrollIntoView({ block: 'nearest' })
    }
    if (hash === '#set/3') demoCounts(entry)
    guide.querySelector('.jump select').onchange = (e) => {
      location.hash = e.target.value
    }
    guide.querySelector('.skip').onclick = (e) => {
      e.preventDefault()
      guide.querySelector('#work').focus()
    }
    guide.querySelector('.copy').onclick = async () => {
      const target = new URL(location.href)
      target.hash = hash
      const toast = guide.querySelector('.toast')
      try {
        await navigator.clipboard.writeText(target.href)
        toast.textContent = t('Step link copied', '已复制本步链接')
        setTimeout(() => {
          toast.textContent = ''
        }, 2100)
      } catch {
        window.prompt(t('Copy the link to this step', '复制这一步的链接'), target.href)
      }
    }
  }
  render()
  window.addEventListener('hashchange', () => {
    render()
    window.scrollTo(0, 0)
    guide.querySelector('[aria-current="step"]').focus({ preventScroll: true })
  })
  document.addEventListener('keydown', (e) => {
    if (
      e.target.closest('select, input, textarea') ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey
    )
      return
    const direction = e.key === 'ArrowRight' ? 'next' : e.key === 'ArrowLeft' ? 'prev' : null
    if (direction) {
      e.preventDefault()
      guide.querySelector('[rel="' + direction + '"]')?.click()
    }
  })
})()
