// The song as sheet music and guitar tab. It follows the song, and its notes can be picked, moved and played.
import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { Menu } from 'glass-ux/menu'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { TUNINGS } from '~/model/frets'
import { alterIn, barsOf, guessSignature, signatureAt, spell, type Finest, type Signatures, type StaffChoice, type StaffKind, type TabMode } from '~/model/notation'
import { channelLabel, clamp, mapNotes, midiName, placedNotes, positionLabel, timingOf, type Placed, hueOf } from '~/model/song'
import { ACTIONS } from '~/studio/actions'
import { addChannel, deleteNotes, transpose } from '~/studio/commands'
import { IconDownload, IconPrinter, IconStaff, IconZoomIn, IconZoomOut } from '~/studio/icons'
import { midiOfKey, playKey } from '~/studio/keys'
import { changeStaff, scoreParts, signatureNow, useScore } from '~/studio/score'
import { edit, gesture, selectChannel, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { Num, PanelBar } from '~/ui/bits'
import { drag, useFrame } from '~/ui/canvas'
import { partVar } from '~/ui/theme'
import { drawLine, layLines, loadFonts, type Drawn, type Line, type ScorePart } from '~/ui/engrave'

const STAVES: [StaffKind, string][] = [
  ['treble', 'Treble'], ['bass', 'Bass'], ['alto', 'Alto'], ['tenor', 'Tenor'], ['grand', 'Piano'], ['guitar', 'Guitar'], ['bassGuitar', 'Bass guitar'], ['drums', 'Drums'],
]
const TABS: [TabMode, string][] = [['off', 'No tab'], ['with', 'With tab'], ['only', 'Tab only']]
const KEYS = ['C♭ / A♭m', 'G♭ / E♭m', 'D♭ / B♭m', 'A♭ / Fm', 'E♭ / Cm', 'B♭ / Gm', 'F / Dm', 'C / Am', 'G / Em', 'D / Bm', 'A / F♯m', 'E / C♯m', 'B / G♯m', 'F♯ / D♯m', 'C♯ / A♯m']

export function Score() {
  const doc = useStudio((s) => s.doc)
  const song = useSong()
  const { channel, notes: picked } = useStudio()
  const view = useScore()
  const playing = useTransport((s) => s.playing)
  const scroller = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLDivElement>(null)
  const drawn = useRef(new Map<number, Drawn>())
  const [width, setWidth] = useState(0)
  const [ready, setReady] = useState(false)
  const [hint, setHint] = useState('')
  useEffect(() => void loadFonts().then(() => setReady(true)), [])
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    const measure = () => setWidth(Math.max(0, box.clientWidth - 24))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [song.channels.length === 0])

  const signature = signatureNow(doc)
  const bars = barsOf(song)
  const parts = useMemo(() => scoreParts(doc, view, channel), [doc, view, view.view === 'part' ? channel : -1])
  const lines = useMemo(() => (width && ready ? layLines(parts, bars, signature, width / view.scale) : []), [parts, bars, signature, width, view.scale, ready])
  const tops = useMemo(() => {
    let y = 0
    return lines.map((line) => {
      const top = y
      y += line.height * view.scale + 14
      return top
    })
  }, [lines, view.scale])
  const total = lines.length ? tops.at(-1)! + lines.at(-1)!.height * view.scale : 0
  const chosen = song.channels[channel]
  const mine = parts.find((p) => p.channel === channel)
  const choice: StaffChoice = doc.notation?.staves?.[channel] ?? {}

  const lineAt = (step: number) => {
    const bar = bars.findLastIndex((b) => b.start <= step + 1e-6)
    return lines.findIndex((l) => bar >= l.first && bar < l.end)
  }
  // The playhead, and the notes under it.
  const lit = useRef(new Set<Element>())
  const lastLine = useRef(-1)
  useFrame(() => {
    const box = scroller.current
    const bar = head.current
    if (!box || !bar || !lines.length) return
    const position = engine.position()
    const index = lineAt(position)
    const places = drawn.current.get(index)?.places
    if (playing && index !== lastLine.current && index >= 0 && studio().follow) {
      const top = tops[index]!
      const low = top + lines[index]!.height * view.scale
      if (top < box.scrollTop + 8 || low > box.scrollTop + box.clientHeight - 8) box.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' })
    }
    lastLine.current = index
    let x = -1
    if (places?.length) {
      const next = places.findIndex((p) => p.step > position)
      const [a, b] = next < 0 ? [places.at(-1)!, places.at(-1)!] : [places[Math.max(0, next - 1)]!, places[next]!]
      x = b.step > a.step ? a.x + ((position - a.step) / (b.step - a.step)) * (b.x - a.x) : a.x
    }
    bar.style.visibility = x < 0 ? 'hidden' : 'visible'
    if (x >= 0) {
      bar.style.transform = `translate(${x.toFixed(1)}px, ${tops[index]!}px)`
      bar.style.height = `${lines[index]!.height * view.scale}px`
    }
    const now = new Set<Element>()
    if (playing) for (const n of drawn.current.get(index)?.notes ?? []) if (n.from <= position && position < n.to) for (const e of n.elements) now.add(e)
    for (const e of lit.current) if (!now.has(e)) e.removeAttribute('data-sounding')
    for (const e of now) if (!lit.current.has(e)) e.setAttribute('data-sounding', '')
    lit.current = now
  })

  // ---- Pointing ----------------------------------------------------------------------------------
  const nearest = (clientX: number, clientY: number, reach = 11) => {
    let best: { node: SVGElement; away: number } | null = null
    for (const node of scroller.current?.querySelectorAll<SVGElement>('[data-note]') ?? []) {
      const r = node.getBoundingClientRect()
      const away = Math.hypot(Math.max(r.left - clientX, 0, clientX - r.right), Math.max(r.top - clientY, 0, clientY - r.bottom))
      if (away < reach && (!best || away < best.away)) best = { node, away }
    }
    return best?.node ?? null
  }
  const placedAt = (part: number, key: string, step: number): Placed | undefined => {
    const same = placedNotes(song, part).filter((n) => n.key === key)
    return same.sort((a, b) => Math.abs(a.start - step) - Math.abs(b.start - step))[0]
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const box = scroller.current!
    const rect = box.getBoundingClientRect()
    if (e.button !== 0 || e.clientX - rect.left > box.clientWidth) return
    const node = nearest(e.clientX, e.clientY)
    if (!node) {
      const y = e.clientY - rect.top + box.scrollTop - 12
      const index = tops.findLastIndex((t) => t <= y)
      const places = drawn.current.get(index)?.places
      if (!places) return
      const x = e.clientX - rect.left - 12
      const at = places.findLast((p) => p.x <= x + 6) ?? places[0]!
      setStudio((s) => ({ notes: [], range: null, cursor: { ...s.cursor, step: Math.min(at.step, timingOf(song).lengthSteps - 1) } }))
      engine.seek(at.step)
      return
    }
    const part = parts[Number(node.dataset.part)]!
    const note = placedAt(part.channel, node.dataset.note!, Number(node.dataset.step))
    if (!note) return
    const { notes, channel: current } = studio()
    const keep = current === part.channel
    const next = e.shiftKey && keep ? (notes.includes(note.key) ? notes.filter((k) => k !== note.key) : [...notes, note.key]) : keep && notes.includes(note.key) ? notes : [note.key]
    setStudio((s) => ({ channel: part.channel, focus: 'channel', block: null, range: null, notes: next, cursor: { ...s.cursor, step: note.start } }))
    void engine.tap(song.channels[part.channel]!, note.midi, note.velocity, 0.45, note.fx)
    if (part.kind === 'drums' || node.closest('.vf-tabnote')) return
    // Drag up or down to another line, along the key.
    const key = signatureAt(signature, bars.findLastIndex((b) => b.start <= note.start + 1e-6))
    const g = gesture('Move notes')
    let moved = 0
    drag(
      e,
      (m) => {
        const by = Math.round((e.clientY - m.clientY) / (5 * view.scale))
        if (by === moved) return
        moved = by
        const shift = stepsAlongKey(note.midi, by, key) - note.midi
        g.update((d) => void mapNotes(d.song, new Set(next), (n) => ({ ...n, midi: clamp(n.midi + shift, 0, 127) })))
        setHint(midiName(note.midi + shift))
        void engine.tap(song.channels[part.channel]!, note.midi + shift, note.velocity)
      },
      () => {
        if (moved) {
          const shift = stepsAlongKey(note.midi, moved, key) - note.midi
          let keys: string[] = []
          g.update((d) => void (keys = mapNotes(d.song, new Set(next), (n) => ({ ...n, midi: clamp(n.midi + shift, 0, 127) }))))
          setStudio({ notes: keys })
        }
        g.end()
        setHint('')
      },
    )
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const take = (run: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      run()
    }
    const some = picked.length > 0
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') return some ? take(() => transpose((event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1))) : undefined
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      return take(() => {
        const list = placedNotes(song, channel)
        const { cursor } = studio()
        const next = event.key === 'ArrowRight' ? (some ? list.find((n) => n.start > cursor.step) : list.find((n) => n.start >= cursor.step)) : list.findLast((n) => n.start < cursor.step)
        if (!next) return
        setStudio({ notes: [next.key], cursor: { ...cursor, step: next.start } })
        void engine.tap(song.channels[channel]!, next.midi, next.velocity, 0.45, next.fx)
        const index = lineAt(next.start)
        const box = scroller.current
        if (box && index >= 0 && (tops[index]! < box.scrollTop || tops[index]! + lines[index]!.height * view.scale > box.scrollTop + box.clientHeight)) box.scrollTo({ top: Math.max(0, tops[index]! - 8) })
      })
    if ((event.key === 'Delete' || event.key === 'Backspace') && some) return take(deleteNotes)
    if (event.key === 'Escape') return take(() => setStudio({ notes: [], range: null }))
    const midi = midiOfKey(event)
    if (midi !== null && !event.repeat) take(() => playKey(event.code, midi))
  }

  const only = picked.length === 1 ? placedNotes(song, channel).find((n) => n.key === picked[0]) : undefined
  const zoom = (by: number) => useScore.setState((s) => ({ scale: clamp(Math.round(s.scale * by * 20) / 20, 0.45, 2.4) }))
  return (
    <div className="studio-panel">
      <PanelBar
        label="Sheet music settings"
        end={
          <>
            <span className="bar-hint" aria-live="polite">
              {hint || (only ? `${midiName(only.midi)}, ${positionLabel(timingOf(song), only.start)}` : mine?.outside ? `Off the strings: ${mine.outside}` : '')}
            </span>
            <span className="bar-buttons">
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomOut />, tooltip: 'Smaller' }} aria-label="Smaller" onClick={() => zoom(1 / 1.15)} />
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomIn />, tooltip: 'Larger' }} aria-label="Larger" onClick={() => zoom(1.15)} />
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPrinter />, tooltip: 'Print, or save as a PDF' }} aria-label="Print the score" onClick={() => void ACTIONS['file.print']!.run()} />
              <Menu.Root>
                <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: <IconDownload />, tooltip: 'Save the score' }} aria-label="Save the score" />} />
                <Menu.Popup>
                  <Menu.Item onClick={() => void ACTIONS['file.musicxml']!.run()}>MusicXML</Menu.Item>
                  <Menu.Item onClick={() => void ACTIONS['file.tab']!.run()}>Text tab of this part</Menu.Item>
                </Menu.Popup>
              </Menu.Root>
            </span>
          </>
        }
      >
        <Segmented
          size="sm"
          aria-label="Show"
          options={[
            { value: 'full', label: 'Full score' },
            { value: 'part', label: 'This part' },
          ]}
          value={view.view}
          onValueChange={(v) => useScore.setState({ view: v as 'part' | 'full' })}
        />
        {view.view === 'full' && song.channels.length > 1 && (
          <Menu.Root>
            <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost' }}>Parts</Button>} />
            <Menu.Popup>
              {song.channels.map((c, i) => (
                <Menu.CheckboxItem
                  key={i}
                  checked={!view.hidden.includes(i)}
                  closeOnClick={false}
                  onCheckedChange={(on: boolean) => useScore.setState((s) => ({ hidden: on ? s.hidden.filter((h) => h !== i) : [...s.hidden, i] }))}
                >
                  {channelLabel(c, i)}
                </Menu.CheckboxItem>
              ))}
            </Menu.Popup>
          </Menu.Root>
        )}
        <Select
          {...{ size: 'sm', width: 'short', value: doc.notation?.signature === undefined ? 'auto' : String(doc.notation.signature) }}
          aria-label={song.keys?.some(([bar]) => bar > 0) ? 'Key signature at the start' : 'Key signature'}
          options={[{ value: 'auto', label: `Auto, ${KEYS[guessSignature(song) + 7]}` }, ...KEYS.map((label, i) => ({ value: String(i - 7), label }))]}
          onValueChange={(v) =>
            v &&
            edit('Change key signature', (d) => {
              d.notation ??= {}
              if (v === 'auto') delete d.notation.signature
              else d.notation.signature = Number(v)
            })
          }
        />
        <Select
          {...{ size: 'sm', width: 'short', value: String(doc.notation?.finest ?? 'auto') }}
          aria-label="Shortest note"
          options={[{ value: 'auto', label: 'Any note' }, ...[8, 16, 32].map((v) => ({ value: String(v), label: `1/${v} at most` }))]}
          onValueChange={(v) =>
            v &&
            edit('Change shortest note', (d) => {
              d.notation ??= {}
              if (v === 'auto') delete d.notation.finest
              else d.notation.finest = Number(v) as Finest
            })
          }
        />
        <Button {...{ size: 'sm', variant: view.dynamics ? 'soft' : 'ghost', tooltip: 'Show how loud each part is' }} aria-pressed={view.dynamics} onClick={() => useScore.setState((s) => ({ dynamics: !s.dynamics }))}>
          Dynamics
        </Button>
        {chosen && <StaffSettings {...{ part: mine, choice, channel }} />}
      </PanelBar>
      {!song.channels.length ? (
        <EmptyState icon={<IconStaff />} action={<Button size="sm" onClick={() => addChannel({ sample: 'grand' })}>Add a channel</Button>}>
          This score has recorded layers and no channels.
        </EmptyState>
      ) : (
        <div className="score" ref={scroller} tabIndex={0} role="application" aria-label={`Sheet music, ${view.view === 'full' ? 'full score' : channelLabel(chosen, channel)}`} onPointerDown={onPointerDown} onKeyDown={onKeyDown}>
          <div className="score-sheet" style={{ height: total }}>
            {lines.map((line, i) => (
              <ScoreLine key={i} {...{ line, index: i, top: tops[i]!, parts, signature, drawn: drawn.current, scroller, picked, channel, scale: view.scale }} />
            ))}
            <div className="score-head" ref={head} aria-hidden />
          </div>
        </div>
      )}
    </div>
  )
}

