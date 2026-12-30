import { Button } from 'glass-ux/button'
import { Popover } from 'glass-ux/popover'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { SongChannel, SongSource } from 'soundplan'
import { engine, useTransport } from '~/audio/engine'
import { channelLabel, soundName, hueOf, lookOf } from '~/model/song'
import type { StripDraft } from '~/model/strip'
import { IconLevels, IconPlus, IconTrash, IconWaves } from '~/studio/icons'
import { openLane } from '~/studio/lanes'
import { editSong, selectChannel, selectLayer, useSong, useStudio } from '~/studio/store'
import { showPanel } from '~/studio/ui-state'
import { Num, PanelBar, Prop, PropNum } from '~/ui/bits'
import { Canvas, useFrame, type Draw } from '~/ui/canvas'
import { Amp } from '~/ui/amp'
import { Chain } from '~/ui/chain'
import { DialValue, Fader, Knob, levelCurve, showLevel, showPan, showPercent } from '~/ui/dial'
import { LevelBar } from '~/ui/meter'
import { partVar, type Theme } from '~/ui/theme'
import { AddPart } from './arrange'
import { MonitorButtons } from './tracker'

type View = 'inserts' | 'sends' | 'spectrum'
const MARKS = [6, 0, -6, -12, -24, -48]
/** Fader scale. The marks sit where the cap points. */
function Scale() {
  return (
    <span className="strip-scale" aria-hidden>
      {MARKS.map((db) => (
        <span key={db} style={{ bottom: `${levelCurve.to(10 ** (db / 20)) * 100}%` }}>
          {db > 0 ? `+${db}` : String(db).replace('-', '−')}
        </span>
      ))}
    </span>
  )
}

function Strip({
  name, title, mark, colour, selected, onSelect, inserts, sends, monitor, pan, fader, foot,
}: {
  name: string
  title: string
  mark: ReactNode
  colour: string
  selected?: boolean
  onSelect?: () => void
  inserts?: ReactNode
  sends?: ReactNode
  monitor?: ReactNode
  pan?: ReactNode
  fader: ReactNode
  foot?: ReactNode
}) {
  return (
    <section className="strip" aria-label={name} data-selected={selected || undefined} style={{ '--part': colour } as CSSProperties}>
      <header>
        <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={name}>
          <span className="strip-mark">{mark}</span>
          <span className="strip-name">{title}</span>
        </button>
      </header>
      <div className="strip-inserts">{inserts}</div>
      <div className="strip-sends">{sends}</div>
      <div className="strip-monitor">{monitor}</div>
      <div className="strip-pan">{pan}</div>
      <div className="strip-fader">{fader}</div>
      <div className="strip-foot">{foot}</div>
    </section>
  )
}

type ChannelDraft = import('~/model/song').ChannelDraft
const SENDS = [
  ['reverb', 'Reverb'],
  ['chorus', 'Chorus'],
  ['delay', 'Delay'],
] as const

