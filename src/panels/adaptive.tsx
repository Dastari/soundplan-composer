// The score as a game plays it: cues, intensity, accents and conditions, live.
import { Button } from 'glass-ux/button'
import { Menu } from 'glass-ux/menu'
import { Segmented } from 'glass-ux/segmented'
import { Switch } from 'glass-ux/switch'
import { toast } from 'glass-ux/toast'
import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import type { Section } from 'soundplan'
import { engine, useTransport } from '~/audio/engine'
import { assetOf } from '~/model/files'
import { barAt, barStart, channelLabel, clamp, clockLabel, slug, timingOf, hueOf } from '~/model/song'
import { pickFiles } from '~/studio/actions'
import { addSection, editSection, removeSection, renameSection } from '~/studio/commands'
import { IconBolt, IconPause, IconPlay, IconPlus, IconStop, IconTrash, IconUpload } from '~/studio/icons'
import { readDemo, useSession } from '~/studio/session'
import { edit, editSong, studio, useSong, useStudio } from '~/studio/store'
import { importFiles } from '~/studio/transfer'
import { showDialog } from '~/studio/ui-state'
import { Num, PanelBar, Prop, PropNum, PropSelect, PropSwitch, PropText } from '~/ui/bits'
import { Canvas, drag, useFrame } from '~/ui/canvas'
import { partVar } from '~/ui/theme'
import { Device } from './synth'

type Quantize = 'beat' | 'bar' | 'phrase'

export function Adaptive() {
  const song = useSong()
  const sections = song.sections ?? []
  const [quantize, setQuantize] = useState<Quantize>('bar')
  const [overlap, setOverlap] = useState(0.4)
  const [picked, setPicked] = useState<string | null>(null)
  const playing = useTransport((s) => s.playing)
  const { section, queued, error } = useTransport()
  const chosen = sections.find((s) => s.name === picked) ?? sections.find((s) => s.name === section) ?? sections[0]
  const cue = (name: string) => {
    setPicked(name)
    void engine.cue(name, { quantize, overlap })
  }
  const add = () => {
    const { loop } = studio()
    const timing = timingOf(song)
    const bar = loop ? barAt(timing, loop.from) : Math.min(song.loopBars - 1, sections.at(-1)?.exit ?? 0)
    setPicked(addSection(bar, loop ? barAt(timing, loop.to - 1) + 1 : Math.min(song.loopBars, bar + 4)))
  }
  return (
    <div className="studio-panel">
      <PanelBar label="Cue settings" end={<CrossTo quantize={quantize} overlap={overlap} />}>
        <span className="bar-field">
          Change on
          <Segmented
            {...{ size: 'sm', value: quantize }}
            aria-label="Change on"
            options={[
              { value: 'beat', label: 'Beat' },
              { value: 'bar', label: 'Bar' },
              { value: 'phrase', label: 'Two bars' },
            ]}
            onValueChange={(v) => setQuantize(v as Quantize)}
          />
        </span>
        <label className="bar-field">
          <span>Overlap</span>
          <Num {...{ label: 'Overlap in seconds', value: overlap, min: 0.05, max: 8, step: 0.05, unit: 's' }} onChange={(v) => v && setOverlap(v)} />
        </label>
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }} onClick={add}>
          Section
        </Button>
        <Button size="sm" variant="ghost" {...(song.recording?.length ? { disabledReason: 'Encounters are written for note scores' } : {})} onClick={() => showDialog('encounter')}>
          Encounter…
        </Button>
      </PanelBar>
      <div className="studio-scroll">
        <div className="adaptive">
          <div className="pads" role="group" aria-label="Sections">
            <Pad title="Whole song" detail={`${song.loopBars} bars`} colour="var(--fg-muted)" on={playing && !section} onPress={() => (playing && !section ? engine.stop() : void engine.play(0))} />
            {sections.map((s, i) => (
              <SectionPad key={s.name} section={s} colour={partVar(i)} on={playing && section === s.name} queued={queued === s.name} chosen={chosen?.name === s.name} onPress={() => cue(s.name)} />
            ))}
            {!sections.length && (
              <button type="button" className="pad pad-add" onClick={add}>
                <IconPlus />
                Section
              </button>
            )}
          </div>
          {error && playing && <p className="prop-error">{error}</p>}
          <div className="devices">
            <Intensity />
            <Stingers />
            <Moments />
            {chosen && <SectionEditor key={chosen.name} section={chosen} onRename={setPicked} />}
          </div>
        </div>
      </div>
    </div>
  )
}

