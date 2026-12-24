import { useEffect, useState } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { PageTitle, same, urlD, useApp } from '../core'
import { current, pathFor } from '../guided/state'
import { reviewQueue, type ReviewQueue } from './reviewQueue'

export function MyReviews() {
  const { project, user, ds, trials } = useApp()
  const names = new Map(trials.map((t) => [t.id, t.name]))
  const pinned = JSON.stringify(trials.filter((t) => t.workflowProtocol?.sections.length).map((t) => t.id))
  const [queue, setQueue] = useState<ReviewQueue>()
  const [refresh, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setQueue(undefined)
    reviewQueue(project.id, JSON.parse(pinned), controller.signal).then((result) => {
      if (!controller.signal.aborted) setQueue(result)
    })
    return () => controller.abort()
  }, [project.id, pinned, refresh])

  const peers = ds.flatMap((d) => {
    if (d.status !== 'review' || same(d.author, user)) return []
    const flow = project.guided?.find((s) => s.id === d.guidedId && s.revision === d.revision && s.step === 3)
    if (flow && (flow.setAside || flow.outcome || same(flow.owner, user) || !current(flow, d))) return []
    return [{ d, href: flow ? pathFor(flow) : '#' + urlD(d.id, 'review') }]
  })
  return (
    <div className="wf stack">
      <PageTitle
        title="My reviews"
        description="Review test results and submissions from other authors."
      >
        <button className="btn" onClick={() => reload((n) => n + 1)} disabled={!queue}>
          <RefreshCw size={15} /> Refresh
        </button>
      </PageTitle>
      <section className="wf-card stack" aria-busy={!queue}>
        <h2>Test results needing a decision{queue && ' · ' + queue.findings.length}</h2>
        {!queue ? (
          <p role="status">Checking the latest question sets…</p>
        ) : (
          <>
            {queue.failed.length > 0 && (
              <p className="warning" role="alert">
                Some question sets could not be checked in {queue.failed.map((id) => names.get(id)).join(', ')}.
                Refresh to try again.
              </p>
            )}
            {!queue.findings.length && !queue.failed.length && (
              <p>No unresolved findings in the latest question sets.</p>
            )}
            <div className="wf-resume">
              {queue.findings.map((item) => (
                <a key={item.href} href={item.href} className="wf-row">
                  <div>
                    <b>
                      {names.get(item.trial)} · V{item.version} · {item.id}
                    </b>
                    <p>{item.prompt}</p>
                  </div>
                  <ArrowRight size={16} />
                </a>
              ))}
            </div>
          </>
        )}
      </section>
      <section className="wf-card stack">
        <div className="between">
          <h2>Peer review · {peers.length}</h2>
          <a className="link" href="#reviews">
            Full review queue
          </a>
        </div>
        {!peers.length ? (
          <p>No submissions from other authors awaiting review.</p>
        ) : (
          <div className="wf-resume">
            {peers.map(({ d, href }) => (
              <a key={d.id} className="wf-row" href={href}>
                <div>
                  <b>
                    {names.get(d.trialId)} · {d.title || d.questions[0]?.label}
                  </b>
                  <p>
                    Submitted by {d.author} · Revision {d.revision}
                  </p>
                </div>
                <ArrowRight size={16} />
              </a>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