function ChannelStrip({ channel, index, playing }: { channel: SongChannel; index: number; playing: boolean }) {
  const selected = useStudio((s) => s.focus === 'channel' && s.channel === index)
  const song = useSong()
  const name = channelLabel(channel, index)
  const drawn = Object.keys(channel.automation ?? {})
  const change = (label: string, recipe: (c: ChannelDraft) => void, key?: string) => editSong(label, (s) => recipe(s.channels[index]!), key && `${key}-ch${index}`)
  const follows = (id: string, what: string) => (drawn.includes(id) ? { disabledReason: `${what} follows its automation` } : {})
  const buses = Object.keys(song.buses ?? {})
  return (
    <Strip
      {...{ name, title: lookOf(channel).label || soundName(channel.sample ?? channel.patch), mark: String(index + 1).padStart(2, '0'), colour: partVar(hueOf(song, index)), selected }}
      onSelect={() => selectChannel(index)}
      inserts={
        <>
          {channel.sample && <Amp index={index} />}
          <Chain
            {...{ owner: name, inserts: channel.inserts, drawn }}
            edit={(label, recipe, key) => change(label, (c) => recipe(c as StripDraft), key)}
            onAutomate={(id) => {
              selectChannel(index)
              openLane('part', id)
              showPanel('automation')
            }}
          />
          <Parallel channel={channel} name={name} change={change} />
        </>
      }
      sends={SENDS.map(([key, label]) => (
        <Knob
          key={key}
          {...{ label, value: channel.sends?.[key] ?? 0, min: 0, max: 1, step: 0.01, reset: 0, format: showPercent, colour: 'var(--display-ink)' }}
          {...follows(key, `${label} send`)}
          onChange={(v) => change('Change send', (c) => void (c.sends = { ...c.sends, [key]: v }), 'send-' + key)}
        />
      ))}
      monitor={<MonitorButtons kind="channels" index={index} name={name} />}
      pan={
        <Knob
          {...{ label: 'Pan', value: channel.pan ?? 0, min: -1, max: 1, step: 0.01, origin: 0, reset: 0, format: showPan, colour: 'var(--fg)' }}
          {...follows('pan', 'Pan')}
          onChange={(v) => change('Change pan', (c) => void (c.pan = v), 'pan')}
        />
      }
      fader={
        <>
          <Scale />
          <Fader {...{ label: `${name} level`, value: channel.vol, min: 0, max: 2, step: 0.005, reset: 0.7, curve: levelCurve, format: showLevel, colour: 'var(--part)' }} onChange={(v) => change('Change level', (c) => void (c.vol = v), 'vol')} />
          <LevelBar {...{ live: playing, label: `${name} meter` }} read={() => engine.levelOf('channel', index)} />
        </>
      }
      foot={
        <>
          <DialValue
            {...{ className: 'strip-value', label: `${name} level`, value: channel.vol, min: 0, max: 2, step: 0.005, reset: 0.7, format: showLevel }}
            onChange={(v) => change('Change level', (c) => void (c.vol = v), 'vol')}
          />
          <Select
            {...{ size: 'sm', width: 'full' }}
            aria-label={`${name} output`}
            value={channel.bus && buses.includes(channel.bus) ? channel.bus : 'main'}
            options={[{ value: 'main', label: 'Master' }, ...buses.map((b) => ({ value: 'bus:' + b, label: b }))].map((o) => (o.value.startsWith('bus:') ? { value: o.label, label: o.label } : o))}
            onValueChange={(v) =>
              change('Change output', (c) => {
                if (!v || v === 'main') delete c.bus
                else c.bus = v
              })
            }
          />
        </>
      }
    />
  )
}

/** A second chain from the same input, blended under the first. */
function Parallel({ channel, name, change }: { channel: SongChannel; name: string; change: (label: string, recipe: (c: ChannelDraft) => void, key?: string) => void }) {
  const { parallel } = channel
  if (!parallel)
    return channel.inserts?.length ? (
      <button type="button" className="chain-link" onClick={() => change('Add parallel chain', (c) => void (c.parallel = { mix: 0.3, inserts: [] }))}>
        Parallel
      </button>
    ) : null
  return (
    <div className="chain-parallel">
      <Popover.Root>
        <Popover.Trigger className="chain-link">{`Parallel ${showPercent(parallel.mix)}`}</Popover.Trigger>
        <Popover.Popup title="Parallel chain" side="right" align="start" size="sm">
          <div className="chain-knobs">
            <Knob {...{ label: 'Mix', value: parallel.mix, min: 0, max: 1, step: 0.01, reset: 0.3, format: showPercent }} onChange={(v) => change('Change parallel mix', (c) => void (c.parallel!.mix = v), 'parallel')} />
          </div>
          <div className="chain-actions">
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }} onClick={() => change('Remove parallel chain', (c) => void delete c.parallel)}>
              Remove
            </Button>
          </div>
        </Popover.Popup>
      </Popover.Root>
      <Chain
        {...{ owner: `${name}, parallel`, inserts: parallel.inserts }}
        edit={(label, recipe, key) =>
          change(
            label,
            (c) => {
              recipe(c.parallel as StripDraft)
              c.parallel!.inserts ??= []
            },
            key && 'parallel-' + key,
          )
        }
      />
    </div>
  )
}