function Pad({ title, detail, colour, on, queued, chosen, bar, onPress }: { title: string; detail: string; colour: string; on?: boolean; queued?: boolean; chosen?: boolean; bar?: ReactNode; onPress: () => void }) {
  return (
    <button
      type="button"
      className="pad"
      data-on={on || undefined}
      data-queued={queued || undefined}
      data-chosen={chosen || undefined}
      aria-label={`${title}, ${detail}${on ? ', playing' : queued ? ', next' : ''}`}
      style={{ '--part': colour } as CSSProperties}
      onClick={onPress}
    >
      <span className="pad-title">{title}</span>
      <span className="pad-detail">{queued ? 'Next' : detail}</span>
      {bar}
    </button>
  )
}
function SectionPad({ section, ...rest }: { section: Section; colour: string; on: boolean; queued: boolean; chosen: boolean; onPress: () => void }) {
  const song = useSong()
  const timing = timingOf(song)
  const [from, to] = [barStart(timing, section.entry), barStart(timing, section.exit)]
  const fill = useRef<HTMLSpanElement>(null)
  useFrame(() => {
    const at = clamp((engine.position() - from) / Math.max(1, to - from), 0, 1)
    fill.current?.style.setProperty('--at', at.toFixed(4))
  }, rest.on)
  const seconds = timing.secondsAt(to) - timing.secondsAt(from)
  return (
    <Pad
      {...rest}
      title={section.name}
      detail={`Bars ${section.entry + 1}–${section.exit}, ${clockLabel(seconds).replace(/\.\d+$/, '')}`}
      bar={rest.on ? <span ref={fill} className="pad-progress" /> : undefined}
    />
  )
}

// ---- Intensity -----------------------------------------------------------------------------------

/** Every layer's level against intensity. The line is where the game is now, and it drags. */
function Intensity() {
  const song = useSong()
  const { intensity, conductor, playing } = useTransport()
  const box = useRef<HTMLDivElement>(null)
  const follows = conductor && !!song.intensity?.length
  const layers = song.recording ?? []
  const stepped = song.channels.map((c, index) => ({ c, index })).filter(({ c }) => c.layer)
  const set = (e: { clientX: number }) => {
    const { left, width } = box.current!.getBoundingClientRect()
    engine.setIntensity(clamp((e.clientX - left - 8) / (width - 16), 0, 1))
  }
  const live = () => {
    if (!follows) return intensity
    const step = engine.position()
    return (song.intensity!.findLast(([s]) => s <= step)?.[1] ?? song.intensity![0]![1]) / 3
  }
  return (
    <Device
      wide
      title="Intensity"
      end={
        <span className="bar-buttons">
          {!!song.intensity?.length && (
            <label className="device-switch">
              <Switch size="sm" checked={conductor} onCheckedChange={(on) => engine.setConductor(on)} />
              Follow the score
            </label>
          )}
        </span>
      }
    >
      <div className="intensity">
        <Button size="sm" onClick={() => engine.setState('calm')}>
          Calm
        </Button>
        <div
          ref={box}
          className="device-graph intensity-graph"
          role="slider"
          tabIndex={0}
          aria-label="Intensity"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(intensity * 100)}
          aria-valuetext={`${Math.round(intensity * 100)} per cent`}
          onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
            if (e.button !== 0) return
            set(e)
            drag(e, set)
          }}
          onKeyDown={(e) => {
            const by = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05 }[e.key]
            if (by) engine.setIntensity(clamp(Math.round((intensity + by) * 100) / 100, 0, 1))
            else if (e.key === 'Home' || e.key === 'End') engine.setIntensity(e.key === 'End' ? 1 : 0)
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <Canvas
            aria-hidden
            live={playing}
            draw={(g, { width, height }, t) => {
              const x = (v: number) => 8 + v * (width - 16)
              const y = (v: number) => height - 8 - v * (height - 16)
              g.fillStyle = t.wellLine
              for (const v of [0, 1 / 3, 2 / 3, 1]) g.fillRect(Math.round(x(v)), 0, 1, height)
              const now = x(live())
              g.fillStyle = t.accentSoft
              g.fillRect(x(0), 0, now - x(0), height)
              g.lineWidth = 2
              layers.forEach((l, i) => {
                g.strokeStyle = t.parts[(song.channels.length + i) % t.parts.length]!
                const start = l.threshold ?? 0
                g.beginPath()
                g.moveTo(x(0), y(l.floor))
                g.lineTo(x(start), y(l.floor))
                g.lineTo(x(1), y(l.ceiling ?? 1))
                g.stroke()
              })
              stepped.forEach(({ c, index }, i) => {
                const lift = i / Math.max(8, stepped.length) / 2
                g.strokeStyle = t.parts[index % t.parts.length]!
                g.beginPath()
                g.moveTo(x(0), y(lift))
                g.lineTo(x(c.layer! / 3), y(lift))
                g.lineTo(x(c.layer! / 3), y(1 - lift))
                g.lineTo(x(1), y(1 - lift))
                g.stroke()
              })
              g.fillStyle = t.text
              g.fillRect(now - 1, 0, 2, height)
              g.beginPath()
              g.roundRect(now - 5, height / 2 - 9, 10, 18, 3)
              g.fill()
            }}
          />
        </div>
        <Button size="sm" onClick={() => engine.setState('combat')}>
          Combat
        </Button>
      </div>
      <ul className="legend">
        {layers.map((l, i) => (
          <li key={l.name} style={{ '--part': partVar(song.channels.length + i) } as CSSProperties}>
            {l.name}
          </li>
        ))}
        {stepped.map(({ c, index }) => (
          <li key={index} style={{ '--part': partVar(hueOf(song, index)) } as CSSProperties}>
            {channelLabel(c, index)} from {c.layer}
          </li>
        ))}
        {!layers.length && !stepped.length && <li data-plain>No part changes with intensity. Set “Enters at” on a channel, or a recorded layer’s levels.</li>}
      </ul>
    </Device>
  )
}

