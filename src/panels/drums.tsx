// The drum kit: sixteen pads to a bank, and a step grid that writes the same notes.
import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { Menu } from 'glass-ux/menu'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { Switch } from 'glass-ux/switch'
import { useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { SongChannel, Zone } from 'soundplan'
import { engine, useTransport } from '~/audio/engine'
import { bankInstruments } from '~/model/files'
import { BANKS, clearRow, DRUM_KIT, kitOf, ownKit, PAD_CODES, padName, padZones, putHit, zonesFor, type PadNames } from '~/model/kit'
import { barAt, barStart, channelLabel, clamp, mapNotes, midiName, placedNotes, positionLabel, soundName, timingOf, type Doc, type Placed, hueOf } from '~/model/song'
import { soundGroups } from '~/model/sounds'
import { ACTIONS, pickFiles } from '~/studio/actions'
import { addChannel } from '~/studio/commands'
import { IconChevronLeft, IconChevronRight, IconMoreHorizontal, IconPads, IconPlus, IconRotateCcw, IconUpload } from '~/studio/icons'
import { printedOn, useKeyLabels } from '~/studio/keys'
import { noteDown, noteUp, struck, useLive } from '~/studio/live'
import { importAudio } from '~/studio/session'
import { edit, editSong, gesture, selectChannel, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { ampChannel } from '~/ui/amp'
import { Num, PanelBar } from '~/ui/bits'
import { useFrame } from '~/ui/canvas'
import { partVar } from '~/ui/theme'
import { RecordControls } from './record-bar'

const RATES: [number, string][] = [[0, 'Off'], [2, '1/8'], [3, '1/8 triplet'], [4, '1/16'], [6, '1/16 triplet'], [8, '1/32']]

export function Drums() {
  const song = useSong()
  const index = useStudio((s) => s.channel)
  const instruments = useStudio((s) => s.doc.instruments)
  const kits = useStudio((s) => s.doc.kits)
  const velocity = useStudio((s) => s.velocity)
  const { bank, repeat } = useLive()
  const root = useRef<HTMLDivElement>(null)
  const sounds = useMemo(() => ({ instruments, ...(kits ? { kits } : {}) }), [instruments, kits])
  const channel = song.channels[index]
  const kit = kitOf(sounds, channel?.sample)
  useEffect(() => {
    if (channel && kit) void engine.warm(channel, BANKS[bank]!, [0.2, 0.4, 0.55, 0.65, 0.75, 0.85, 0.95])
  }, [channel?.sample, bank, !!kit])
  const others = song.channels.flatMap((c, i) => (kitOf(sounds, c.sample) ? [{ label: channelLabel(c, i), i }] : []))
  return (
    <div className="studio-panel" ref={root}>
      <PanelBar
        label="Drum kit"
        end={
          kit && (
            <>
              <span className="bar-field" data-wide>
                Repeat
                <Select
                  {...{ size: 'sm', width: 'short', value: String(repeat) }}
                  aria-label="Repeat a held pad"
                  options={RATES.map(([value, label]) => ({ value: String(value), label }))}
                  onValueChange={(v) => v !== null && useLive.setState({ repeat: Number(v) })}
                />
              </span>
              <span className="bar-field">
                Velocity
                <Num {...{ label: 'Velocity of typed notes and steps', value: Math.round(velocity * 100), min: 1, max: 100 }} onChange={(v) => v && setStudio({ velocity: v / 100 })} />
              </span>
            </>
          )
        }
      >
        <RecordControls />
      </PanelBar>
      {!channel || !kit ? (
        <EmptyState
          icon={<IconPads />}
          action={
            <span className="empty-actions">
              {others.map(({ label, i }) => (
                <Button key={i} size="sm" onClick={() => selectChannel(i)}>
                  {label}
                </Button>
              ))}
              <Button {...{ size: 'sm', variant: others.length ? 'secondary' : 'primary', icon: <IconPlus /> }} onClick={() => addChannel({ sample: DRUM_KIT })}>
                Add a drum kit
              </Button>
            </span>
          }
        >
          {others.length ? 'Select a drum kit to play it.' : 'This song has no drum kit.'}
        </EmptyState>
      ) : (
        <div className="drums" style={{ '--part': partVar(hueOf(song, index)) } as CSSProperties}>
          <div className="drums-pads">
            <Pads kit={kit} />
            <PadSettings {...{ kit, channel, index }} />
          </div>
          <Steps {...{ kit, channel, index }} />
        </div>
      )}
      <Lights root={root} channel={index} />
    </div>
  )
}

/** Light the pads and rows as they sound, played by hand or by the song. Written straight to the page. */
function Lights({ root, channel }: { root: RefObject<HTMLDivElement | null>; channel: number }) {
  const song = useSong()
  const playing = useTransport((s) => s.playing)
  const starts = useMemo(() => {
    const map = new Map<number, Placed[]>()
    for (const note of placedNotes(song, channel)) map.set(note.midi, [...(map.get(note.midi) ?? []), note])
    return map
  }, [song, channel])
  const lit = useRef(false)
  useFrame(() => {
    const now = performance.now()
    let any = playing
    for (const { at } of struck.values()) any ||= now - at < 700
    if (!any && !lit.current) return
    lit.current = any
    const timing = playing ? timingOf(song) : undefined
    const position = playing ? engine.position() : 0
    const seconds = timing?.secondsAt(position) ?? 0
    for (const node of root.current?.querySelectorAll<HTMLElement>('[data-light]') ?? []) {
      const midi = Number(node.dataset.light)
      const hand = struck.get(midi)
      let light = hand ? hand.velocity * Math.exp(-(now - hand.at) / 150) : 0
      if (timing) {
        const note = starts.get(midi)?.findLast((n) => n.start <= position)
        if (note) light = Math.max(light, note.velocity * Math.exp(-(seconds - timing.secondsAt(note.start)) / 0.15))
      }
      const text = light < 0.02 ? '0' : light.toFixed(2)
      if (node.style.getPropertyValue('--hit') !== text) node.style.setProperty('--hit', text)
    }
  })
  return null
}

// ---- Pads ----------------------------------------------------------------------------------------

function Pads({ kit }: { kit: PadNames }) {
  const { bank, pad } = useLive()
  const labels = useKeyLabels()
  const keys = BANKS[bank]!
  // The first pad is at the bottom left, as on a pad controller and under the left hand.
  const order = [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3]
  return (
    <>
      <div className="drum-pads" role="group" aria-label={`Pads, bank ${bank ? 'B' : 'A'}`}>
        {order.map((slot) => {
          const midi = keys[slot]!
          const source = (e: PointerEvent) => `pad-${midi}-${e.pointerId}`
          return (
            <button
              key={slot}
              type="button"
              className="drum-pad"
              data-light={midi}
              data-selected={midi === pad || undefined}
              aria-label={`${padName(kit, midi)}, ${midiName(midi)}`}
              aria-keyshortcuts={printedOn(labels, PAD_CODES[slot]!)}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                const { top, height } = e.currentTarget.getBoundingClientRect()
                // Lower on the pad is louder, as on the piano. A pen or a pressure pad says for itself.
                const pressed = e.pointerType === 'pen' && e.pressure ? e.pressure : (e.clientY - top) / height
                noteDown(source(e), midi, clamp(0.35 + pressed * 0.65, 0.35, 1), e.timeStamp)
              }}
              onPointerUp={(e) => noteUp(source(e))}
              onPointerCancel={(e) => noteUp(source(e))}
              onClick={(e) => {
                // Enter and space arrive as a click without a pointer.
                if (e.detail) return
                noteDown('pad-key', midi, studio().velocity)
                noteUp('pad-key')
              }}
            >
              <span className="drum-pad-name">{padName(kit, midi)}</span>
              <span className="drum-pad-note">{midiName(midi)}</span>
              <kbd className="drum-pad-key">{printedOn(labels, PAD_CODES[slot]!)}</kbd>
            </button>
          )
        })}
      </div>
    </>
  )
}

