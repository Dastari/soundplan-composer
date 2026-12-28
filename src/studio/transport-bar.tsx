import { Button } from 'glass-ux/button'
import { Segmented } from 'glass-ux/segmented'
import { useEffect, useRef, type ReactNode } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { barAt, barStart, clamp, clockLabel, keyIn, keyName, positionLabel, timingOf } from '~/model/song'
import { Num } from '~/ui/bits'
import { useFrame } from '~/ui/canvas'
import { Knob, showLevel } from '~/ui/dial'
import { LevelBar } from '~/ui/meter'
import { ACTIONS, keysOf } from './actions'
import { showDialog } from './ui-state'
import { IconCountIn, IconFollow, IconMetronome, IconPause, IconPlay, IconRecord, IconRepeat, IconSkipBack, IconStop, IconVolume } from './icons'
import { editSong, setStudio, studio, useSong, useStudio, type Rendering } from './store'

function Toggle({ id, on, icon, label = ACTIONS[id]!.label, tone }: { id: string; on: boolean; icon: ReactNode; label?: string; tone?: 'danger' }) {
  const keys = keysOf(id)
  return (
    <Button
      {...{ size: 'sm', icon, variant: on ? (tone === 'danger' ? 'danger-soft' : 'soft') : 'ghost', tooltip: label }}
      {...(keys ? { shortcut: keys } : {})}
      aria-label={label}
      aria-pressed={on}
      onClick={() => void ACTIONS[id]!.run()}
    />
  )
}

/** The display in the middle of the bar. Written straight to the page, so playback never renders React. */
function Display() {
  const place = useRef<HTMLSpanElement>(null)
  const time = useRef<HTMLSpanElement>(null)
  const meter = useRef<HTMLSpanElement>(null)
  const pace = useRef<HTMLSpanElement>(null)
  const key = useRef<HTMLSpanElement>(null)
  const song = useSong()
  const { loop, loopOn } = useStudio()
  const section = useTransport((s) => s.section)
  const queued = useTransport((s) => s.queued)
  const mapped = !!song.tempo?.length
  const timing = timingOf(song)
  const write = (node: HTMLSpanElement | null, text: string) => {
    if (node && node.textContent !== text) node.textContent = text
  }
  useFrame(() => {
    const step = clamp(engine.position(), 0, Math.max(0, timing.lengthSteps - 1e-6))
    const seconds = timing.secondsAt(step)
    write(place.current, positionLabel(timing, step))
    write(time.current, clockLabel(seconds))
    const beat = timing.beatAt(step)
    const bar = barAt(timing, step)
    write(meter.current, `${Math.round((barStart(timing, bar + 1) - barStart(timing, bar)) / beat)}/${Math.round((4 * song.stepsPerBeat) / beat)}`)
    const named = keyIn(song, bar)
    write(key.current, named ? keyName(named) : 'Not set')
    if (mapped) write(pace.current, `${(60 / (timing.secondsAt(step + song.stepsPerBeat) - seconds)).toFixed(1)} now`)
  })
  const range = queued
    ? `${queued} next`
    : section
      ? section
      : !loopOn
        ? 'Off'
        : loop
          ? `${barAt(timing, loop.from) + 1} – ${barAt(timing, loop.to - 1) + 1}`
          : 'Song'
  const settings = () => showDialog('song')
  return (
    <div className="display" role="group" aria-label="Position and tempo">
      <div className="display-clock" role="timer" aria-label="Playback position">
        <span ref={place} className="display-place" />
        <span ref={time} className="display-time" />
      </div>
      <div className="display-cell" data-cell="tempo">
        <span className="display-label">{mapped ? 'Base' : 'Tempo'}</span>
        <Num
          {...{ label: mapped ? 'Base tempo, scales the tempo map' : 'Tempo', value: song.bpm, min: 20, max: 400, step: 1, unit: 'BPM', digits: 2 }}
          onChange={(v) =>
            v &&
            editSong(
              'Change tempo',
              (s) => {
                const ratio = v / s.bpm
                s.bpm = v
                for (const t of s.tempo ?? []) t[1] = clamp(t[1] * ratio, 20, 400)
              },
              'tempo',
            )
          }
        />
        {mapped && <span ref={pace} className="display-now" />}
      </div>
      <button type="button" className="display-cell" data-cell="meter" onClick={settings} aria-description="Open song settings">
        <span className="display-label">Time</span>
        <span ref={meter} className="display-value" />
      </button>
      <button type="button" className="display-cell" data-cell="key" onClick={settings} aria-description="Open song settings">
        <span className="display-label">Key</span>
        <span ref={key} className="display-value" />
      </button>
      <button
        type="button"
        className="display-cell"
        data-cell="range"
        data-on={loopOn || section !== null || undefined}
        onClick={() => void ACTIONS['play.loop']!.run()}
        aria-description="Turn the loop on or off"
      >
        <span className="display-label">{section || queued ? 'Section' : 'Loop bars'}</span>
        <span className="display-value">{range}</span>
      </button>
    </div>
  )
}

