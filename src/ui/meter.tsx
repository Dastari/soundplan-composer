import { useRef } from 'react'
import { useFrame } from './canvas'

/** dBFS to meter height: −60 at the foot, 0 at the top. */
const height = (gain: number) => (gain <= 0.001 ? 0 : Math.max(0, 1 + (20 * Math.log10(gain)) / 60))

/** A level bar with a held peak. `read` runs on every frame while `live`. */
export function LevelBar({
  read,
  live,
  label,
  orientation = 'vertical',
}: {
  read: () => number
  live: boolean
  label: string
  orientation?: 'vertical' | 'horizontal'
}) {
  const bar = useRef<HTMLSpanElement>(null)
  const state = useRef({ level: 0, held: 0, until: 0 })
  const draw = () => {
    const s = state.current
    const now = performance.now()
    const level = live ? height(read()) : 0
    s.level = Math.max(level, s.level - 0.022)
    if (level >= s.held || now > s.until) {
      s.held = level >= s.held ? level : Math.max(s.level, s.held - 0.02)
      if (level >= s.held) s.until = now + 900
    }
    bar.current?.style.setProperty('--level', s.level.toFixed(3))
    bar.current?.style.setProperty('--held', s.held.toFixed(3))
    bar.current?.toggleAttribute('data-hot', s.held > 0.995)
  }
  // Fall back to zero after playback stops, then rest.
  useFrame(draw)
  return (
    <span ref={bar} className="level" data-orientation={orientation} role="img" aria-label={label}>
      <span className="level-fill" />
      <span className="level-held" />
    </span>
  )
}
