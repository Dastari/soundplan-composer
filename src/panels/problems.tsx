import { EmptyState } from 'glass-ux/empty-state'
import { ListRow } from 'glass-ux/list-row'
import { useEffect, useState } from 'react'
import { useTransport } from '~/audio/engine'
import { positionLabel, timingOf } from '~/model/song'
import { findProblems, type Problem } from '~/model/validate'
import { IconCheck, IconError, IconInfo, IconWarning } from '~/studio/icons'
import { selectChannel, selectLayer, setStudio, useStudio } from '~/studio/store'
import { showPanel } from '~/studio/ui-state'

const ICONS = { danger: <IconError />, warning: <IconWarning />, info: <IconInfo /> }
export function Problems() {
  const doc = useStudio((s) => s.doc)
  const error = useTransport((s) => s.error)
  const [found, setFound] = useState<Problem[]>([])
  useEffect(() => {
    const timer = setTimeout(() => setFound(findProblems(doc)), 200)
    return () => clearTimeout(timer)
  }, [doc])
  const all: Problem[] = [...(error && !found.some((p) => p.title === error) ? [{ id: 'play', tone: 'danger' as const, title: error, detail: 'Playback' }] : []), ...found]
  if (!all.length)
    return (
      <div className="studio-panel">
        <EmptyState icon={<IconCheck />}>Nothing in this score will fail or sound wrong.</EmptyState>
      </div>
    )
  const timing = timingOf(doc.song)
  const go = (p: Problem) => {
    if (p.layer !== undefined) {
      selectLayer(p.layer)
      showPanel('recording')
      return
    }
    if (p.channel === undefined) return
    selectChannel(p.channel)
    if (p.step !== undefined) setStudio((s) => ({ cursor: { step: Math.floor(p.step! / s.rowSteps) * s.rowSteps, column: 0, field: 'note' } }))
    showPanel('tracker')
  }
  return (
    <div className="studio-panel studio-scroll">
      <div className="rows" role="list" aria-label="Problems">
        {all.map((p) => {
          const place = p.step !== undefined ? positionLabel(timing, p.step) : ''
          return (
            <div role="listitem" key={p.id} className="problem" data-tone={p.tone}>
              <ListRow wrap icon={ICONS[p.tone]} title={p.title} meta={[place, p.detail].filter(Boolean).join(' · ')} interactive={p.channel !== undefined || p.layer !== undefined} onClick={() => go(p)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
