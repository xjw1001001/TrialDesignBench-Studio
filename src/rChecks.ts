// Hints for the reviewer, never an execution gate or a substitute for an R parser.
const patterns = {
  packages:
    /^(?:library|require|requireNamespace|loadNamespace|attachNamespace|install\.packages|packageVersion|sessionInfo|\.libPaths)$/,
  files:
    /^(?:file|file\..+|list\.files|dir|dir\..+|setwd|getwd|read(?:[A-Z].*|\..+)|write(?:[A-Z].*|\..+)?|save|saveRDS|load|scan|sink|unlink|gzfile|bzfile|xzfile|unz|tempfile|tempdir|pdf|png|jpeg)$/,
  network:
    /^(?:url|socketConnection|serverSocket|download\.file|url\.show|browseURL|GET|POST|PUT|PATCH|DELETE|request|req_perform|curl|curl_fetch_memory|curl_download)$/,
  process:
    /^(?:system|system2|shell|shell\.exec|pipe|Sys\.which|dyn\.load|\.Call|\.External|\.C|\.Fortran|spawn|process|mclapply|makeCluster)$/,
  dynamic: /^(?:source|sys\.source|eval|evalq|parse|do\.call|get|match\.fun|eval\.parent)$/,
  random:
    /^(?:sample|sample\.int|r(?:beta|binom|cauchy|chisq|exp|f|gamma|geom|hyper|lnorm|logis|multinom|nbinom|norm|pois|signrank|t|unif|weibull|wilcox)|simulate|jitter)$/,
  environment:
    /^(?:Sys\.(?:time|Date|getenv|getlocale|info)|proc\.time|date|commandArgs|options|getOption|interactive|readline)$/,
}
type Category = keyof typeof patterns

const labels: Record<Category, string> = {
  packages: 'Package or namespace',
  files: 'File or working directory',
  network: 'Network or URL',
  process: 'Process or native call',
  dynamic: 'Indirect evaluation',
  random: 'Randomness',
  environment: 'Clock or local settings',
}

// Retain literal positions so a name inside a comment or string isn't counted
// as a call. Unclosed quotes deliberately mask the remainder of the input.
function mask(text: string) {
  let clean = ''
  let hasCode = false
  for (let i = 0; i < text.length; ) {
    const c = text[i]
    if (c === '#') {
      const end = text.indexOf('\n', i)
      if (end < 0) break
      i = end
      continue
    }
    if (!/\s/.test(c)) hasCode = true
    if (c === '"' || c === "'") {
      clean += '0'
      i++
      while (i < text.length) {
        const token = text[i++]
        if (token === c) break
        if (token === '\n') clean += '\n'
        if (token === '\\' && text[i++] === '\n') clean += '\n'
      }
    } else {
      clean += c
      i++
    }
  }
  return { clean, hasCode }
}

export function inspectR(code: string) {
  const { clean, hasCode } = mask(code.replace(/\r\n?/g, '\n'))
  const calls = new Map<Category, Map<string, number>>()
  function record(category: Category, name: string, line: number) {
    const members = calls.get(category) ?? new Map<string, number>()
    if (!members.has(name)) members.set(name, line)
    calls.set(category, members)
  }
  let seedLine: number | null = null
  let line = 1
  let offset = 0
  for (const match of clean.matchAll(
    /(?<![\p{L}\d._])\x60?([\p{L}._][\p{L}\d._]*)\x60?\s*(:::?|\()/gu,
  )) {
    const [, name, separator] = match
    line += clean.slice(offset, match.index).split('\n').length - 1
    offset = match.index
    if (separator.startsWith(':')) {
      record('packages', name + separator, line)
      continue
    }
    if (name === 'set.seed' && seedLine === null) seedLine = line
    for (const category of Object.keys(patterns) as Category[]) {
      if (patterns[category].test(name)) record(category, name, line)
    }
  }
  const findings = Array.from(calls, ([category, names]) => ({
    category,
    label: labels[category],
    calls: Array.from(names, ([name, line]) => ({ name, line })),
  }))
  return { hasCode, seedLine, findings }
}

export const rNotice =
  'Text checks can miss indirect calls or flag harmless ones. No code was run. Safety, calculations and reproducibility still require independent review.'

export function rReviewRecord(code: string, question: string) {
  return {
    format: 'studio-r-review-v1',
    question,
    code,
    executed: false,
    notice: rNotice,
    inspection: inspectR(code),
  }
}