/** Change one pad. The bundled kit is copied into the project the first time. */
function editPad(label: string, index: number, midi: number, change: (zones: Zone[]) => Zone[], options: { name?: string; key?: string } = {}) {
  edit(
    label,
    (doc) => {
      const channel = doc.song.channels[index]
      if (!channel?.sample) return
      const { name, add } = ownKit(doc as Doc, channel.sample)
      if (add) {
        Object.assign(doc.instruments, add.instruments)
        doc.kits = { ...doc.kits, ...add.kits }
        channel.sample = name
      }
      const target = doc.instruments[name]!
      const zones = (target.zones ?? []) as Zone[]
      const rest = zones.filter((z) => z.root !== midi)
      const next = change(zones.filter((z) => z.root === midi).map((z) => ({ ...z })))
      if (!next.length) return
      target.zones = [...rest, ...next].sort((a, b) => a.root - b.root || a.min - b.min) as typeof target.zones & object
      if (options.name) doc.kits![name]![midi] = options.name
    },
    options.key && `pad-${index}-${midi}-${options.key}`,
  )
}

function PadSettings({ kit, channel, index }: { kit: PadNames; channel: SongChannel; index: number }) {
  const pad = useLive((s) => s.pad)
  const bank = useLive((s) => s.bank)
  const own = useStudio((s) => s.doc.instruments)
  const midi = BANKS.some((keys) => keys.includes(pad)) ? pad : 36
  const zones = padZones(own, channel.sample!, midi)
  const zone = zones[0]
  const pieces = useMemo(() => {
    const names = kitOf({ instruments: {} }, DRUM_KIT)!
    return [...new Set((bankInstruments[DRUM_KIT]?.zones ?? []).map((z) => z.root))].map((root) => ({ value: 'pad:' + root, label: padName(names, root) }))
  }, [])
  const options = useMemo(
    () => [{ label: 'Drum kit', options: pieces }, ...soundGroups({}).map(([label, names]) => ({ label, options: names.filter((n) => n !== DRUM_KIT).map((n) => ({ value: 'sound:' + n, label: soundName(n) })) }))],
    [pieces],
  )
  // The sound a pad has now: the piece or the instrument its first file comes from.
  const files = new Set(zones.map((z) => z.file))
  const from = (names: string, map: typeof own) => map[names]?.zones?.some((z) => files.has(z.file))
  const value = zone
    ? (pieces.find((p) => Number(p.value.slice(4)) === midi && padZones(bankInstruments, DRUM_KIT, midi).some((z) => files.has(z.file)))?.value ??
      pieces.find((p) => padZones(bankInstruments, DRUM_KIT, Number(p.value.slice(4))).some((z) => files.has(z.file)))?.value ??
      Object.keys(bankInstruments).filter((n) => n !== DRUM_KIT && from(n, bankInstruments)).map((n) => 'sound:' + n)[0] ??
      null)
    : null
  const pick = (choice: string) => {
    const sound = choice.startsWith('pad:') ? { midi: Number(choice.slice(4)) } : { sample: choice.slice(6) }
    const label = options.flatMap((o) => o.options).find((o) => o.value === choice)!.label
    editPad('Change pad sound', index, midi, () => zonesFor(sound, midi, own), { name: label })
    hear()
  }
  const hear = () => setTimeout(() => (noteDown('pad-hear', midi, 0.8), noteUp('pad-hear')), 30)
  const load = async () => {
    const [file] = await pickFiles('audio/*', false)
    if (!file) return
    const asset = await importAudio(file)
    editPad('Change pad sound', index, midi, () => [{ file: asset.file, root: midi, min: 0, release: Math.min(4, Math.round(asset.seconds * 100) / 100) }], { name: file.name.replace(/\.[^.]+$/, '').slice(0, 24) })
    hear()
  }
  const changed = !!studio().doc.kits?.[channel.sample!]
  const sound = own[channel.sample!] ?? bankInstruments[channel.sample!]
  const rings = !!(zone?.ring ?? sound?.ring)
  /** Give every recording of the pad a setting, or take it away. */
  const all = (label: string, key: 'cents' | 'gain' | 'pan' | 'chokeGroup' | 'release', value: number | undefined) =>
    editPad(label, index, midi, (z) => z.map(({ [key]: _, ...rest }) => (value === undefined ? rest : { ...rest, [key]: value }) as Zone), { key })
  const field = (name: string, props: Omit<ComponentProps<typeof Num>, 'onChange'>, onChange: (v: number | undefined) => unknown) => (
    <span className="bar-field">
      {name}
      <Num {...props} onChange={(v) => void onChange(v)} />
    </span>
  )
  return (
    <div className="pad-settings" role="group" aria-label={`${padName(kit, midi)} pad`}>
      <div className="pad-settings-row">
        <Segmented
          size="sm"
          aria-label="Bank"
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ]}
          value={bank ? 'b' : 'a'}
          onValueChange={(v) => useLive.setState({ bank: v === 'b' ? 1 : 0, pad: BANKS[v === 'b' ? 1 : 0]![0]! })}
        />
        <Select {...{ size: 'sm', width: 'full', options, value }} aria-label="Pad sound" placeholder="Own audio" onValueChange={(v) => v && pick(v)} />
        <Button size="sm" variant="ghost" tooltip="Play this pad through an amp on a separate channel" aria-label="Amp this pad on a new channel" onClick={() => ampChannel(padName(kit, midi), zones, sound, true)}>Amp</Button>
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconUpload />, tooltip: 'Use an audio file' }} aria-label="Use an audio file for this pad" onClick={() => void load()} />
        <Button
          {...{ size: 'sm', variant: 'ghost', icon: <IconRotateCcw />, tooltip: 'Put the pad back' }}
          aria-label="Put the pad back"
          {...(changed ? {} : { disabledReason: 'Nothing has been changed' })}
          onClick={() => editPad('Reset pad', index, midi, () => zonesFor({ midi }, midi, own), { name: padName(kitOf({ instruments: {} }, DRUM_KIT)!, midi) })}
        />
      </div>
      <div className="pad-settings-grid">
        {field('Tune', { label: 'Pad tuning', value: zone?.cents ?? 0, min: -2400, max: 2400, step: 10, unit: 'ct' }, (v) => all('Tune pad', 'cents', v ? Math.round(v) : undefined))}
        {field('Level', { label: 'Pad level', value: Math.round((zone?.gain ?? 1) * 100), min: 0, max: 400, unit: '%' }, (v) => all('Change pad level', 'gain', v === undefined || v === 100 ? undefined : v / 100))}
        {field('Pan', { label: 'Pad pan', value: zone?.pan ?? 0, min: -1, max: 1, step: 0.05, digits: 2 }, (v) => all('Pan pad', 'pan', v || undefined))}
        {field('Fade', { label: 'Pad fade', value: zone?.release ?? sound?.release ?? 0.6, min: 0.02, max: 20, step: 0.05, digits: 2, unit: 's', disabled: rings }, (v) => v && all('Change pad fade', 'release', v))}
        <span className="bar-field">
          Ring
          <Switch
            size="sm"
            aria-label="Ring out"
            checked={rings}
            onCheckedChange={(on) => editPad('Change ring out', index, midi, (z) => z.map(({ ring: _, ...rest }) => (on === !!sound?.ring ? rest : { ...rest, ring: on })))}
          />
        </span>
        {field('Choke', { label: 'Pad choke group', value: zone?.chokeGroup, min: 1, max: 99, placeholder: '–' }, (v) => all('Change choke group', 'chokeGroup', v === undefined ? undefined : Math.round(v)))}
      </div>
    </div>
  )
}

