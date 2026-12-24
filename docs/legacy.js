// Existing bookmarks and links from installed versions of Studio use three different
// fragment schemes. Map them to the corresponding exercise, including the chosen case.
;(() => {
  const family = document.currentScript.dataset.family
  const locale = new URLSearchParams(location.search).get('lang') || document.currentScript.dataset.lang
  const to = new URL(
    'workflows/' + (location.protocol === 'file:' ? 'index.html' : ''),
    document.currentScript.src,
  )
  if (locale === 'zh' || locale === 'en') to.searchParams.set('lang', locale)
  const [id, raw, variant] = location.hash.slice(1).split('/')
  const step = Number(raw)
  if (family === 'study') {
    if (id === 'review' || id === 'create') {
      const n = [1, 2, 3, 4, 5].includes(step) ? step : 1
      to.hash = id + '/' + n + (id === 'review' && n >= 4 && variant === 'rewrite' ? '/rewrite' : '')
    } else if (document.currentScript.dataset.lang) to.hash = 'review/1'
  } else if (family === 'walk') {
    const routes = {
      set: ['create/1', 'create/1', 'create/1', 'create/2', 'create/3', 'submit/1'],
      propose: ['question/1', 'question/2', 'question/4', 'question/5', 'submit/3', 'submit/4'],
      review: [
        'question/1',
        'question/2',
        'question/3',
        'question/3',
        'question/4',
        'question/4',
        'question/5',
      ],
      contribute: ['submit/3', 'submit/4', 'submit/4', 'submit/4'],
      draft: ['question/4', 'question/4', 'question/4', 'question/4', 'question/4'],
      harbor: ['skills/1', 'skills/1', 'skills/2', 'skills/2', 'skills/2'],
      solver: ['skills/3', 'skills/3', 'skills/3', 'skills/4', 'skills/4', 'skills/4'],
    }
    if (Object.hasOwn(routes, id)) to.hash = routes[id][step - 1] || routes[id][0]
    else if (!id) to.hash = 'create/1'
  } else {
    const screenshots = {
      author: step > 2 ? 'question/2' : 'question/1',
      agent: 'review/2',
      new: 'create/1',
      evaluation: 'ratings/1',
      feedback: 'ratings/3',
      review: 'submit/2',
      retest: 'ratings/3',
      ratings: 'ratings/4',
      critic: 'question/3/critic/' + ([1, 2, 3].includes(step) ? step : 1),
    }
    if (Object.hasOwn(screenshots, id)) to.hash = screenshots[id]
  }
  location.replace(to)
})()
