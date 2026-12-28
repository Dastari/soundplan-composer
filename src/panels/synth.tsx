// The synthesiser behind a channel: Soundplan's patch, with this channel's changes on top.
import { Button } from 'glass-ux/button'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { Switch } from 'glass-ux/switch'
import { produce } from 'immer'
import { mergeInstrument, PATCHES } from 'soundplan'
import type { Instrument, SongChannel } from 'soundplan'
import { useId, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { addResponse, curveOf, showParam } from '~/model/inserts'
import { clamp, round, type ChannelDraft } from '~/model/song'
import { editChannel } from '~/studio/commands'
import { IconPlus, IconTrash } from '~/studio/icons'
import { Canvas, drag } from '~/ui/canvas'
import { Knob, showPan, showPercent } from '~/ui/dial'

type Overrides = NonNullable<ChannelDraft['instrument']>
type Oscillator = Instrument['oscillators'][number]
type Set = (label: string, recipe: (o: Overrides) => void, key?: string) => void

export function Device({ title, end, wide, children }: { title: string; end?: ReactNode; wide?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <section className="device" aria-labelledby={id} data-wide={wide || undefined}>
      <header>
        <h3 id={id}>{title}</h3>
        {end}
      </header>
      {children}
    </section>
  )
}
const Knobs = ({ children }: { children: ReactNode }) => <div className="device-knobs">{children}</div>
const seconds = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`)
const cents = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} ct`
const hertz = (v: number) => showParam(v, 'Hz')
/** Times and rates feel even on a square curve. */
const square = (max: number) => ({ to: (v: number) => Math.sqrt(v / max), from: (p: number) => p * p * max })

export function SynthEditor({ channel }: { channel: SongChannel }) {
  const synth = mergeInstrument(PATCHES[channel.patch], channel.instrument)
  const set: Set = (label, recipe, key) => editChannel(label, (c) => recipe((c.instrument ??= {})), key && 'synth-' + key)
  const { amp, filter, vibrato, noise, pitchDrop, humanize } = synth
  const knob = (group: 'amp' | 'filter' | 'vibrato' | 'noise', name: string, label: string, value: number, max: number, more: Partial<Parameters<typeof Knob>[0]> = {}) => (
    <Knob
      {...{ label, value, min: 0, max, step: 0.01, ...more }}
      onChange={(v) => set(`Change ${label.toLowerCase()}`, (o) => void Object.assign((o[group] ??= {}), { [name]: v }), `${group}-${name}`)}
    />
  )
  const time = (max: number) => ({ step: 0.001, curve: square(max), format: seconds })
  const reset = (PATCHES[channel.patch] as Instrument)
  return (
    <div className="devices">
      <Oscillators list={synth.oscillators} set={set} />
      <Device title="Filter">
        <FilterGraph synth={synth} set={set} />
        <Segmented
          {...{ size: 'sm', value: filter.type }}
          aria-label="Filter type"
          options={[
            { value: 'lowpass', label: 'Low' },
            { value: 'bandpass', label: 'Band' },
            { value: 'highpass', label: 'High' },
          ]}
          onValueChange={(type) => set('Change filter type', (o) => void (o.filter = { ...o.filter, type: type as 'lowpass' }))}
        />
        <Knobs>
          {knob('filter', 'cutoffHz', 'Cutoff', filter.cutoffHz, 18000, { min: 40, step: 1, reset: reset.filter.cutoffHz, curve: curveOf({ min: 40, max: 18000, log: true }), format: hertz })}
          {knob('filter', 'q', 'Peak', filter.q, 18, { min: 0.1, step: 0.05, reset: reset.filter.q, format: (v) => v.toFixed(2) })}
          {knob('filter', 'envOctaves', 'Envelope', filter.envOctaves, 6, { min: -4, step: 0.05, origin: 0, reset: reset.filter.envOctaves, format: (v) => `${v.toFixed(1)} oct` })}
          {knob('filter', 'envDecay', 'Env decay', filter.envDecay, 4, { min: 0.005, reset: reset.filter.envDecay, ...time(4) })}
          {knob('filter', 'keyTrack', 'Key track', filter.keyTrack, 1, { reset: reset.filter.keyTrack, format: showPercent })}
          {knob('filter', 'velocityOctaves', 'Velocity', filter.velocityOctaves, 4, { step: 0.05, reset: reset.filter.velocityOctaves, format: (v) => `${v.toFixed(1)} oct` })}
        </Knobs>
      </Device>
      <Device title="Amplifier">
        <Envelope amp={amp} set={set} />
        <Knobs>
          {knob('amp', 'attack', 'Attack', amp.attack, 5, { min: 0.001, reset: reset.amp.attack, ...time(5) })}
          {knob('amp', 'decay', 'Decay', amp.decay, 5, { min: 0.005, reset: reset.amp.decay, ...time(5) })}
          {knob('amp', 'sustain', 'Sustain', amp.sustain, 1, { reset: reset.amp.sustain, format: showPercent })}
          {knob('amp', 'release', 'Release', amp.release, 8, { min: 0.005, reset: reset.amp.release, ...time(8) })}
          <Knob {...{ label: 'Velocity', value: synth.velocity, min: 0, max: 1, step: 0.01, reset: reset.velocity, format: showPercent }} onChange={(v) => set('Change velocity response', (o) => void (o.velocity = v), 'velocity')} />
          <Knob {...{ label: 'Trim', value: synth.gain, min: 0, max: 1.5, step: 0.01, reset: reset.gain, format: (v) => v.toFixed(2) }} onChange={(v) => set('Change trim', (o) => void (o.gain = v), 'gain')} />
        </Knobs>
        <label className="device-switch">
          <Switch size="sm" checked={!!synth.oneShot} onCheckedChange={(on) => set('Change one shot', (o) => void (o.oneShot = on))} />
          Ring out, whatever the note length
        </label>
      </Device>
      <Device
        title="Filter LFO"
        end={<Switch size="sm" aria-label="Filter LFO" checked={!!filter.lfo?.cents} onCheckedChange={(on) => set('Change filter LFO', (o) => void (o.filter = { ...o.filter, lfo: { rateHz: filter.lfo?.rateHz ?? 0.5, ...filter.lfo, cents: on ? 600 : 0 } }))} />}
      >
        <Wave shape={filter.lfo?.wave ?? 'sine'} depth={(filter.lfo?.cents ?? 0) / 4800} />
        <Knobs>
          <Knob
            {...{ label: 'Rate', value: filter.lfo?.rateHz ?? 0.5, min: 0.01, max: 20, step: 0.01, curve: curveOf({ min: 0.01, max: 20, log: true }), format: (v) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)} Hz` }}
            onChange={(v) => set('Change LFO rate', (o) => void (o.filter = { ...o.filter, lfo: { cents: 0, ...filter.lfo, rateHz: v } }), 'lfo-rate')}
          />
          <Knob
            {...{ label: 'Depth', value: filter.lfo?.cents ?? 0, min: 0, max: 4800, step: 10, format: (v) => `${(v / 1200).toFixed(1)} oct` }}
            onChange={(v) => set('Change LFO depth', (o) => void (o.filter = { ...o.filter, lfo: { rateHz: 0.5, ...filter.lfo, cents: v } }), 'lfo-depth')}
          />
        </Knobs>
        <WavePicker label="LFO wave" value={filter.lfo?.wave ?? 'sine'} onChange={(wave) => set('Change LFO wave', (o) => void (o.filter = { ...o.filter, lfo: { rateHz: 0.5, cents: 0, ...filter.lfo, wave } }))} />
      </Device>
      {vibrato && (
        <Device title="Vibrato">
          <Knobs>
            {knob('vibrato', 'rateHz', 'Rate', vibrato.rateHz, 12, { min: 0.1, step: 0.1, reset: reset.vibrato!.rateHz, format: (v) => `${v.toFixed(1)} Hz` })}
            {knob('vibrato', 'depthCents', 'Depth', vibrato.depthCents, 100, { step: 1, reset: reset.vibrato!.depthCents, format: cents })}
            {knob('vibrato', 'delay', 'Wait', vibrato.delay, 3, { reset: reset.vibrato!.delay, ...time(3) })}
          </Knobs>
        </Device>
      )}
      {noise && (
        <Device title="Breath noise">
          <Knobs>
            {knob('noise', 'gain', 'Level', noise.gain, 1, { step: 0.005, reset: reset.noise!.gain, curve: square(1), format: (v) => `${(v * 100).toFixed(1)} %` })}
            {knob('noise', 'filterHz', 'Tone', noise.filterHz, 16000, { min: 60, step: 10, reset: reset.noise!.filterHz, curve: curveOf({ min: 60, max: 16000, log: true }), format: hertz })}
            {knob('noise', 'q', 'Width', noise.q, 12, { min: 0.1, step: 0.1, reset: reset.noise!.q, format: (v) => v.toFixed(1) })}
            {knob('noise', 'decay', 'Decay', noise.decay, 4, { reset: reset.noise!.decay, ...time(4), format: (v) => (v ? seconds(v) : 'Held') })}
          </Knobs>
        </Device>
      )}
      <Device title="Pitch drop">
        <Knobs>
          <Knob {...{ label: 'Start', value: pitchDrop?.cents ?? 0, min: -2400, max: 4800, step: 1, origin: 0, reset: reset.pitchDrop?.cents ?? 0, format: cents }} onChange={(v) => set('Change pitch drop', (o) => void (o.pitchDrop = { cents: v, seconds: pitchDrop?.seconds ?? 0.05 }), 'drop')} />
          <Knob {...{ label: 'Time', value: pitchDrop?.seconds ?? 0.05, min: 0.001, max: 2, ...time(2) }} onChange={(v) => set('Change pitch drop', (o) => void (o.pitchDrop = { cents: pitchDrop?.cents ?? 0, seconds: v }), 'drop-time')} />
        </Knobs>
      </Device>
      <Device title="Human feel">
        <Knobs>
          <Knob {...{ label: 'Timing', value: humanize.timingMs, min: 0, max: 40, step: 0.5, reset: reset.humanize.timingMs, format: (v) => `±${v} ms` }} onChange={(v) => set('Change timing feel', (o) => void (o.humanize = { ...o.humanize, timingMs: v }), 'human-time')} />
          <Knob {...{ label: 'Velocity', value: humanize.velocity, min: 0, max: 0.4, step: 0.005, reset: reset.humanize.velocity, format: (v) => `±${(v * 100).toFixed(0)} %` }} onChange={(v) => set('Change velocity feel', (o) => void (o.humanize = { ...o.humanize, velocity: v }), 'human-velocity')} />
        </Knobs>
      </Device>
    </div>
  )
}

const WAVES = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'sawtooth', label: 'Saw' },
  { value: 'square', label: 'Square' },
] as const
type WaveName = (typeof WAVES)[number]['value']
const sampleWave = (wave: string, x: number) => {
  const p = x - Math.floor(x)
  if (wave === 'triangle') return p < 0.25 ? p * 4 : p < 0.75 ? 2 - p * 4 : p * 4 - 4
  if (wave === 'sawtooth') return p < 0.5 ? p * 2 : p * 2 - 2
  if (wave === 'square') return p < 0.5 ? 1 : -1
  return Math.sin(p * Math.PI * 2)
}
const WavePicker = ({ label, value, onChange }: { label: string; value: string; onChange: (wave: WaveName) => void }) => (
  <Segmented size="sm" iconOnly aria-label={label} options={WAVES.map((w) => ({ value: w.value, label: w.label, icon: <WaveIcon wave={w.value} /> }))} value={value as WaveName} onValueChange={(v) => onChange(v as WaveName)} />
)
const WaveIcon = ({ wave }: { wave: string }) => (
  <svg className="wave-icon" viewBox="0 0 20 12" aria-hidden>
    <path d={Array.from({ length: 41 }, (_, i) => `${i ? 'L' : 'M'}${(1 + (i / 40) * 18).toFixed(1)} ${(6 - sampleWave(wave, i / 40.01) * 4.5).toFixed(1)}`).join('')} />
  </svg>
)
function Wave({ shape, depth = 1, oscillator }: { shape: string; depth?: number; oscillator?: Oscillator }) {
  return (
    <div className="device-graph">
      <Canvas
        aria-hidden
        draw={(g, { width, height }, t) => {
          g.strokeStyle = t.wellLine
          g.beginPath()
          g.moveTo(0, height / 2)
          g.lineTo(width, height / 2)
          g.stroke()
          const table = oscillator?.table
          const curves = table?.length ? table : [null]
          curves.forEach((partials, k) => {
            const values = Array.from({ length: Math.ceil(width) + 1 }, (_, i) => {
              const x = (i / width) * 2
              if (partials) return partials.reduce((sum, a, n) => sum + a * Math.sin(x * Math.PI * 2 * (n + 1)), 0)
              const { fm } = oscillator ?? {}
              return fm ? Math.sin(x * Math.PI * 2 + fm.index * Math.sin(x * Math.PI * 2 * fm.ratio)) : sampleWave(shape, x)
            })
            const top = partials ? Math.max(1e-6, ...values.map(Math.abs)) : 1
            g.beginPath()
            values.forEach((v, i) => g.lineTo(i, height / 2 - (v / top) * depth * (height / 2 - 6)))
            g.strokeStyle = t.accent
            g.globalAlpha = table ? 0.35 + (0.65 * (k + 1)) / curves.length : 1
            g.lineWidth = 1.5
            g.stroke()
          })
          g.globalAlpha = 1
        }}
      />
    </div>
  )
}

function Oscillators({ list, set }: { list: Instrument['oscillators']; set: Set }) {
  const change = (label: string, recipe: (list: import('immer').Draft<Oscillator>[]) => void, key?: string) =>
    set(label, (o) => void (o.oscillators = produce(list as Oscillator[], recipe) as typeof o.oscillators), key)
  return (
    <>
      {list.map((oscillator, i) => {
        const kind = oscillator.table ? 'table' : oscillator.fm ? 'fm' : oscillator.wave
        const knob = (name: 'ratio' | 'detuneCents' | 'gain' | 'decay' | 'pan' | 'scanHz', label: string, value: number, more: Partial<Parameters<typeof Knob>[0]>) => (
          <Knob {...{ label, value, min: 0, max: 1, step: 0.01, ...more }} onChange={(v) => change(`Change oscillator ${label.toLowerCase()}`, (l) => void (l[i]![name] = v), `osc-${i}-${name}`)} />
        )
        const setKind = (next: string) =>
          change('Change oscillator', (l) => {
            const o = l[i]!
            delete o.table
            delete o.scanHz
            delete o.fm
            o.wave = 'sine'
            if (next === 'table') {
              o.table = [[1, 0.5, 0.33, 0.25, 0.2, 0.17], [1, 0, 0.33, 0, 0.2, 0]]
              o.scanHz = 0.15
            } else if (next === 'fm') o.fm = { ratio: 2, index: 1.5, decay: 0.5 }
            else o.wave = next as WaveName
          })
        return (
          <Device
            key={i}
            title={`Oscillator ${i + 1}`}
            end={
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Remove oscillator' }} aria-label={`Remove oscillator ${i + 1}`} {...(list.length > 1 ? {} : { disabledReason: 'A synth needs one oscillator' })} onClick={() => change('Remove oscillator', (l) => void l.splice(i, 1))} />
            }
          >
            {kind === 'table' ? <Partials oscillator={oscillator} change={(label, recipe, key) => change(label, (l) => recipe(l[i]!), key && `osc-${i}-${key}`)} /> : <Wave shape={oscillator.wave} oscillator={oscillator} />}
            <Select
              {...{ size: 'sm', width: 'full', value: kind }}
              aria-label={`Oscillator ${i + 1} wave`}
              options={[...WAVES.map((w) => ({ value: w.value as string, label: w.label })), { value: 'fm', label: 'FM' }, { value: 'table', label: 'Wavetable' }]}
              onValueChange={(v) => v && setKind(v)}
            />
            <Knobs>
              {knob('gain', 'Level', oscillator.gain ?? 1, { max: 1.5, reset: 1, format: showPercent })}
              {knob('ratio', 'Ratio', oscillator.ratio ?? 1, { min: 0.125, max: 16, step: 0.005, reset: 1, curve: curveOf({ min: 0.125, max: 16, log: true }), format: (v) => `× ${Number(v.toFixed(3))}` })}
              {knob('detuneCents', 'Detune', oscillator.detuneCents ?? 0, { min: -100, max: 100, step: 1, origin: 0, reset: 0, format: cents })}
              {knob('pan', 'Pan', oscillator.pan ?? 0, { min: -1, max: 1, origin: 0, reset: 0, format: showPan })}
              <Knob
                {...{ label: 'Decay', value: oscillator.decay ?? 0, min: 0, max: 6, step: 0.005, reset: 0, curve: square(6), format: (v) => (v ? seconds(v) : 'Held') }}
                onChange={(v) => change('Change oscillator decay', (l) => void (v ? (l[i]!.decay = v) : delete l[i]!.decay), `osc-${i}-decay`)}
              />
              {oscillator.table && knob('scanHz', 'Scan', oscillator.scanHz ?? 0, { max: 8, step: 0.01, curve: square(8), format: (v) => `${v.toFixed(2)} Hz` })}
              {oscillator.fm && (
                <>
                  <Knob {...{ label: 'FM ratio', value: oscillator.fm.ratio, min: 0.1, max: 16, step: 0.005, curve: curveOf({ min: 0.1, max: 16, log: true }), format: (v) => `× ${Number(v.toFixed(3))}` }} onChange={(v) => change('Change FM ratio', (l) => void (l[i]!.fm!.ratio = v), `osc-${i}-fmr`)} />
                  <Knob {...{ label: 'FM depth', value: oscillator.fm.index, min: 0, max: 12, step: 0.05, format: (v) => v.toFixed(2) }} onChange={(v) => change('Change FM depth', (l) => void (l[i]!.fm!.index = v), `osc-${i}-fmi`)} />
                  <Knob {...{ label: 'FM decay', value: oscillator.fm.decay, min: 0.01, max: 6, step: 0.005, curve: square(6), format: seconds }} onChange={(v) => change('Change FM decay', (l) => void (l[i]!.fm!.decay = v), `osc-${i}-fmd`)} />
                </>
              )}
            </Knobs>
          </Device>
        )
      })}
      {list.length < 6 && (
        <button type="button" className="device device-add" onClick={() => change('Add oscillator', (l) => void l.push({ wave: 'sawtooth', gain: 0.5, detuneCents: 7 }))}>
          <IconPlus />
          Oscillator
        </button>
      )}
    </>
  )
}

const BARS = 24
/** Draw the harmonics of each frame. The oscillator scans from frame to frame. */
function Partials({ oscillator, change }: { oscillator: Oscillator; change: (label: string, recipe: (o: import('immer').Draft<Oscillator>) => void, key?: string) => void }) {
  const [picked, setFrame] = useState(0)
  const table = oscillator.table!
  const frame = Math.min(picked, table.length - 1)
  const partials = table[frame]!
  const count = Math.max(BARS, partials.length)
  const [cursor, setCursor] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const last = useRef<{ index: number; value: number } | null>(null)
  const put = (index: number, value: number) =>
    change(
      'Draw harmonics',
      (o) => {
        const list = [...(o.table![frame] ?? [])]
        while (list.length <= index) list.push(0)
        list[index] = round(clamp(value, 0, 1), 2)
        while (list.length > 1 && !list.at(-1)) list.pop()
        // A frame without any sound cannot be scaled to full level.
        if (!list.some((v) => v > 0)) list[0] = 0.01
        o.table![frame] = list
      },
      'partials-' + frame,
    )
  const point = (e: { clientX: number; clientY: number }) => {
    const { left, top, width, height } = box.current!.getBoundingClientRect()
    const index = clamp(Math.floor(((e.clientX - left) / width) * count), 0, count - 1)
    const value = clamp(1 - (e.clientY - top - 4) / (height - 8), 0, 1)
    const prior = last.current
    last.current = { index, value }
    setCursor(index)
    // A quick stroke skips bars. Fill the ones between.
    if (prior && Math.abs(prior.index - index) > 1)
      for (let k = Math.min(prior.index, index) + 1; k < Math.max(prior.index, index); k++) put(k, prior.value + ((value - prior.value) * (k - prior.index)) / (index - prior.index))
    put(index, value)
  }
  return (
    <>
      <div
        ref={box}
        className="device-graph"
        role="slider"
        tabIndex={0}
        aria-label={`Harmonic ${cursor + 1} of frame ${frame + 1}`}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((partials[cursor] ?? 0) * 100)}
        onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return
          last.current = null
          point(e)
          drag(e, point)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setCursor(Math.min(count - 1, cursor + 1))
          else if (e.key === 'ArrowLeft') setCursor(Math.max(0, cursor - 1))
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') put(cursor, (partials[cursor] ?? 0) + (e.key === 'ArrowUp' ? 0.05 : -0.05))
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <Canvas
          aria-hidden
          draw={(g, { width, height }, t) => {
            const wide = width / count
            for (let i = 0; i < count; i++) {
              const v = partials[i] ?? 0
              g.fillStyle = t.wellLine
              g.fillRect(i * wide + 1, 4, Math.max(1, wide - 2), height - 8)
              g.fillStyle = i === cursor ? t.accentText : t.accent
              g.fillRect(i * wide + 1, 4 + (1 - v) * (height - 8), Math.max(1, wide - 2), v * (height - 8))
            }
          }}
        />
      </div>
      <div className="device-frames" role="group" aria-label="Frames">
        <Segmented size="sm" aria-label="Frame" options={table.map((_, k) => ({ value: String(k), label: String(k + 1) }))} value={String(frame)} onValueChange={(v) => setFrame(Number(v))} />
        <Button
          {...{ size: 'sm', variant: 'ghost', icon: <IconPlus />, tooltip: 'Add a frame' }}
          aria-label="Add a frame"
          {...(table.length < 8 ? {} : { disabledReason: 'Eight frames at most' })}
          onClick={() => {
            change('Add frame', (o) => void o.table!.splice(frame + 1, 0, [...partials]))
            setFrame(frame + 1)
          }}
        />
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Remove this frame' }} aria-label="Remove this frame" {...(table.length > 1 ? {} : { disabledReason: 'The last frame' })} onClick={() => change('Remove frame', (o) => void o.table!.splice(frame, 1))} />
      </div>
    </>
  )
}

/** The amplifier envelope. Its corners drag. The knobs below set the same values. */
function Envelope({ amp, set }: { amp: Instrument['amp']; set: Set }) {
  const box = useRef<HTMLDivElement>(null)
  // Each stage gets a third at most, on the square curve its knob uses.
  const stage = (v: number, max: number) => Math.sqrt(clamp(v, 0, max) / max)
  const layout = (width: number, height: number) => {
    const third = (width - 12) / 3.6
    const a = 6 + stage(amp.attack, 5) * third
    const d = a + 4 + stage(amp.decay, 5) * third
    const s = d + third * 0.55
    const r = s + 4 + stage(amp.release, 8) * third
    const y = height - 6 - amp.sustain * (height - 14)
    return { a, d, s, r, y, third, top: 8, floor: height - 6 }
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const rect = box.current!.getBoundingClientRect()
    const at = layout(rect.width, rect.height)
    const x = e.clientX - rect.left
    const grips = { attack: at.a, decay: at.d, release: at.r }
    const name = (Object.keys(grips) as (keyof typeof grips)[]).reduce((best, k) => (Math.abs(grips[k] - x) < Math.abs(grips[best] - x) ? k : best))
    const max = name === 'release' ? 8 : 5
    const zero = name === 'attack' ? 6 : name === 'decay' ? at.a + 4 : at.s + 4
    drag(e, (m) => {
      const value = round(Math.max(0.001, clamp((m.clientX - rect.left - zero) / at.third, 0, 1) ** 2 * max))
      set(
        `Change ${name}`,
        (o) => {
          o.amp = { ...o.amp, [name]: value }
          if (name === 'decay') o.amp.sustain = round(clamp((at.floor - (m.clientY - rect.top)) / (at.floor - at.top), 0, 1), 2)
        },
        'env-' + name,
      )
    })
  }
  return (
    <div className="device-graph" data-drag ref={box} onPointerDown={down}>
      <Canvas
        aria-hidden
        draw={(g, { width, height }, t) => {
          const { a, d, s, r, y, top, floor } = layout(width, height)
          g.beginPath()
          g.moveTo(6, floor)
          g.lineTo(a, top)
          g.quadraticCurveTo(a + (d - a) * 0.3, y, d, y)
          g.lineTo(s, y)
          g.quadraticCurveTo(s + (r - s) * 0.3, floor, r, floor)
          g.globalAlpha = 0.18
          g.fillStyle = t.accent
          g.fill()
          g.globalAlpha = 1
          g.strokeStyle = t.accent
          g.lineWidth = 1.5
          g.stroke()
          for (const [x, v] of [[a, top], [d, y], [r, floor]] as const) {
            g.fillStyle = t.well
            g.beginPath()
            g.arc(x, v, 4, 0, 7)
            g.fill()
            g.stroke()
          }
        }}
      />
    </div>
  )
}

/** The filter at middle C, at rest and at the top of its envelope. Drag for cutoff and peak. */
function FilterGraph({ synth: { filter }, set }: { synth: Instrument; set: Set }) {
  const box = useRef<HTMLDivElement>(null)
  const [low, high] = [30, 18000]
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const rect = box.current!.getBoundingClientRect()
    const start = { x: e.clientX, y: e.clientY, cutoff: filter.cutoffHz, q: filter.q }
    drag(e, (m) =>
      set(
        'Change filter',
        (o) => {
          const cutoffHz = Math.round(clamp(start.cutoff * (high / low) ** ((m.clientX - start.x) / rect.width), 40, high))
          const q = round(clamp(start.q * 2 ** ((start.y - m.clientY) / 40), 0.1, 18), 2)
          o.filter = { ...o.filter, cutoffHz, q }
        },
        'filter-drag',
      ),
    )
  }
  return (
    <div className="device-graph" data-drag ref={box} onPointerDown={down}>
      <Canvas
        aria-hidden
        draw={(g, { width, height }, t) => {
          const points = Math.max(2, Math.ceil(width / 2))
          const frequencies = Float32Array.from({ length: points }, (_, i) => low * (high / low) ** (i / (points - 1)))
          g.fillStyle = t.wellLine
          for (const f of [100, 1000, 10000]) g.fillRect(Math.round((Math.log(f / low) / Math.log(high / low)) * width), 0, 1, height)
          const curve = (cutoff: number) => {
            const response = addResponse(new Float32Array(points), frequencies, filter.type, clamp(cutoff, 20, 20000), filter.q)
            g.beginPath()
            response.forEach((db, i) => g.lineTo((i / (points - 1)) * width, clamp(height * 0.38 - (db / 48) * height, -4, height + 4)))
          }
          if (Math.abs(filter.envOctaves) > 0.05) {
            curve(filter.cutoffHz * 2 ** filter.envOctaves)
            g.strokeStyle = t.faint
            g.setLineDash([3, 3])
            g.stroke()
            g.setLineDash([])
          }
          curve(filter.cutoffHz)
          g.strokeStyle = t.accent
          g.lineWidth = 1.5
          g.stroke()
          g.lineTo(width, height)
          g.lineTo(0, height)
          g.globalAlpha = 0.18
          g.fillStyle = t.accent
          g.fill()
          g.globalAlpha = 1
        }}
      />
    </div>
  )
}
