// Shared navigation for the read-only gallery and the interactive guide directory.
;(() => {
  'use strict'
  const header = document.getElementById('site-header')
  const base = new URL('./', document.currentScript.src)
  const inGuides = header.dataset.page === 'guides'
  const lookup = (key) => {
    try {
      return sessionStorage.getItem('tdb-site.' + key)
    } catch {
      return null
    }
  }
  const remember = (key, value) => {
    try {
      sessionStorage.setItem('tdb-site.' + key, value)
    } catch {}
  }
  function selectedLanguage() {
    for (const value of [new URL(location.href).searchParams.get('lang'), lookup('lang')]) {
      if (value === 'zh' || value === 'en') return value
    }
    return navigator.language.startsWith('zh') ? 'zh' : 'en'
  }
  const subscribers = new Set()
  let lang = selectedLanguage()
  const t = (en, zh) => (lang === 'zh' ? zh : en)
  function url(guides, hash = '') {
    const path = guides ? 'workflows/' : './'
    const dest = new URL(path + (base.protocol === 'file:' ? 'index.html' : ''), base)
    dest.searchParams.set('lang', lang)
    dest.hash = hash
    return dest.href
  }
  window.StudioSite = {
    get lang() {
      return lang
    },
    get zh() {
      return lang === 'zh'
    },
    t,
    onLanguage(fn) {
      subscribers.add(fn)
    },
    gallery: (hash) => url(false, hash),
    guides: (hash) => url(true, hash),
  }
  header.innerHTML = `
    <div class="site-wrap">
      <a class="site-brand">
        <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#89dec2"/>
          <path d="M6 11l10-5 10 5-10 5zM6 16l10 5 10-5M6 21l10 5 10-5" stroke="#12473e" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
        </svg>
        <span>TrialDesignBench <b>Studio</b></span>
      </a>
      <nav class="site-tabs"><a data-site="guides"></a><a data-site="gallery"></a></nav>
      <div class="site-tools">
        <label class="site-language">
          <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 9h18M3 15h18"/></svg>
          <select id="site-lang" aria-label="Language / 语言">
            <option value="zh" lang="zh-Hans">简体中文</option>
            <option value="en" lang="en">English</option>
          </select>
          <svg class="caret" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
        </label>
        <a class="site-repo" href="https://github.com/xjw1001001/TrialDesignBench-Studio" aria-label="TrialDesignBench Studio on GitHub">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 7H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3M11 3h10v10M21 3 9 15"/></svg>
          <span>GitHub</span>
        </a>
      </div>
    </div>`
  const pick = (sel) => header.querySelector(sel)
  const chooser = pick('#site-lang')
  const guides = pick('[data-site=guides]')
  const gallery = pick('[data-site=gallery]')
  const here = inGuides ? 'guides' : 'gallery'
  const saveLocation = () => remember(here, location.hash)
  function paint() {
    document.documentElement.lang = t('en', 'zh-Hans')
    remember('lang', lang)
    chooser.value = lang
    pick('.site-brand').href = url(false)
    pick('nav').setAttribute('aria-label', t('Main navigation', '主导航'))
    guides.textContent = t('Guides', '演练指南')
    gallery.textContent = t('Question gallery', '公开题库')
    guides.href = url(true, inGuides ? '' : lookup('guides') || '')
    gallery.href = url(false, inGuides ? lookup('gallery') || '' : '')
    ;(inGuides ? guides : gallery).setAttribute('aria-current', 'page')
  }
  function changeLanguage(value) {
    lang = value
    paint()
    subscribers.forEach((fn) => fn(lang))
  }
  chooser.addEventListener('change', () => {
    const next = new URL(location.href)
    next.searchParams.set('lang', chooser.value)
    history.replaceState(history.state, '', next)
    changeLanguage(chooser.value)
  })
  addEventListener('hashchange', saveLocation)
  addEventListener('pagehide', saveLocation)
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    const current = lookup('lang') || lang
    if (current !== lang) {
      chooser.value = current
      chooser.dispatchEvent(new Event('change'))
    } else paint()
  })
  paint()
  saveLocation()
})()