type Layer = NonNullable<SongSource['recording']>[number]
function LayerStrip({ layer, index, colour, playing }: { layer: Layer; index: number; colour: string; playing: boolean }) {
  const selected = useStudio((s) => s.focus === 'layer' && s.layer === index)
  const drawn = Object.keys(layer.automation ?? {})
  type Draft = NonNullable<import('~/model/song').SongDraft['recording']>[number]
  const change = (label: string, recipe: (l: Draft) => void, key?: string) => editSong(label, (s) => recipe(s.recording![index]!), key && `${key}-layer${index}`)
  const level = layer.gain ?? 1
  return (
    <Strip
      {...{ name: layer.name, title: layer.name, mark: <IconWaves size="sm" />, colour, selected }}
      onSelect={() => selectLayer(index)}
      inserts={
        <Chain
          {...{ owner: layer.name, inserts: layer.inserts, drawn }}
          edit={(label, recipe, key) => change(label, (l) => recipe(l as StripDraft), key)}
          onAutomate={(id) => {
            selectLayer(index)
            openLane('part', id)
            showPanel('automation')
          }}
        />
      }
      sends={
        <>
          <Knob {...{ label: 'Bed', value: layer.floor, min: 0, max: 1, step: 0.01, reset: 1, format: showPercent, colour: 'var(--display-ink)' }} onChange={(v) => change('Change level at rest', (l) => void (l.floor = v), 'floor')} />
          <Knob {...{ label: 'Full', value: layer.ceiling ?? 1, min: 0, max: 1, step: 0.01, reset: 1, format: showPercent, colour: 'var(--display-ink)' }} onChange={(v) => change('Change level at full intensity', (l) => void (l.ceiling = v), 'ceiling')} />
        </>
      }
      monitor={<MonitorButtons kind="layers" index={index} name={layer.name} />}
      pan={
        <Knob
          {...{ label: 'Pan', value: layer.pan ?? 0, min: -1, max: 1, step: 0.01, origin: 0, reset: 0, format: showPan, colour: 'var(--fg)' }}
          {...(drawn.includes('pan') ? { disabledReason: 'Pan follows its automation' } : {})}
          onChange={(v) => change('Change pan', (l) => void (l.pan = v), 'pan')}
        />
      }
      fader={
        <>
          <Scale />
          <Fader
            {...{ label: `${layer.name} level`, value: level, min: 0, max: 2, step: 0.005, reset: 1, curve: levelCurve, format: showLevel, colour: 'var(--part)' }}
            {...(drawn.includes('gain') ? { disabledReason: 'The level follows its automation' } : {})}
            onChange={(v) => change('Change level', (l) => void (l.gain = v), 'gain')}
          />
          <LevelBar {...{ live: playing, label: `${layer.name} meter` }} read={() => engine.levelOf('layer', index)} />
        </>
      }
      foot={
        <>
          <DialValue
            {...{ className: 'strip-value', label: `${layer.name} level`, value: level, min: 0, max: 2, step: 0.005, reset: 1, format: showLevel }}
            {...(drawn.includes('gain') ? { disabledReason: 'The level follows its automation' } : {})}
            onChange={(v) => change('Change level', (l) => void (l.gain = v), 'gain')}
          />
          <span className="strip-note">Recording</span>
        </>
      }
    />
  )
}

function BusStrip({ name }: { name: string }) {
  const song = useSong()
  const bus = song.buses![name]!
  const change = (label: string, recipe: (b: NonNullable<import('~/model/song').SongDraft['buses']>[string]) => void, key?: string) => editSong(label, (s) => recipe(s.buses![name]!), key && `${key}-bus-${name}`)
  return (
    <Strip
      {...{ name: `Bus ${name}`, title: name, mark: <IconLevels size="sm" />, colour: 'var(--fg-subtle)' }}
      inserts={<Chain {...{ owner: `bus ${name}`, inserts: bus.inserts }} edit={(label, recipe, key) => change(label, (b) => recipe(b as StripDraft), key)} />}
      sends={
        <Popover.Root>
          <Popover.Trigger className="chain-slot">
            <span>Ducking</span>
            <span>{bus.duckBy === undefined ? 'Off' : channelLabel(song.channels[bus.duckBy], bus.duckBy)}</span>
          </Popover.Trigger>
          <Popover.Popup title="Duck this bus" side="right">
            <Prop label="When">
              <Select
                {...{ size: 'sm', width: 'full' }}
                aria-label="Channel that ducks the bus"
                value={bus.duckBy === undefined ? 'off' : String(bus.duckBy)}
                options={[{ value: 'off', label: 'Never' }, ...song.channels.map((c, i) => ({ value: String(i), label: `${channelLabel(c, i)} plays` }))]}
                onValueChange={(v) =>
                  change('Change ducking', (b) => {
                    if (!v || v === 'off') delete b.duckBy
                    else b.duckBy = Number(v)
                  })
                }
              />
            </Prop>
            <Prop label="Level left">
              <Knob {...{ label: 'Level left', value: bus.depth ?? 0.4, min: 0, max: 1, step: 0.01, reset: 0.4, format: showPercent, caption: false }} onChange={(v) => change('Change ducking', (b) => void (b.depth = v), 'depth')} />
            </Prop>
          </Popover.Popup>
        </Popover.Root>
      }
      fader={
        <>
          <Scale />
          <Fader {...{ label: `Bus ${name} level`, value: bus.gain, min: 0, max: 2, step: 0.005, reset: 1, curve: levelCurve, format: showLevel }} onChange={(v) => change('Change level', (b) => void (b.gain = v), 'gain')} />
        </>
      }
      foot={
        <>
          <DialValue
            {...{ className: 'strip-value', label: `Bus ${name} level`, value: bus.gain, min: 0, max: 2, step: 0.005, reset: 1, format: showLevel }}
            onChange={(v) => change('Change level', (b) => void (b.gain = v), 'gain')}
          />
          <Button
            {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: `Delete bus ${name}` }}
            aria-label={`Delete bus ${name}`}
            onClick={() =>
              editSong('Delete bus', (s) => {
                delete s.buses![name]
                if (!Object.keys(s.buses!).length) delete s.buses
                for (const c of s.channels) if (c.bus === name) delete c.bus
              })
            }
          />
        </>
      }
    />
  )
}
function addBus() {
  editSong('Add bus', (s) => {
    const buses = (s.buses ??= {})
    let n = 1
    while (buses[`bus-${n}`]) n++
    buses[`bus-${n}`] = { gain: 1 }
  })
}