// ---- Steps ---------------------------------------------------------------------------------------

const GRIDS: [number, string][] = [[2, '1/8'], [3, '1/8 triplet'], [4, '1/16'], [6, '1/16 triplet'], [8, '1/32']]

function Steps({ kit, channel, index }: { kit: PadNames; channel: SongChannel; index: number }) {
  const song = useSong()
  const timing = timingOf(song)
  const { bank, pad } = useLive()
  const { velocity, follow } = useStudio()
  const playing = useTransport((s) => s.playing)
  const [perBeat, setPerBeat] = useState(4)
  const [bar, setBar] = useState(() => barAt(timing, studio().cursor.step))
  const [at, setAt] = useState<[row: number, cell: number]>([0, 0])
  const [hint, setHint] = useState('')
  const grid = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const last = song.loopBars - 1
  const shown = Math.min(bar, last)
  const [from, to] = [barStart(timing, shown), barStart(timing, shown + 1)]
  const quarter = song.stepsPerBeat
  const divides = (n: number) => Number.isInteger(quarter / n)
  const size = quarter / (divides(perBeat) ? perBeat : (GRIDS.find(([n]) => divides(n))?.[0] ?? 1))
  const cells = Math.max(1, Math.ceil((to - from) / size))
  const beat = timing.beatAt(from)
  const rows = BANKS[bank]!
  const notes = placedNotes(song, index)
  const hits = useMemo(() => {
    const map = new Map<string, Placed[]>()
    for (const note of notes) {
      if (note.start < from || note.start >= to) continue
      const key = `${note.midi} ${Math.floor((note.start - from) / size)}`
      map.set(key, [...(map.get(key) ?? []), note])
    }
    return map
  }, [notes, from, to, size])
  const inBank = (b: number) => notes.filter((n) => n.start >= from && n.start < to && BANKS[b]!.includes(n.midi)).length
  useFrame(() => {
    const position = engine.position()
    if (follow) {
      const now = barAt(timing, position)
      if (now !== bar) setBar(now)
    }
    const inside = position >= from && position < to
    head.current?.style.setProperty('--at', inside ? String((position - from) / (size * cells)) : '-1')
  }, playing)
  // While stopped it shows the bar the song is moved to, so "Go to the start" brings back the first one.
  useEffect(() => useTransport.subscribe((now, before) => now.moves !== before.moves && setBar(barAt(timing, now.position))), [timing])
  const go = (next: number) => {
    const b = clamp(next, 0, last)
    setBar(b)
    if (!playing) setStudio((s) => ({ cursor: { ...s.cursor, step: barStart(timing, b) } }))
  }
  const hear = (midi: number, v: number) => {
    if (!playing) void engine.press('step-' + midi, channel, midi, v, undefined, true)
  }
  const stepOf = (cell: number) => from + Math.round(cell * size)
  const toggle = (row: number, cell: number) => {
    const midi = rows[row]!
    const there = hits.get(`${midi} ${cell}`)
    if (there) editSong('Remove step', (s) => void mapNotes(s, new Set(there.map((n) => n.key)), () => null))
    else {
      editSong('Add step', (s) => void putHit(s, index, midi, stepOf(cell), velocity))
      hear(midi, velocity)
    }
  }
  const cellAt = (x: number, y: number) => {
    const node = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]')
    return node && grid.current?.contains(node) ? { row: Number(node.dataset.row), cell: Number(node.dataset.cell) } : null
  }
  /** A click switches a step. A drag along a row draws more, and up or down on a step sets how hard it is. */
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const start = cellAt(e.clientX, e.clientY)
    if (e.button !== 0 || !start) return
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    setAt([start.row, start.cell])
    const midi = rows[start.row]!
    useLive.setState({ pad: midi })
    const there = hits.get(`${midi} ${start.cell}`)
    const g = gesture(there ? 'Change velocity' : 'Draw steps')
    const drawn = new Set<number>()
    let moved = false
    const draw = (cell: number) => {
      if (drawn.has(cell) || hits.has(`${midi} ${cell}`)) return
      drawn.add(cell)
      g.update((d) => {
        for (const c of drawn) putHit(d.song, index, midi, stepOf(c), velocity)
      })
    }
    if (!there) {
      draw(start.cell)
      hear(midi, velocity)
    }
    const move = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== e.pointerId) return
      if (there) {
        const by = e.clientY - m.clientY
        moved ||= Math.abs(by) > 4
        if (!moved) return
        const next = clamp(there[0]!.velocity + by / 100, 0.02, 1)
        g.update((d) => void mapNotes(d.song, new Set(there.map((n) => n.key)), (n) => ({ ...n, velocity: next })))
        setHint(`${padName(kit, midi)} ${Math.round(next * 100)}`)
        return
      }
      const row = grid.current!.querySelector<HTMLElement>(`[data-row="${start.row}"][data-cell="0"]`)!.getBoundingClientRect()
      const over = cellAt(m.clientX, row.top + row.height / 2)
      if (over) draw(over.cell)
    }
    const up = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== e.pointerId) return
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
      g.end()
      setHint('')
      if (there && !moved) toggle(start.row, start.cell)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }
  const focus = (row: number, cell: number) => {
    const next: [number, number] = [clamp(row, 0, rows.length - 1), clamp(cell, 0, cells - 1)]
    setAt(next)
    grid.current?.querySelector<HTMLElement>(`[data-row="${next[0]}"][data-cell="${next[1]}"]`)?.focus()
  }
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const node = (e.target as Element).closest<HTMLElement>('[data-cell]')
    if (!node || e.ctrlKey || e.metaKey || e.altKey) return
    const [row, cell] = [Number(node.dataset.row), Number(node.dataset.cell)]
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0], Home: [0, -99], End: [0, 99] }[e.key]
    const louder = { '+': 0.05, '=': 0.05, '-': -0.05 }[e.key]
    const there = hits.get(`${rows[row]} ${cell}`)
    if (move) focus(row + move[0]!, cell + move[1]!)
    else if (e.key === 'Enter' || e.key === ' ') toggle(row, cell)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && there) toggle(row, cell)
    else if (louder && there) editSong('Change velocity', (s) => void mapNotes(s, new Set(there.map((n) => n.key)), (n) => ({ ...n, velocity: clamp(n.velocity + louder, 0.02, 1) })), 'step-velocity')
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  const fill = (label: string, offset: number, every: number) =>
    editSong(label, (s) => {
      clearRow(s, index, pad, from, to)
      for (let step = from + offset; step < to; step += every) putHit(s, index, pad, Math.round(step), velocity)
    })
  return (
    <div className="steps-side">
      <div className="steps-bar" role="group" aria-label="Step grid">
        <span className="bar-buttons">
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconChevronLeft /> }} aria-label="Bar before" {...(shown > 0 ? {} : { disabledReason: 'This is the first bar' })} onClick={() => go(shown - 1)} />
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconChevronRight /> }} aria-label="Bar after" {...(shown < last ? {} : { disabledReason: 'This is the last bar' })} onClick={() => go(shown + 1)} />
        </span>
        <span className="steps-place">{`Bar ${shown + 1} of ${last + 1}`}</span>
        <Select
          {...{ size: 'sm', width: 'short', value: String(quarter / size) }}
          aria-label="Length of a step"
          options={GRIDS.map(([value, label]) => ({ value: String(value), label, disabled: !divides(value) }))}
          onValueChange={(v) => v !== null && setPerBeat(Number(v))}
        />
        <span className="steps-hint" aria-live="polite">
          {hint || (inBank(1 - bank) ? `${inBank(1 - bank)} more in bank ${bank ? 'A' : 'B'}` : '')}
        </span>
        <Menu.Root>
          <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: <IconMoreHorizontal />, tooltip: 'Fill and clear' }} aria-label="Fill and clear" />} />
          <Menu.Popup>
            <Menu.Group>
              <Menu.GroupLabel>{padName(kit, pad)}</Menu.GroupLabel>
              <Menu.Item onClick={() => fill('Fill row', 0, beat)}>Every beat</Menu.Item>
              <Menu.Item onClick={() => fill('Fill row', beat / 2, beat)}>Off the beat</Menu.Item>
              <Menu.Item onClick={() => fill('Fill row', beat, beat * 2)}>Backbeat</Menu.Item>
              <Menu.Item onClick={() => fill('Fill row', 0, beat / 2)}>Twice a beat</Menu.Item>
              <Menu.Item onClick={() => fill('Fill row', 0, size)}>Every step</Menu.Item>
              <Menu.Item onClick={() => editSong('Clear row', (s) => clearRow(s, index, pad, from, to))}>Clear the row</Menu.Item>
            </Menu.Group>
            <Menu.Separator />
            <Menu.Item
              onClick={() => {
                setStudio((s) => ({ cursor: { ...s.cursor, step: from }, block: null }))
                void ACTIONS['pattern.fill']!.run()
              }}
            >
              Repeat this bar to the end
            </Menu.Item>
            <Menu.Item onClick={() => editSong('Clear bar', (s) => rows.forEach((midi) => clearRow(s, index, midi, from, to)))}>Clear the bar</Menu.Item>
          </Menu.Popup>
        </Menu.Root>
      </div>
      <div className="steps-scroll">
        <div className="steps" ref={grid} role="grid" aria-label={`Steps, bar ${shown + 1}`} style={{ '--cells': cells } as CSSProperties} onPointerDown={down} onKeyDown={keys}>
          <div className="steps-row steps-ruler" aria-hidden>
            <span />
            {Array.from({ length: cells }, (_, cell) => (
              <span key={cell} data-beat={(cell * size) % beat === 0 || undefined}>
                {(cell * size) % beat === 0 ? (cell * size) / beat + 1 : ''}
              </span>
            ))}
          </div>
          {rows.map((midi, row) => (
            <div key={midi} className="steps-row" role="row" data-selected={midi === pad || undefined}>
              <button
                type="button"
                role="rowheader"
                className="steps-name"
                data-light={midi}
                tabIndex={-1}
                onClick={() => {
                  noteDown('row', midi, velocity)
                  noteUp('row')
                }}
              >
                {padName(kit, midi)}
              </button>
              {Array.from({ length: cells }, (_, cell) => {
                const hit = hits.get(`${midi} ${cell}`)?.[0]
                return (
                  <button
                    key={cell}
                    type="button"
                    role="gridcell"
                    className="step"
                    {...{ 'data-row': row, 'data-cell': cell }}
                    data-on={hit ? true : undefined}
                    data-late={hit && (hit.start !== stepOf(cell) || hit.fx?.delay) ? true : undefined}
                    data-odd={Math.floor((cell * size) / beat) % 2 ? true : undefined}
                    data-beat={(cell * size) % beat === 0 || undefined}
                    tabIndex={at[0] === row && Math.min(at[1], cells - 1) === cell ? 0 : -1}
                    aria-selected={!!hit}
                    aria-label={`${padName(kit, midi)}, ${positionLabel(timing, stepOf(cell))}${hit ? `, velocity ${Math.round(hit.velocity * 100)}` : ''}`}
                    {...(hit ? { style: { '--v': hit.velocity } as CSSProperties } : {})}
                  />
                )
              })}
            </div>
          ))}
          <div className="steps-head" ref={head} aria-hidden />
        </div>
      </div>
    </div>
  )
}
