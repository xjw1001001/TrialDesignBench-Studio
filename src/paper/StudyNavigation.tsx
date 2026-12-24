import { useEffect, useState } from 'react'
import { BookOpen, ClipboardCheck, Plus } from 'lucide-react'
import { useApp } from '../core'
import { latestPaperUrl, recentStudyIds, studiesPath } from './navigation'
import './studyNavigation.css'

function savedVisits(key: string): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

type Props = {
  current?: string
  active?: 'studies' | 'reviews' | 'study'
  close: () => void
}

export function StudyNavigation({ current, active, close }: Props) {
  const { trials, ds, project, dialog } = useApp()
  const key = 'studioRecentStudies.' + project.id
  const [visited, remember] = useState(() => savedVisits(key))
  useEffect(() => {
    if (!current) return
    const next = [current, ...savedVisits(key).filter((id) => id !== current)].slice(0, 5)
    remember(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Keep the current tab usable when storage is disabled.
    }
  }, [key, current])

  const recent = recentStudyIds(
    trials.map((t) => t.id),
    visited,
    ds.map((d) => d.trialId),
    current,
  )
  return (
    <>
      <div className="side-label">Workspace</div>
      <nav aria-label="Workspace">
        <a
          href={'#' + studiesPath}
          className={active === 'studies' ? 'active' : ''}
          aria-current={active === 'studies' ? 'page' : undefined}
          onClick={close}
        >
          <BookOpen />
          Studies
        </a>
        <a
          href="#my-reviews"
          className={active === 'reviews' ? 'active' : ''}
          aria-current={active === 'reviews' ? 'page' : undefined}
          onClick={close}
        >
          <ClipboardCheck />
          My reviews
        </a>
      </nav>
      <div className="side-label recent-heading">
        Recent studies
        <button title="Add study" aria-label="Add study" onClick={() => dialog('paper-study')}>
          <Plus />
        </button>
      </div>
      <nav className="side-trials recent-studies" aria-label="Recent studies">
        {recent.map((id) => {
          const t = trials.find((x) => x.id === id)!
          const selected = active === 'study' && id === current
          return (
            <a
              key={id}
              href={'#' + latestPaperUrl(id)}
              title={'Open latest question set · ' + t.name}
              data-testid={'recent-study-' + id}
              aria-current={selected ? 'location' : undefined}
              className={selected ? 'active' : ''}
              onClick={close}
            >
              <i className="trial-dot" />
              <span>{t.name}</span>
            </a>
          )
        })}
        {!recent.length && (
          <a href={'#' + studiesPath} onClick={close}>
            Choose a study
          </a>
        )}
      </nav>
    </>
  )
}