/** The strips' scale in decibels, so every fader on the desk lines up. */
const masterCurve = {
  to: (db: number) => (db <= -60 ? 0 : levelCurve.to(10 ** (db / 20))),
  from: (p: number) => Math.max(-60, 20 * Math.log10(Math.max(1e-4, levelCurve.from(p)))),
}
function Master({ playing }: { playing: boolean }) {
  const song = useSong()
  const { master, room } = useTransport()
  const loud = useRef<HTMLSpanElement>(null)
  const short = useRef<HTMLSpanElement>(null)
  const peak = useRef<HTMLSpanElement>(null)
  const phase = useRef<HTMLSpanElement>(null)
  useFrame(() => {
    const now = playing ? engine.master?.read() : undefined
    if (!now) return
    const db = (v: number) => (Number.isFinite(v) ? v.toFixed(1).replace('-', '−') : '−∞')
    if (loud.current) loud.current.textContent = db(now.momentary)
    if (short.current) short.current.textContent = db(now.short)
    if (peak.current) {
      peak.current.textContent = db(now.peak)
      peak.current.toggleAttribute('data-hot', now.peak > -1)
    }
    phase.current?.style.setProperty('--phase', now.correlation.toFixed(2))
  })
  const { masterGainDb: gain, fx, master: chain } = song
  const set = (key: 'reverb' | 'delayBeats' | 'delayFeedback', v: number) => editSong('Change shared effects', (s) => void (s.fx = { ...s.fx, [key]: v }), 'fx-' + key)
  return (
    <section className="strip strip-master" aria-label="Master">
      <header>
        <span className="strip-name">Master</span>
      </header>
      <div className="strip-inserts">
        <Chain
          {...{ owner: 'the master', inserts: chain?.inserts, drawn: Object.keys(chain?.automation ?? {}) }}
          edit={(label, recipe, key) =>
            editSong(
              label,
              (s) => {
                recipe((s.master ??= {}) as StripDraft)
                if (!s.master.inserts && !s.master.automation) delete s.master
              },
              key && 'master-' + key,
            )
          }
          onAutomate={(id) => {
            openLane('song', 'master.' + id)
            showPanel('automation')
          }}
        />
        <Popover.Root>
          <Popover.Trigger className="chain-slot">
            <span>Output</span>
            <span>{master === 'flat' ? 'Flat' : 'Glued'}</span>
          </Popover.Trigger>
          <Popover.Popup title="Output chain" side="left">
            <Prop label="Chain">
              <Segmented
                size="sm"
                aria-label="Output chain"
                options={[
                  { value: 'standard', label: 'Glued' },
                  { value: 'flat', label: 'Flat' },
                ]}
                value={master}
                onValueChange={(v) => engine.setMaster({ master: v as 'standard' | 'flat' })}
              />
            </Prop>
            <PropNum {...{ label: 'Hall length', value: room, min: 0.3, max: 8, step: 0.1, unit: 's' }} onChange={(v) => v && engine.setMaster({ room: v })} />
            <Popover.Description>The game chooses both when it creates its mixer. They are not saved in the score.</Popover.Description>
          </Popover.Popup>
        </Popover.Root>
      </div>
      <div className="strip-sends">
        <Knob {...{ label: 'Hall', value: fx?.reverb ?? 0.9, min: 0, max: 1.5, step: 0.01, reset: 0.9, format: showPercent, colour: 'var(--display-ink)' }} onChange={(v) => set('reverb', v)} />
        <Knob {...{ label: 'Echo time', value: fx?.delayBeats ?? 0.75, min: 0.125, max: 4, step: 0.125, reset: 0.75, format: (v) => `${v} beats`, colour: 'var(--display-ink)' }} onChange={(v) => set('delayBeats', v)} />
        <Knob {...{ label: 'Feedback', value: fx?.delayFeedback ?? 0.32, min: 0, max: 0.7, step: 0.01, reset: 0.32, format: showPercent, colour: 'var(--display-ink)' }} onChange={(v) => set('delayFeedback', v)} />
      </div>
      <div className="strip-readout">
        <span className="readout">
          <span>Momentary</span>
          <span ref={loud}>−∞</span>
          <span>LUFS</span>
        </span>
        <span className="readout">
          <span>Short</span>
          <span ref={short}>−∞</span>
          <span>LUFS</span>
        </span>
        <span className="readout">
          <span>Peak</span>
          <span ref={peak}>−∞</span>
          <span>dB</span>
        </span>
      </div>
      <div className="strip-fader">
        <Scale />
        <Fader {...{ label: 'Master level', value: gain, min: -60, max: 6, step: 0.1, reset: 0, curve: masterCurve, format: (v) => `${v.toFixed(1).replace('-', '−')} dB` }} onChange={(v) => editSong('Change master level', (s) => void (s.masterGainDb = v), 'master')} />
        <LevelBar {...{ live: playing, label: 'Left' }} read={() => engine.master?.read().left ?? 0} />
        <LevelBar {...{ live: playing, label: 'Right' }} read={() => engine.master?.read().right ?? 0} />
      </div>
      <div className="strip-foot">
        <span className="phase" ref={phase} role="img" aria-label="Phase correlation">
          <span />
        </span>
        <Num {...{ label: 'Master level', value: gain, min: -60, max: 12, step: 0.1, unit: 'dB', digits: 1 }} onChange={(v) => v !== undefined && editSong('Change master level', (s) => void (s.masterGainDb = v), 'master')} />
      </div>
    </section>
  )
}

