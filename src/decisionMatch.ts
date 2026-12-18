import type { Content, Decision } from './types'

export type MatchSuggestion = {
  kind: 'existing' | 'new' | 'extend' | 'multiple'
  confidence: 'strong' | 'possible' | 'low'
  ids: string[]
  reason: string
  ranked: { id: string; score: number; reason: string }[]
  duplicates: { decisionId: string; questionId: string; exact: boolean; score: number }[]
}

// Keep exact prompt equality aligned with intake export. Punctuation, signs and numbers matter.
const key = (s: string) => s.trim().replace(/\s+/gu, ' ').toLowerCase()
const normalize = (s: string) =>
  key(s)
    .normalize('NFKC')
    .replace(/[‐‑–—-]/g, ' ')
    .replace(/randomis/g, 'randomiz')

const filler = new Set(
  'a an and are as at be by for from how in is of on or should the to what which with patients patient trial study sap'.split(
    ' ',
  ),
)
function tokens(s: string) {
  const words = normalize(s).match(/[\p{Script=Han}]+|[\p{L}\d]+|[<>=≤≥%]/gu) ?? []
  return words.flatMap((w) => {
    if (filler.has(w)) return []
    if (!/\p{Script=Han}/u.test(w) || w.length === 1) return [w]
    // Overlapping pairs also work on pasted Chinese text without spaces.
    return Array.from(w.slice(1), (_, i) => w.slice(i, i + 2))
  })
}
const terms = (s: string) => new Set(tokens(s))
function overlap(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  return (2 * shared) / (a.size + b.size)
}

// Distinguish the requested action from context such as a dosing error, an endpoint,
// or the same SAP page. These bilingual cues are deliberately narrow and advisory.
const targets = [
  [
    'analysis group assignment',
    /(?:which|what) (?:treatment |analysis |safety )?(?:arm|group)|group assignment/,
    /(?:safety|efficacy|treatment|analysis) (?:arm|group)s? (?:assignment|after|following|for)/,
    /analy[sz]ed (?:according to|as|by|under|in) (?:the |their )?(?:randomized|actual|treatment)/,
    /(?:use|assign to) (?:the )?(?:randomized (?:group|arm)|treatment received)/,
    /(?:wrong|incorrect) (?:drug|medication|treatment).{0,48}analy[sz]ed for (?:safety|efficacy)/,
    /分组|归入.{0,6}组|按.{0,6}组分析|哪.{0,6}组/,
  ],
  [
    'analysis inclusion',
    /(?:exclu(?:de|sion)|inclusion|included?|retain|remain|eligibility).{0,55}\b(?:primary|efficacy|analysis|analyses|itt|fas)\b/,
    /\b(?:primary|efficacy|analysis|analyses|itt|fas)\b.{0,40}(?:exclu|inclus|eligibility|retain)/,
    /(?:should|must|can|would).{0,30}(?:be excluded|exclude|retain)/,
    /排除|剔除|纳入.{0,7}分析|保留.{0,6}分析/,
  ],
  [
    'missing data handling',
    /imput(?:e|ation)|missing (?:efficacy |outcome |endpoint )?(?:data|values|outcomes|measurements)|缺失.{0,5}(?:数据|值|处理|填补)|插补/,
  ],
  ['censoring', /\bcensor(?:ed|ing)?\b|删失/],
  ['multiplicity control', /\balpha\b|multiplicity|type i error|多重性|α分配/],
  ['sample size', /sample size|statistical power|样本量|检验效能/],
] as const

function goals(s: string) {
  const text = normalize(s)
  return targets
    .filter(([, ...patterns]) => patterns.some((p) => p.test(text)))
    .map(([name]) => name)
}

function profile(d: Content) {
  return {
    rule: terms(d.rule),
    title: terms(d.title),
    scope: terms(d.scope),
    exceptions: terms(d.exceptions),
    quotes: new Set(
      d.evidence.filter((e) => e.quote.trim()).map((e) => e.sectionId + '\n' + key(e.quote)),
    ),
    pages: new Set(d.evidence.map((e) => e.sectionId).filter(Boolean)),
  }
}

/** Candidates must already be restricted to the active project and trial.
 * Scores order the shortlist only. They are not estimates of statistical confidence. */