// ---- Accents -------------------------------------------------------------------------------------

function Stingers() {
  const song = useSong()
  const entries = Object.entries(song.stingers ?? {})
  const add = async () => {
    const assets = await importFiles(await pickFiles('audio/*'))
    if (!assets.length) return
    editSong('Add stinger', (s) => {
      s.stingers ??= {}
      for (const a of assets) {
        const base = slug(a.name.replace(/\.[^.]+$/, ''))
        let name = base
        for (let n = 2; s.stingers[name]; n++) name = `${base}-${n}`
        s.stingers[name] = { file: a.file, gain: 1 }
      }
    })
  }
  const remove = (name: string) =>
    editSong('Delete stinger', (s) => {
      delete s.stingers![name]
      if (!Object.keys(s.stingers!).length) delete s.stingers
      for (const section of s.sections ?? []) if (section.transition?.accent === name) delete section.transition.accent
    })
  const rename = (from: string, to: string) => {
    const name = to.trim()
    if (!name || name === from) return
    if (song.stingers?.[name]) return void toast.warning(`There is already a stinger named ${name}.`)
    editSong('Rename stinger', (s) => {
      s.stingers = Object.fromEntries(Object.entries(s.stingers!).map(([k, v]) => [k === from ? name : k, v]))
      for (const section of s.sections ?? []) if (section.transition?.accent === from) section.transition.accent = name
    })
  }
  return (
    <Device
      title="Stingers"
      end={
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconUpload />, tooltip: 'Add a stinger from an audio file' }} aria-label="Add a stinger from an audio file" onClick={() => void add()} />
      }
    >
      {entries.length ? (
        <ul className="stingers">
          {entries.map(([name, sting]) => (
            <li key={name}>
              <button type="button" className="stinger" onClick={() => void engine.stinger(name)} aria-label={`Play stinger ${name}`}>
                <IconBolt size="sm" />
              </button>
              <PropTextInline label={`Name of stinger ${name}`} value={name} detail={assetOf(sting.file)?.name ?? sting.file} onCommit={(v) => rename(name, v)} />
              <Num {...{ label: `Level of ${name}`, value: Math.round(sting.gain * 100), min: 0, max: 400, unit: '%' }} onChange={(v) => editSong('Change stinger level', (s) => void (s.stingers![name]!.gain = (v ?? 0) / 100), 'sting-' + name)} />
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete' }} aria-label={`Delete stinger ${name}`} onClick={() => remove(name)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="device-note">Short hits that land on the next beat.</p>
      )}
    </Device>
  )
}
function PropTextInline({ label, value, detail, onCommit }: { label: string; value: string; detail: string; onCommit: (value: string) => void }) {
  return (
    <input
      key={value}
      className="inline-text"
      aria-label={label}
      title={detail}
      defaultValue={value}
      spellCheck={false}
      onBlur={(e) => onCommit(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          e.currentTarget.value = value
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/** Dialogue ducking, and the conditions that choose alternate patterns. */
function Moments() {
  const song = useSong()
  const active = useStudio((s) => s.doc.conditions)
  const [amount, setAmount] = useState(35)
  const [seconds, setSeconds] = useState(3)
  const names = [...new Set([...song.channels.flatMap((c) => c.patterns.flatMap((p) => (typeof p === 'string' || !p.when ? [] : [p.when]))), ...active])]
  return (
    <Device title="Game events">
      <Prop label="Duck music to">
        <Num {...{ label: 'Level under dialogue', value: amount, min: 0, max: 100, unit: '%' }} onChange={(v) => v !== undefined && setAmount(v)} />
        <Num {...{ label: 'Length of the line', value: seconds, min: 0.2, max: 60, step: 0.1, unit: 's' }} onChange={(v) => v && setSeconds(v)} />
      </Prop>
      <Button className="self-start" {...{ size: 'sm', icon: <IconPause /> }} onClick={() => engine.duck(seconds, amount / 100)}>
        Duck now
      </Button>
      {names.map((name) => (
        <PropSwitch key={name} label={name} checked={active.includes(name)} onChange={(on) => edit(on ? `Turn on ${name}` : `Turn off ${name}`, (d) => void (d.conditions = on ? [...d.conditions, name] : d.conditions.filter((c) => c !== name)))} />
      ))}
      {!names.length && <p className="device-note">Give a pattern a condition in the inspector, and its switch appears here.</p>}
    </Device>
  )
}

// ---- Sections ------------------------------------------------------------------------------------

function SectionEditor({ section, onRename }: { section: Section; onRename: (name: string) => void }) {
  const song = useSong()
  const { name, transition } = section
  const set = (label: string, change: Parameters<typeof editSection>[2]) => editSection(label, name, change)
  const bar = (label: string, value: number, min: number, max: number, onChange: (bar: number) => void) => <Num {...{ label, value, min, max, unit: 'bar' }} onChange={(v) => v && onChange(Math.round(v))} />
  type Transition = NonNullable<Section['transition']>
  const optional = <K extends 'leadBeats' | 'holdSeconds' | 'accent'>(key: K, label: string, value: Transition[K] | undefined) =>
    set(label, (s) => {
      const t = (s.transition ??= {}) as Record<string, unknown>
      if (value === undefined) delete t[key]
      else t[key] = value
      if (!Object.keys(t).length) delete s.transition
    })
  const layers = song.recording ?? []
  const missing = layers.filter((l) => !transition?.release?.[l.name])
  return (
    <Device
      wide
      title={`Section ${name}`}
      end={
        <span className="bar-buttons">
          <Button size="sm" variant="ghost" icon={<IconPlay />} onClick={() => void engine.play(0, name)}>
            Play from its start
          </Button>
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete section' }} aria-label={`Delete section ${name}`} onClick={() => removeSection(name)} />
        </span>
      }
    >
      <div className="device-props">
        <PropText label="Name" value={name} onCommit={(v) => { renameSection(name, v); if (studio().doc.song.sections?.some((s) => s.name === v.trim())) onRename(v.trim()) }} />
        <Prop label="From, to">
          {bar('First bar', section.entry + 1, 1, section.exit, (v) => set('Move section start', (s) => void ((s.entry = v - 1), s.hold !== undefined && (s.hold = Math.max(s.hold, s.entry)))))}
          {bar('Last bar', section.exit, section.entry + 1, song.loopBars, (v) => set('Move section end', (s) => void ((s.exit = v), s.hold !== undefined && (s.hold = Math.min(s.hold, s.exit - 1)))))}
        </Prop>
        <PropSwitch label="Repeat" checked={!!section.repeat} onChange={(on) => set('Change repeat', (s) => void (on ? (s.repeat = true) : delete s.repeat))} />
        <PropNum
          {...{ label: 'Loop from bar', value: section.hold === undefined ? undefined : section.hold + 1, min: section.entry + 1, max: section.exit, placeholder: 'The start' }}
          onChange={(v) => set('Change held bars', (s) => void (v === undefined ? delete s.hold : (s.hold = Math.round(v) - 1)))}
        />
        <PropNum {...{ label: 'Filter lead', value: transition?.leadBeats, min: 0, max: 16, step: 0.5, unit: 'beats', placeholder: 'None' }} onChange={(v) => optional('leadBeats', 'Change filter lead', v)} />
        <PropNum {...{ label: 'Hold intensity', value: transition?.holdSeconds, min: 0, max: 120, step: 0.5, unit: 's', placeholder: '2' }} onChange={(v) => optional('holdSeconds', 'Change hold', v)} />
        <PropSelect
          label="Combat accent"
          value={transition?.accent ?? ''}
          options={[{ value: '', label: 'None' }, ...Object.keys(song.stingers ?? {}).map((s) => ({ value: s, label: s }))]}
          onChange={(v) => optional('accent', 'Change accent', v || undefined)}
        />
      </div>
      {layers.length > 0 && (
        <div className="releases">
          <h4>When intensity falls</h4>
          {Object.entries(transition?.release ?? {}).map(([layer, release]) => (
            <Prop key={layer} label={layer}>
              <Num {...{ label: `${layer} waits`, value: release.delayBeats, min: 0, max: 64, step: 0.5, unit: 'beats' }} onChange={(v) => set('Change release', (s) => void (s.transition!.release![layer]!.delayBeats = v ?? 0))} />
              <Num {...{ label: `${layer} fades over`, value: release.fadeBeats, min: 0.05, max: 64, step: 0.5, unit: 'beats' }} onChange={(v) => v && set('Change release', (s) => void (s.transition!.release![layer]!.fadeBeats = v))} />
              <Button
                {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }}
                aria-label={`Remove the release of ${layer}`}
                onClick={() =>
                  set('Remove release', (s) => {
                    delete s.transition!.release![layer]
                    if (!Object.keys(s.transition!.release!).length) delete s.transition!.release
                    if (!Object.keys(s.transition!).length) delete s.transition
                  })
                }
              />
            </Prop>
          ))}
          {missing.length > 0 && (
            <Menu.Root>
              <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }}>Layer release</Button>} />
              <Menu.Popup>
                {missing.map((l) => (
                  <Menu.Item key={l.name} onClick={() => set('Add release', (s) => void (((s.transition ??= {}).release ??= {})[l.name] = { delayBeats: 0, fadeBeats: l.fadeBeats * 2 }))}>
                    {l.name}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Root>
          )}
        </div>
      )}
    </Device>
  )
}

/** Move to another piece in time, as a game does between zones. */
function CrossTo({ quantize, overlap }: { quantize: Quantize; overlap: number }) {
  const demos = useSession((s) => s.demos)
  const playing = useTransport((s) => s.playing)
  const origin = useStudio((s) => s.origin)
  const [busy, setBusy] = useState(false)
  const recorded = demos.filter((d) => d.layers && d.id !== origin)
  const groups = Map.groupBy(recorded, (d) => d.group)
  const go = async (id: string) => {
    setBusy(true)
    try {
      await engine.crossTo([await readDemo(id), { origin: id, saved: true, source: 'recording' }], { quantize, overlap: Math.max(overlap, 0.4) })
    } catch (error) {
      toast.danger(error instanceof Error ? error.message : String(error))
    }
    setBusy(false)
  }
  return (
    <>
      <Menu.Root>
        <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', disabled: busy }}>{busy ? 'Crossing…' : 'Cross to…'}</Button>} />
        <Menu.Popup>
          {[...groups].map(([group, list]) => (
            <Menu.Submenu key={group} label={group}>
              {list.map((d) => (
                <Menu.Item key={d.id} detail={`${Math.round(d.bpm)} BPM`} onClick={() => void go(d.id)}>
                  {d.title}
                </Menu.Item>
              ))}
            </Menu.Submenu>
          ))}
        </Menu.Popup>
      </Menu.Root>
      <Button {...{ size: 'sm', variant: 'ghost', icon: <IconStop />, tooltip: 'Stop' }} aria-label="Stop" {...(playing ? {} : { disabledReason: 'Nothing is playing' })} onClick={() => engine.stop()} />
    </>
  )
}