/** The analyser of the hardware look: columns of LEDs, with the recent peak as one lit row over each. */
function drawLeds(g: CanvasRenderingContext2D, line: readonly number[], held: readonly number[], y: (db: number) => number, floor: number, t: Theme) {
  const [column, row] = [Math.round(t.rem * 0.5), Math.max(3, Math.round(t.rem * 0.25))]
  const rows = Math.floor(floor / row)
  for (let from = 0; from < line.length; from += column / 2) {
    const [a, b] = [Math.floor(from), Math.floor(from + column / 2)]
    const lit = Math.round((floor - Math.max(0, Math.min(floor, y(Math.max(...line.slice(a, b)))))) / row)
    const peak = Math.round((floor - Math.max(0, Math.min(floor, y(Math.max(...held.slice(a, b)))))) / row)
    for (let k = 0; k < rows; k++) {
      const on = k < lit || (k === peak - 1 && peak > 0)
      g.fillStyle = t.led
      g.globalAlpha = on ? (k === peak - 1 ? 1 : 0.55 + 0.35 * (k / rows)) : 0.055
      g.fillRect(a * 2 + 1, floor - (k + 1) * row + 1, column - 2, row - 1)
    }
  }
  g.globalAlpha = 1
}

/** Analyser over the mix, on a pitch-like axis. The outline holds the recent peak. */
function Spectrum({ playing }: { playing: boolean }) {
  const data = useRef(new Float32Array(2048) as Float32Array<ArrayBuffer>)
  const held = useRef<number[]>([])
  const draw: Draw = (g, { width, height }, t) => {
    g.fillStyle = t.well
    g.fillRect(0, 0, width, height)
    const x = (hz: number) => (Math.log10(hz / 25) / Math.log10(20000 / 25)) * width
    const foot = Math.round(t.rem * 0.95)
    const floor = height - foot
    const y = (db: number) => ((-6 - db) / 84) * floor
    g.font = `${t.rem * 0.625}px ${t.sans}`
    g.textBaseline = 'alphabetic'
    for (const [hz, label] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1 k'], [2000, '2 k'], [5000, '5 k'], [10000, '10 k']] as const) {
      g.fillStyle = t.wellLine
      g.fillRect(Math.round(x(hz)), 0, 1, floor)
      g.fillStyle = t.muted
      g.fillText(label, x(hz) - g.measureText(label).width / 2, height - 4)
    }
    for (const db of [-18, -36, -54, -72]) {
      g.fillStyle = t.wellLine
      g.fillRect(0, y(db), width, 1)
      if (y(-36) - y(-18) < t.rem * 0.8 && db % 36) continue
      g.fillStyle = t.muted
      g.fillText(String(db).replace('-', '−'), 6, y(db) - 2)
    }
    const node = engine.master?.spectrum
    if (!node) return
    if (playing) node.getFloatFrequencyData(data.current)
    else data.current.fill(-120)
    const step = 24000 / 2048
    const line: number[] = []
    for (let px = 0; px <= width; px += 2) {
      const [a, b] = [25 * 800 ** (px / width), 25 * 800 ** ((px + 2) / width)]
      const [i, j] = [a / step, Math.max(a / step + 1, b / step)]
      let top = -120
      for (let k = Math.floor(i); k < j; k++) top = Math.max(top, data.current[k] ?? -120)
      // Music falls about 3 dB an octave. Tilting it back makes a balanced mix read level.
      line.push(top + 3 * Math.log2(a / 1000) - 3)
    }
    held.current = line.map((v, i) => Math.max(v, (held.current[i] ?? -120) - 0.35))
    if (t.relief) return drawLeds(g, line, held.current, y, floor, t)
    const path = (values: number[]) => {
      g.beginPath()
      values.forEach((v, i) => g.lineTo(i * 2, Math.max(0, Math.min(floor, y(v)))))
    }
    path(line)
    g.lineTo(width, floor)
    g.lineTo(0, floor)
    g.fillStyle = t.accent
    g.globalAlpha = 0.32
    g.fill()
    g.globalAlpha = 1
    path(line)
    g.strokeStyle = t.accent
    g.lineWidth = 1.25
    g.stroke()
    path(held.current)
    g.strokeStyle = t.muted
    g.lineWidth = 1
    g.stroke()
  }
  return (
    <div className="spectrum" role="img" aria-label="Spectrum of the mix">
      <Canvas draw={draw} live />
    </div>
  )
}