/** Move along the lines and spaces, keeping to the key. */
export function stepsAlongKey(midi: number, by: number, signature: number): number {
  if (!by) return midi
  const { letter, octave } = spell(midi, signature)
  const place = octave * 7 + 'CDEFGAB'.indexOf(letter) + by
  const name = 'CDEFGAB'[((place % 7) + 7) % 7]!
  return (Math.floor(place / 7) + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[name]! + alterIn(signature, name)
}

function StaffSettings({ part, choice, channel }: { part: ScorePart | undefined; choice: StaffChoice; channel: number }) {
  const song = useSong()
  const { channels } = song
  const groups = (['Guitar', 'Bass', 'Other'] as const).map((group) => ({ label: group, options: TUNINGS.filter((t) => t.group === group).map((t) => ({ value: t.id, label: t.label })) }))
  return (
    <span className="staff-settings" role="group" aria-label="Part" style={{ '--part': partVar(hueOf(song, channel)) } as React.CSSProperties}>
      <Select
        {...{ size: 'sm', width: 'short', value: String(channel) }}
        aria-label="Part"
        options={channels.map((c, i) => ({ value: String(i), label: channelLabel(c, i) }))}
        onValueChange={(v) => v && selectChannel(Number(v))}
      />
      {part && <StaffChoices {...{ part, choice, groups }} />}
    </span>
  )
}
function StaffChoices({ part, choice, groups }: { part: ScorePart; choice: StaffChoice; groups: { label: string; options: { value: string; label: string }[] }[] }) {
  return (
    <>
      <Select
        {...{ size: 'sm', width: 'short', value: part.kind }}
        aria-label="Staff"
        options={STAVES.map(([value, label]) => ({ value, label }))}
        onValueChange={(v) => v && changeStaff(part.channel, { staff: v as StaffKind, tab: undefined, tuning: undefined })}
      />
      {part.kind !== 'drums' && (
        <Select {...{ size: 'sm', width: 'short', value: part.tab }} aria-label="Tab" options={TABS.map(([value, label]) => ({ value, label }))} onValueChange={(v) => v && changeStaff(part.channel, { tab: v as TabMode })} />
      )}
      {part.tuning && (
        <>
          <Select {...{ size: 'sm', width: 'short', value: part.tuning.id, options: groups }} aria-label="Tuning" onValueChange={(v) => v && changeStaff(part.channel, { tuning: v })} />
          <span className="bar-field">
            Capo
            <Num {...{ label: 'Capo', value: part.capo, min: 0, max: 12 }} onChange={(v) => changeStaff(part.channel, { capo: v ? Math.round(v) : undefined })} />
          </span>
        </>
      )}
      {Object.keys(choice).length > 0 && (
        <Button {...{ size: 'sm', variant: 'ghost', tooltip: 'Choose from the sound again' }} onClick={() => changeStaff(part.channel, { staff: undefined, tab: undefined, tuning: undefined, capo: undefined })}>
          Reset
        </Button>
      )}
    </>
  )
}

/** One line of music. It is only drawn while it is near the window. */
function ScoreLine({ line, index, top, parts, signature, drawn, scroller, picked, channel, scale }: {
  line: Line
  index: number
  top: number
  parts: readonly ScorePart[]
  signature: Signatures
  drawn: Map<number, Drawn>
  scroller: RefObject<HTMLDivElement | null>
  picked: readonly string[]
  channel: number
  scale: number
}) {
  const song = useSong()
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { root: scroller.current, rootMargin: '600px 0px' })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!near || !box.current) return
    drawn.set(index, drawLine(box.current, { parts, bars: barsOf(song), signature }, line, scale, song.stepsPerBeat))
    return () => void drawn.delete(index)
  }, [near, line, parts, signature, scale, index])
  useLayoutEffect(() => {
    const keys = new Set(picked)
    for (const node of box.current?.querySelectorAll<SVGElement>('[data-note]') ?? [])
      node.toggleAttribute('data-chosen', keys.has(node.dataset.note!) && parts[Number(node.dataset.part)]?.channel === channel)
  }, [near, line, parts, signature, scale, picked, channel])
  return <div className="score-line" ref={box} style={{ top, height: line.height * scale }} data-bars={`${line.first + 1}-${line.end}`} />
}