export function suggestMatches(draft: Content, candidates: Decision[]): MatchSuggestion {
  const q = draft.questions[0]
  const prompt = key(q?.prompt ?? '')
  const promptTerms = terms(prompt)
  const asked = goals(prompt)
  const sought = asked.length ? asked : goals(draft.title + ' ' + draft.rule)
  const input = profile(draft)
  const duplicates: MatchSuggestion['duplicates'] = []

  const rows = candidates
    .map((d) => {
      // Check the actual prompts independently of rule similarity. Reusing a rule is expected.
      let near = 0
      for (const old of d.questions) {
        if (!prompt || !old.prompt.trim()) continue
        const exact = key(old.prompt) === prompt
        const score = exact ? 1 : overlap(promptTerms, terms(old.prompt))
        near = Math.max(near, score)
        if (exact || (promptTerms.size >= 5 && score >= 0.82))
          duplicates.push({ decisionId: d.id, questionId: old.id, exact, score })
      }

      const p = profile(d)
      const covers = goals(d.title + ' ' + d.rule)
      const common = sought.filter((g) => covers.includes(g))
      const unrelated = sought.length > 0 && covers.length > 0 && !common.length
      const sameRule = !!key(draft.rule) && key(draft.rule) === key(d.rule)
      const sameQuote = overlap(input.quotes, p.quotes) > 0
      const samePage = overlap(input.pages, p.pages) > 0
      const rule = overlap(input.rule, p.rule)
      const title = overlap(input.title, p.title)
      const scope = overlap(input.scope, p.scope)
      const exceptions = overlap(input.exceptions, p.exceptions)
      const sameCategory = draft.category !== 'Other' && d.category === draft.category
      const assignmentOrInclusion = common.some((g) => g.startsWith('analysis '))
      const signals = [
        sameRule ? 'same rule' : rule >= 0.55 ? 'similar rule wording' : '',
        ...common,
        sameQuote ? 'same source excerpt' : samePage ? 'shared source section' : '',
        title >= 0.6 ? 'similar title' : '',
        scope >= 0.6 ? 'similar scope' : '',
        unrelated ? 'different decision target' : '',
      ].filter(Boolean)
      const score =
        0.42 * rule +
        0.18 * title +
        0.1 * scope +
        0.05 * exceptions +
        (sameQuote ? 0.1 : samePage ? 0.03 : 0) +
        (sameCategory ? 0.04 : 0) +
        0.12 * near +
        (assignmentOrInclusion ? 0.43 : common.length ? 0.18 : 0)
      const additional =
        !!key(draft.exceptions) &&
        key(draft.exceptions) !== key(d.exceptions) &&
        !key(d.rule).includes(key(draft.exceptions))
      const expandedScope =
        sameRule &&
        !!key(d.scope) &&
        key(draft.scope) !== key(d.scope) &&
        key(draft.scope).includes(key(d.scope))
      const compatible = (!draft.scope.trim() || key(draft.scope) === key(d.scope)) && !additional
      const strong =
        sameRule && compatible && input.rule.size >= 3 && common.length === sought.length
      return {
        id: d.id,
        score: Math.min(
          unrelated || !d.rule.trim() ? 0.19 : 1,
          Math.max(score, strong ? 1 : sameRule ? 0.78 : 0),
        ),
        reason: signals.join(' · ') || 'Limited wording overlap',
        common,
        strong,
        extend: expandedScope || (additional && (sameRule || rule > 0.6 || title >= 0.8)),
      }
    })
    .sort(
      (a, b) =>
        b.score - a.score || Number(b.strong) - Number(a.strong) || a.id.localeCompare(b.id),
    )
  duplicates.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score)
  const base = { ranked: rows.map(({ id, score, reason }) => ({ id, score, reason })), duplicates }
  const matches = rows.filter((r) => r.score >= 0.42)
  const best = matches[0]
  if (!best)
    return {
      ...base,
      kind: 'new',
      confidence: 'low',
      ids: [],
      reason: candidates.length
        ? 'No existing rule closely matches the requested decision.'
        : 'No other decisions in this study.',
    }

  // Multiple means complementary decisions, not two alternatives with similar wording.
  if (sought.length > 1 && !matches.some((r) => r.common.length === sought.length)) {
    const needed = new Set(sought)
    const parts = matches.filter((row) => {
      if (!row.common.some((g) => needed.has(g))) return false
      for (const g of row.common) needed.delete(g)
      return true
    })
    if (!needed.size && parts.length > 1)
      return {
        ...base,
        kind: 'multiple',
        confidence: 'possible',
        ids: parts.map((r) => r.id),
        reason: 'The question combines ' + sought.join(' and ') + '. Check each linked rule.',
      }
  }
  const close = matches.length > 1 && best.score - matches[1].score < 0.1
  return {
    ...base,
    kind: best.extend ? 'extend' : 'existing',
    confidence: best.strong && !close ? 'strong' : 'possible',
    ids: [best.id],
    reason: best.extend
      ? 'The proposed scope or exception differs. Check whether the rule needs a revision.'
      : close
        ? 'Several rules overlap. Compare their scope and source excerpts.'
        : best.reason,
  }
}