export function Mixer() {
  const song = useSong()
  const playing = useTransport((s) => s.playing)
  const [view, setView] = useState<Record<View, boolean>>({ inserts: true, sends: true, spectrum: true })
  const buses = Object.keys(song.buses ?? {})
  const recording = song.recording ?? []
  const toggle = (id: View, label: string) => (
    <Button {...{ size: 'sm', variant: view[id] ? 'soft' : 'ghost' }} aria-pressed={view[id]} onClick={() => setView((v) => ({ ...v, [id]: !v[id] }))}>
      {label}
    </Button>
  )
  return (
    <div className="studio-panel">
      <PanelBar
        label="Mixer view"
        end={
          <span className="bar-buttons">
            {toggle('spectrum', 'Spectrum')}
            {toggle('inserts', 'Inserts')}
            {toggle('sends', 'Sends')}
          </span>
        }
      >
        <AddPart />
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }} onClick={addBus}>
          Bus
        </Button>
      </PanelBar>
      <div className="mixer" data-inserts={view.inserts || undefined} data-sends={view.sends || undefined}>
        {view.spectrum && <Spectrum playing={playing} />}
        <div className="mixer-strips">
          {song.channels.map((c, i) => (
            <ChannelStrip key={i} channel={c} index={i} playing={playing} />
          ))}
          {recording.map((l, i) => (
            <LayerStrip key={'l' + i} layer={l} index={i} colour={partVar(song.channels.length + i)} playing={playing} />
          ))}
          {buses.map((b) => (
            <BusStrip key={'b' + b} name={b} />
          ))}
        </div>
        <Master playing={playing} />
      </div>
    </div>
  )
}
