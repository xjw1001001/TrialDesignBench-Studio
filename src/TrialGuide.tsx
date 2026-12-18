import { useState } from 'react'
import { ExternalLink, BookOpen, Search, Check } from 'lucide-react'
import { ErrorBox } from './core'
import {
  dapaHF,
  fillInfo,
  lookupTrial,
  type PublicDocument,
  type RegistryMatch,
  type TrialInfo,
} from './trialLookup'
import './trialGuide.css'

export type GuideMode = 'example' | 'lookup' | ''

export function GuideSwitch({
  mode,
  change,
}: {
  mode: GuideMode
  change: (mode: GuideMode) => void
}) {
  return (
    <div className="trial-guide-switch">
      <button
        className="link"
        aria-expanded={mode === 'example'}
        onClick={() => change(mode === 'example' ? '' : 'example')}
      >
        <BookOpen />{' '}
        {mode === 'example' ? 'Hide DAPA-HF example' : 'First time? See the DAPA-HF example'}
      </button>
      <button
        className="link"
        aria-expanded={mode === 'lookup'}
        onClick={() => change(mode === 'lookup' ? '' : 'lookup')}
      >
        <Search /> {mode === 'lookup' ? 'Hide lookup' : 'Look up a trial'}
      </button>
    </div>
  )
}

type GuideProps = {
  mode: GuideMode
  current: TrialInfo
  setInfo: (value: TrialInfo) => void
  importDocument: (doc: PublicDocument) => void
  hasSource: boolean
}

export function TrialGuide({ mode, current, setInfo, importDocument, hasSource }: GuideProps) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [notice, setNotice] = useState('')
  const [matches, setMatches] = useState<RegistryMatch[]>([])
  const [selected, setSelected] = useState('')
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState('')

  function clearResults() {
    setError('')
    setSelected('')
    setNotice('')
    setTruncated(false)
    setMatches([])
  }

  async function search() {
    clearResults()
    setSearching(true)
    try {
      const result = await lookupTrial(query)
      setMatches(result.matches)
      setTruncated(result.truncated)
      if (result.matches.length === 1) setSelected(result.matches[0].nct)
      if (!result.matches.length)
        setError('No matching record found. Try an NCT number or enter details manually.')
    } catch (e) {
      setError(
        e instanceof TypeError || (e as Error).name === 'TimeoutError'
          ? 'Cannot reach ClinicalTrials.gov. Try again or enter details manually.'
          : (e as Error).message,
      )
    } finally {
      setSearching(false)
    }
  }

  const example = mode === 'example'
  const match = example ? dapaHF : matches.find((m) => m.nct === selected)
  const info = match?.info
  const conflicts =
    info &&
    (Object.keys(info) as (keyof TrialInfo)[]).some(
      (key) =>
        current[key].trim() &&
        info[key] &&
        current[key].trim().toLowerCase() !== info[key].toLowerCase(),
    )
  return (
    <aside
      className="trial-guide"
      hidden={!mode}
      aria-label={example ? 'DAPA-HF guide' : 'Trial lookup'}
    >
      {example ? (
        <>
          <div className="eyebrow">Example study</div>
          <h3>1. Identify the trial</h3>
          <p>
            The NCT number identifies the registered study. The DOI links to its published paper.
          </p>
        </>
      ) : (
        <>
          <label htmlFor="public-study-id">NCT number, registry link or DOI</label>
          <div className="trial-guide-query">
            <input
              id="public-study-id"
              placeholder="NCT03036124"
              value={query}
              disabled={searching}
              onChange={(e) => {
                setQuery(e.target.value)
                clearResults()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim() && !searching && !e.nativeEvent.isComposing)
                  void search()
              }}
            />
            <button className="btn small" disabled={searching || !query.trim()} onClick={search}>
              {searching ? 'Searching…' : 'Find'}
            </button>
          </div>
          <p>Find sends only the identifier to ClinicalTrials.gov. DAPA-HF details are built in.</p>
          <ErrorBox error={error} />
          {truncated && (
            <p>
              Showing results from the first 50 citations. Use an NCT number to narrow the search.
            </p>
          )}
          {matches.length > 1 && (
            <label>
              {matches.length} studies cite this paper. Check the study before using it.
              <select
                value={selected}
                onChange={(e) => {
                  setSelected(e.target.value)
                  setNotice('')
                }}
              >
                <option value="">Choose a study…</option>
                {matches.map((m) => (
                  <option key={m.nct} value={m.nct}>
                    {m.nct} · {m.info.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {match && info && (
        <>
          <div className="trial-guide-meta">
            <b>
              {info.name}
              {info.phase && ' · ' + info.phase}
            </b>
            {info.title && <p>{info.title}</p>}
            <a
              href={'https://clinicaltrials.gov/study/' + match.nct}
              target="_blank"
              rel="noreferrer"
            >
              {match.nct} <ExternalLink />
            </a>
            {info.doi && (
              <a href={'https://doi.org/' + info.doi} target="_blank" rel="noreferrer">
                {info.doi} <ExternalLink />
              </a>
            )}
          </div>
          {conflicts && (
            <p className="warning">
              Some details differ. Check the trial before filling empty fields. Existing values will
              stay unchanged.
            </p>
          )}
          <button
            className="btn small"
            onClick={() => {
              setInfo(fillInfo(current, info))
              setNotice(mode)
            }}
          >
            {example ? 'Use example values' : 'Fill empty fields'}
          </button>
          {notice === mode && (
            <p role="status">
              <Check size={14} /> Filled missing details. Review before adding.
            </p>
          )}
          {!info.doi && !!match.publications.length && (
            <details>
              <summary>Choose a related publication ({match.publications.length})</summary>
              <div className="trial-guide-pubs">
                {match.publications.map((pub) => (
                  <div key={pub.doi}>
                    <p>{pub.citation}</p>
                    <button
                      className="link"
                      disabled={!!current.doi.trim()}
                      onClick={() => setInfo({ ...current, doi: pub.doi })}
                    >
                      Use {pub.doi}
                    </button>
                  </div>
                ))}
              </div>
              {current.doi.trim() && <p>Clear the DOI field to use another paper.</p>}
            </details>
          )}
          {example && <h3>2. Choose the source</h3>}
          {example && (
            <p>
              Use the SAP for analysis rules or the protocol for study design. You can also paste an
              excerpt for a single question.
            </p>
          )}
          {!match.documents.length && (
            <p>No public SAP or protocol listed. Upload a file or paste an excerpt.</p>
          )}
          {match.documents.map((doc) => (
            <div className="trial-guide-doc" key={doc.name}>
              <div>
                <a href={doc.url} target="_blank" rel="noreferrer">
                  {doc.label} <ExternalLink />
                </a>
                <small>{doc.date || doc.name}</small>
              </div>
              <button
                className="btn small"
                disabled={hasSource}
                onClick={() => importDocument(doc)}
                aria-label={'Import ' + doc.label + ' PDF'}
              >
                Import PDF
              </button>
            </div>
          ))}
          {!!match.documents.length && (
            <p>
              {hasSource
                ? 'Remove the current source before importing another.'
                : 'Import downloads the PDF from ClinicalTrials.gov for local reading.'}
            </p>
          )}
          {example && (
            <>
              <h3>3. Verify and continue</h3>
              <p>
                For this SAP, check for <b>52 pages</b> and study code D1699C00001. Click{' '}
                <b>Add trial</b>, then choose <b>View worked example</b> to see a complete question
                with evidence from pages 17 and 18.
              </p>
            </>
          )}
        </>
      )}
    </aside>
  )
}