const RENDERINGS: { value: Rendering; label: string }[] = [
  { value: 'notes', label: 'Notes' },
  { value: 'recording', label: 'Recording' },
  { value: 'both', label: 'Both' },
]

export function TransportBar() {
  const playing = useTransport((s) => s.playing)
  const loading = useTransport((s) => s.loading)
  const monitor = useTransport((s) => s.monitor)
  const recording = useSong().recording
  const { source, loopOn, metronome, countIn, armed, follow } = useStudio()
  const sounding = useTransport((s) => s.playing || s.file !== null)
  const busy = !playing && loading !== null
  useEffect(() => {
    const show = () =>
      engine.context && document.hidden === false && engine.context.state === 'suspended' && useTransport.getState().playing && void engine.context.resume()
    document.addEventListener('visibilitychange', show)
    return () => document.removeEventListener('visibilitychange', show)
  }, [])
  return (
    <div className="transport" role="toolbar" aria-label="Transport">
      <div className="transport-start">
        <div className="transport-group">
          <Button
            size="sm"
            variant="ghost"
            icon={<IconSkipBack />}
            aria-label="Go to the start"
            tooltip="Go to the start"
            shortcut={keysOf('play.start')!}
            onClick={() => engine.seek(0)}
          />
          <Button
            {...{ size: 'sm', variant: playing || busy ? 'secondary' : 'primary', icon: playing || busy ? <IconPause /> : <IconPlay />, shortcut: 'space' }}
            aria-label={playing || busy ? 'Pause' : 'Play'}
            tooltip={busy ? `Loading ${loading.done} of ${loading.total} samples` : playing ? 'Pause' : 'Play'}
            onClick={() => void engine.toggle()}
            className="transport-play"
          />
          <Button
            {...{ size: 'sm', variant: 'ghost', icon: <IconStop />, tooltip: 'Stop', shortcut: keysOf('play.stop')! }}
            aria-label="Stop"
            onClick={() => engine.stop()}
          />
          <Toggle id="play.record" on={armed} icon={<IconRecord />} tone="danger" />
          <Toggle id="play.loop" on={loopOn} icon={<IconRepeat />} />
        </div>
        <div className="transport-group transport-extra">
          <Toggle id="play.metronome" on={metronome} icon={<IconMetronome />} />
          <Toggle id="play.count" on={countIn} icon={<IconCountIn />} />
          <Toggle id="play.follow" on={follow} icon={<IconFollow />} />
        </div>
      </div>
      <Display />
      <div className="transport-end">
        <div className="transport-source">
          <Segmented
            size="sm"
            aria-label="What plays"
            options={RENDERINGS.map((r) => ({ ...r, disabled: r.value !== 'notes' && !recording?.length }))}
            value={recording?.length ? source : 'notes'}
            onValueChange={(value) => setStudio({ source: value })}
          />
        </div>
        <div className="transport-meters" aria-hidden>
          <LevelBar {...{ live: sounding, label: 'Left', orientation: 'horizontal' }} read={() => engine.master?.read().left ?? 0} />
          <LevelBar {...{ live: sounding, label: 'Right', orientation: 'horizontal' }} read={() => engine.master?.read().right ?? 0} />
        </div>
        <div className="transport-level">
          <IconVolume aria-hidden className="transport-icon" />
          <Knob
            {...{ label: 'Listening level', value: monitor, min: 0, max: 1.5, step: 0.01, reset: 1, caption: false, format: showLevel }}
            onChange={(v) => engine.setMonitor(v)}
          />
        </div>
      </div>
    </div>
  )
}
export const barOf = (step: number) => barAt(timingOf(studio().doc.song), step) + 1
