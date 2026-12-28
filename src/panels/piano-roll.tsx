import { Button } from 'glass-ux/button'
import { ContextMenu } from 'glass-ux/context-menu'
import { EmptyState } from 'glass-ux/empty-state'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { toast } from 'glass-ux/toast'
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { RowEffects } from 'soundplan'
import { engine, useTransport } from '~/audio/engine'
import { kitOf, padName } from '~/model/kit'
import {
  barAt, barStart, blocksOf, channelLabel, clamp, compile, firstFrom, isBlackKey, mapNotes, midiName, pitchClass, placedNotes, positionLabel,
  putNote, round, SCALES, timingOf, type Placed, type SongDraft,
  hueOf,
} from '~/model/song'
import { between, bendThrough, knot, traced, wayName, WAYS, type Knot } from '~/model/shapes'
import { addChannel, deleteNotes, moveNotes, nudge, transpose } from '~/studio/commands'
import { IconCursor, IconEdit, IconEraser, IconPiano, IconZoomIn, IconZoomOut } from '~/studio/icons'
import { midiOfKey, playKey } from '~/studio/keys'
import { NoteMenu } from '~/studio/note-menu'
import { editSong, gesture, isAudible, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { PanelBar } from '~/ui/bits'
import { drag, gloss, type Draw } from '~/ui/canvas'
import { showPan } from '~/ui/dial'
import { Playhead } from '~/ui/playhead'
import { partColour, partSoft, useTheme } from '~/ui/theme'
import { ScrollCanvas } from './tracker'

type Tool = 'select' | 'draw' | 'erase'
type Lane = 'velocity' | 'pan' | 'bendCents' | 'slideCents' | 'vibratoCents' | 'damping' | 'endVolume' | 'pitchCurve' | 'gainCurve'
const LANES: Record<Lane, { label: string; min: number; max: number; rest: number; curve?: boolean; sampled?: boolean; show: (v: number) => string }> = {
  velocity: { label: 'Velocity', min: 0, max: 1, rest: 0, show: (v) => String(Math.round(v * 100)) },
  pan: { label: 'Pan', min: -1, max: 1, rest: 0, show: showPan },
  bendCents: { label: 'Bend in', min: -400, max: 400, rest: 0, show: (v) => `${Math.round(v)} cents` },
  slideCents: { label: 'Slide out', min: -400, max: 400, rest: 0, show: (v) => `${Math.round(v)} cents` },
  vibratoCents: { label: 'Vibrato', min: 0, max: 100, rest: 0, sampled: true, show: (v) => `${Math.round(v)} cents` },
  damping: { label: 'Mute', min: 0, max: 1, rest: 0, sampled: true, show: (v) => `${Math.round(v * 100)} %` },
  endVolume: { label: 'End level', min: 0, max: 2, rest: 1, show: (v) => `${Math.round(v * 100)} %` },
  pitchCurve: { label: 'Pitch curve', min: -300, max: 300, rest: 0, curve: true, sampled: true, show: (v) => `${Math.round(v)} cents` },
  gainCurve: { label: 'Level curve', min: 0, max: 2, rest: 1, curve: true, sampled: true, show: (v) => `${Math.round(v * 100)} %` },
}
const SNAPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32]

/** Give a note a curve. Soundplan takes a pitch curve or a bend and slide, not both. */
function writeCurve(song: SongDraft, note: string, key: 'pitchCurve' | 'gainCurve', points: readonly Knot[]) {
  mapNotes(song, new Set([note]), (n) => {
    const { [key]: _, bendCents, slideCents, ...fx } = n.fx ?? {}
    const others = key === 'pitchCurve' ? fx : { ...fx, ...(bendCents === undefined ? {} : { bendCents }), ...(slideCents === undefined ? {} : { slideCents }) }
    return { ...n, fx: (points.length ? { ...others, [key]: points } : others) as RowEffects }
  })
}

export function PianoRoll() {
  const song = useSong()
  const { channel, notes: picked, snap, scale, loop, loopOn, velocity } = useStudio()
  const instruments = useStudio((s) => s.doc.instruments)
  const kits = useStudio((s) => s.doc.kits)
  const kit = kitOf({ instruments, ...(kits ? { kits } : {}) }, song.channels[channel]?.sample)
  const nameOf = (midi: number) => (kit ? padName(kit, midi) : midiName(midi))
  const playing = useTransport((s) => s.playing)
  const theme = useTheme()
  const timing = timingOf(song)
  const scroller = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<Tool>('select')
  const [lane, setLane] = useState<Lane>('velocity')
  /** The curve point that was touched last. */
  const [touched, setTouched] = useState<{ key: string; at: number } | null>(null)
  const [ghosts, setGhosts] = useState('others')
  const [zoom, setZoom] = useState(56)
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [hint, setHint] = useState('')
  const lastLength = useRef(0)
  const lit = useRef(-1)

  const { rem } = theme
  const rowHeight = Math.round(rem * 0.8)
  const keys = Math.round(rem * (kit ? 6.2 : 3.1))
  const ruler = Math.round(rem * 1.4)
  const laneHeight = Math.round(rem * 5.4)
  const perStep = (zoom * (rem / 16)) / song.stepsPerBeat
  const width = keys + timing.lengthSteps * perStep + rem * 4
  const height = ruler + 128 * rowHeight + laneHeight
  const notes = placedNotes(song, channel)
  const chosen = useMemo(() => new Set(picked), [picked])
  const longest = useMemo(() => notes.reduce((m, n) => Math.max(m, n.length), 0), [notes])
  const inScale = SCALES[scale.name]?.steps ?? []
  const fits = (midi: number) => !!kit || scale.name === 'chromatic' || inScale.includes((((midi - scale.root) % 12) + 12) % 12)

  const x = (step: number) => keys + step * perStep - (scroller.current?.scrollLeft ?? 0)
  const y = (midi: number) => ruler + (127 - midi) * rowHeight - (scroller.current?.scrollTop ?? 0)

  // Open on the notes, not on the top of the keyboard.
  const shown = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || shown.current === channel || !el.clientHeight) return
    shown.current = channel
    const middle = notes.length ? notes.slice(0, 60).reduce((s, n) => s + n.midi, 0) / Math.min(60, notes.length) : 60
    el.scrollTop = (127 - middle) * rowHeight - (el.clientHeight - laneHeight) / 2
  }, [channel, notes, rowHeight, laneHeight])

  const valueOf = (n: Placed) => (lane === 'velocity' ? n.velocity : ((n.fx?.[lane as 'bendCents'] as number | undefined) ?? LANES[lane].rest))
  const laneY = (value: number, top: number) => {
    const { min, max } = LANES[lane]
    return top + 6 + (1 - (clamp(value, min, max) - min) / (max - min)) * (laneHeight - 12)
  }

  /** The middle of every line of a note's curve that can be bent. */
  const bends = (n: Placed, floor: number) => {
    const points: readonly Knot[] = (LANES[lane].curve && n.fx?.[lane as 'pitchCurve']) || []
    return points.flatMap((p, i) => {
      const next = points[i + 1]
      if (!next || p[2] === 'hold' || x(next[0]) - x(p[0]) < 30 || Math.abs(laneY(p[1], floor) - laneY(next[1], floor)) < 12) return []
      const at = (p[0] + next[0]) / 2
      return [{ i, px: x(n.start + at), py: laneY(between(p, next, at), floor) }]
    })
  }
  const draw: Draw = (g, view, t) => {
    const el = scroller.current
    if (!el) return
    const floor = view.height - laneHeight
    const fromStep = Math.max(0, el.scrollLeft / perStep)
    const toStep = Math.min(timing.lengthSteps, (el.scrollLeft + view.width - keys) / perStep)
    g.save()
    g.beginPath()
    g.rect(keys, ruler, view.width - keys, floor - ruler)
    g.clip()
    const top = 127 - Math.floor(el.scrollTop / rowHeight)
    const bottom = Math.max(0, 127 - Math.ceil((el.scrollTop + floor - ruler) / rowHeight))
    for (let midi = top; midi >= bottom; midi--) {
      const row = y(midi)
      if (kit ? kit[midi] : isBlackKey(midi)) {
        g.fillStyle = t.hover
        g.fillRect(keys, row, view.width, rowHeight)
      }
      if (scale.name !== 'chromatic' && !fits(midi)) {
        g.fillStyle = t.canvas
        g.globalAlpha = 0.55
        g.fillRect(keys, row, view.width, rowHeight)
        g.globalAlpha = 1
      }
      if (kit || midi % 12 === 11 || midi % 12 === 4) {
        g.fillStyle = t.line
        g.fillRect(keys, row, view.width, 1)
      }
    }
    grid(g, view.height, fromStep, toStep, t)
    // Where this channel's patterns begin and end.
    let end = 0
    for (const block of blocksOf(song, channel)) {
      end = block.start + block.steps
      if (block.start > toStep || end < fromStep) continue
      g.fillStyle = partSoft(t, hueOf(song, channel))
      g.fillRect(x(block.start), ruler, 1.5, floor)
    }
    if (end < timing.lengthSteps) {
      g.fillStyle = t.canvas
      g.globalAlpha = 0.5
      g.fillRect(x(end), ruler, view.width, floor)
      g.globalAlpha = 1
    }
    if (ghosts === 'others')
      song.channels.forEach((_, c) => {
        if (c === channel || !isAudible(studio(), 'channels', c)) return
        const other = placedNotes(song, c)
        g.fillStyle = partColour(t, hueOf(song, c))
        g.globalAlpha = 0.2
        for (let i = firstFrom(other, fromStep - 400); i < other.length && other[i]!.start < toStep; i++) {
          const n = other[i]!
          g.fillRect(x(n.start), y(n.midi) + 2, Math.max(2, n.length * perStep - 1), rowHeight - 4)
        }
        g.globalAlpha = 1
      })
    const colour = partColour(t, hueOf(song, channel))
    g.font = `${Math.round(rem * 0.62)}px ${t.sans}`
    g.textBaseline = 'middle'
    for (let i = firstFrom(notes, fromStep - longest); i < notes.length && notes[i]!.start < toStep; i++) {
      const n = notes[i]!
      if (n.start + n.length < fromStep || Number.isNaN(n.midi)) continue
      const [left, row] = [x(n.start), y(n.midi)]
      const w = Math.max(3, n.length * perStep - 1)
      const on = chosen.has(n.key)
      g.globalAlpha = 0.35 + 0.65 * n.velocity
      g.fillStyle = on ? t.accent : colour
      g.beginPath()
      g.roundRect(left, row + 1, w, rowHeight - 2, Math.min(3, w / 2))
      g.fill()
      gloss(g, t, row + 1, rowHeight - 2, () => g.fill())
      g.globalAlpha = 1
      if (on) {
        g.strokeStyle = t.text
        g.lineWidth = 1.25
        g.stroke()
      }
      const curve = n.fx?.pitchCurve
      if (curve) {
        g.strokeStyle = t.text
        g.lineWidth = 1.25
        g.beginPath()
        g.moveTo(left, row + rowHeight / 2)
        for (const [offset, cents] of traced(curve)) g.lineTo(left + offset * perStep, row + rowHeight / 2 - (cents / 100) * rowHeight)
        g.stroke()
      }
      if (w > rem * 2 && rowHeight > 10) {
        g.fillStyle = t.canvas
        g.fillText(nameOf(n.midi), left + 4, row + rowHeight / 2 + 0.5)
      }
    }
    if (box) {
      g.fillStyle = t.accentSoft
      g.strokeStyle = t.accent
      g.lineWidth = 1
      g.fillRect(box.x, box.y, box.w, box.h)
      g.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h)
    }
    g.restore()

    // The lane under the notes.
    g.fillStyle = t.surface
    g.fillRect(0, floor, view.width, laneHeight)
    g.fillStyle = t.lineStrong
    g.fillRect(0, floor, view.width, 1)
    g.save()
    g.beginPath()
    g.rect(keys, floor, view.width - keys, laneHeight)
    g.clip()
    const spec = LANES[lane]
    const rest = laneY(spec.rest, floor)
    g.fillStyle = t.line
    for (const part of [0.25, 0.5, 0.75]) g.fillRect(keys, Math.round(laneY(spec.min + (spec.max - spec.min) * part, floor)), view.width, 1)
    if (spec.rest > spec.min) g.fillStyle = t.lineStrong
    g.fillRect(keys, rest, view.width, 1)
    for (let i = firstFrom(notes, fromStep - longest); i < notes.length && notes[i]!.start < toStep; i++) {
      const n = notes[i]!
      const on = chosen.has(n.key)
      g.fillStyle = g.strokeStyle = on ? t.accent : colour
      if (spec.curve) {
        const points = n.fx?.[lane as 'pitchCurve']
        g.globalAlpha = points ? 1 : 0.25
        g.lineWidth = 1.5
        g.beginPath()
        g.moveTo(x(n.start), laneY(points?.[0]?.[0] === 0 ? points[0][1] : spec.rest, floor))
        for (const [offset, value] of traced(points ?? [])) g.lineTo(x(n.start + offset), laneY(value, floor))
        g.lineTo(x(n.start + n.length), laneY(points?.at(-1)?.[1] ?? spec.rest, floor))
        g.stroke()
        for (const [offset, value] of points ?? []) {
          g.beginPath()
          g.arc(x(n.start + offset), laneY(value, floor), 3.5, 0, 7)
          g.fill()
          if (touched?.key !== n.key || touched.at !== offset) continue
          g.strokeStyle = t.text
          g.stroke()
          g.strokeStyle = g.fillStyle
        }
        g.lineWidth = 1.25
        for (const { px, py } of bends(n, floor)) {
          g.beginPath()
          g.moveTo(px, py - 4)
          g.lineTo(px + 4, py)
          g.lineTo(px, py + 4)
          g.lineTo(px - 4, py)
          g.closePath()
          g.fillStyle = t.surface
          g.fill()
          g.stroke()
        }
        g.globalAlpha = 1
      } else {
        const v = laneY(valueOf(n), floor)
        g.globalAlpha = on ? 1 : 0.8
        g.fillRect(x(n.start), Math.min(v, rest), 2.5, Math.max(1.5, Math.abs(rest - v)))
        g.beginPath()
        g.arc(x(n.start) + 1, v, 3.25, 0, 7)
        g.fill()
        g.globalAlpha = 1
      }
    }
    g.restore()
    g.fillStyle = t.muted
    g.font = `${Math.round(rem * 0.68)}px ${t.sans}`
    g.fillText(spec.show(spec.max), 6, floor + 10)
    g.fillText(spec.show(spec.min), 6, floor + laneHeight - 9)

    // Keyboard.
    g.fillStyle = t.surface
    g.fillRect(0, ruler, keys, floor - ruler)
    g.save()
    g.beginPath()
    g.rect(0, ruler, keys, floor - ruler)
    g.clip()
    for (let midi = top; midi >= bottom; midi--) {
      const row = y(midi)
      if (kit) {
        // A kit has one drum to a key, so the column names them.
        if (midi === lit.current) {
          g.fillStyle = t.accentSoft
          g.fillRect(0, row, keys - 1, rowHeight)
        }
        g.fillStyle = t.line
        g.fillRect(0, row, keys - 1, 1)
        g.fillStyle = kit[midi] ? t.text : t.muted
        g.fillText(kit[midi] ?? midiName(midi), 8, row + rowHeight / 2 + 0.5, keys - 14)
        continue
      }
      const black = isBlackKey(midi)
      g.fillStyle = t.keyWhite
      g.fillRect(0, row, keys - 1, rowHeight)
      if (midi === lit.current) {
        g.fillStyle = t.accent
        g.fillRect(0, row, black ? keys * 0.62 : keys - 1, rowHeight)
      } else if (black) {
        g.fillStyle = t.keyBlack
        g.fillRect(0, row, keys * 0.62, rowHeight)
      }
      // White keys meet behind the middle of a black one, and at E–F and B–C.
      g.fillStyle = t.keyInk
      g.globalAlpha = 0.45
      if (black) g.fillRect(keys * 0.62, row + rowHeight / 2, keys * 0.38 - 1, 1)
      else if (midi % 12 === 0 || midi % 12 === 5) g.fillRect(0, row + rowHeight - 1, keys - 1, 1)
      g.globalAlpha = 1
      if (midi % 12 === 0) {
        g.fillStyle = t.keyInk
        g.textAlign = 'right'
        g.fillText(midiName(midi), keys - 5, row + rowHeight / 2 + 0.5)
        g.textAlign = 'left'
      }
    }
    g.restore()
    g.fillStyle = t.lineStrong
    g.fillRect(keys - 1, ruler, 1, view.height)

    // Ruler.
    g.fillStyle = t.surface
    g.fillRect(0, 0, view.width, ruler)
    if (loop) {
      g.fillStyle = loopOn ? t.accentSoft : t.hover
      g.fillRect(Math.max(keys, x(loop.from)), 0, x(loop.to) - Math.max(keys, x(loop.from)), ruler)
    }
    g.font = `${Math.round(rem * 0.72)}px ${t.sans}`
    const wide = (timing.barSteps[1] ?? timing.lengthSteps) * perStep
    const every = Math.max(1, Math.ceil((rem * 2.4) / wide))
    for (let bar = barAt(timing, fromStep); bar < timing.barSteps.length && barStart(timing, bar) <= toStep; bar++) {
      const at = x(barStart(timing, bar))
      if (at < keys - 2 || bar >= song.loopBars) continue
      g.fillStyle = t.lineStrong
      g.fillRect(at, ruler * 0.45, 1, ruler)
      if (bar % every) continue
      g.fillStyle = t.muted
      g.fillText(String(bar + 1), at + 4, ruler / 2 + 0.5)
    }
    g.fillStyle = t.lineStrong
    g.fillRect(0, ruler - 1, view.width, 1)
  }
  const grid = (g: CanvasRenderingContext2D, h: number, from: number, to: number, t: typeof theme) => {
    for (let bar = barAt(timing, from); bar < song.loopBars && barStart(timing, bar) <= to; bar++) {
      const start = barStart(timing, bar)
      const stop = barStart(timing, bar + 1)
      const beat = timing.beatAt(start)
      for (let s = start; s < stop; s += snap * perStep >= 7 ? snap : beat) {
        const onBeat = (s - start) % beat === 0
        g.fillStyle = s === start ? t.lineStrong : t.line
        g.globalAlpha = s === start || onBeat ? 1 : 0.5
        g.fillRect(Math.round(x(s)), 0, 1, h)
      }
      g.globalAlpha = 1
    }
  }

  // ---- Pointing ----------------------------------------------------------------------------------
  const locate = (e: { clientX: number; clientY: number }) => {
    const el = scroller.current!
    const rect = el.getBoundingClientRect()
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top]
    const step = clamp((px - keys + el.scrollLeft) / perStep, 0, timing.lengthSteps - 1e-6)
    const midi = clamp(127 - Math.floor((py - ruler + el.scrollTop) / rowHeight), 0, 127)
    const floor = el.clientHeight - laneHeight
    const area = px > el.clientWidth || py > el.clientHeight ? 'bar' : py < ruler ? 'ruler' : py >= floor ? 'lane' : px < keys ? 'keys' : 'notes'
    return { px, py, step, midi, area, floor }
  }
  const noteUnder = (step: number, midi: number) => {
    const slack = 3 / perStep
    return notes.findLast((n) => n.midi === midi && step >= n.start - (n.length * perStep < 6 ? slack : 0) && step <= n.start + Math.max(n.length, 5 / perStep))
  }
  const grid_ = (step: number) => Math.floor(step / snap) * snap

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button === 2) return
    const start = locate(event)
    if (start.area === 'bar') return
    if (start.area === 'ruler') {
      engine.seek(start.step)
      drag(event, (e) => {
        const to = locate(e)
        const [a, b] = [Math.min(start.step, to.step), Math.max(start.step, to.step)]
        if (b - a < 0.4 * timing.beatAt(a)) return
        const from = barStart(timing, barAt(timing, a))
        setStudio({ loop: { from, to: barStart(timing, barAt(timing, Math.max(from, b - 1)) + 1) }, loopOn: true })
      })
      return
    }
    const sound = song.channels[channel]
    if (!sound) return
    if (start.area === 'keys') {
      const press = (midi: number) => {
        lit.current = midi
        void engine.press('roll', sound, midi, velocity)
      }
      press(start.midi)
      drag(
        event,
        (e) => {
          const { midi } = locate(e)
          if (midi !== lit.current) press(midi)
        },
        () => {
          lit.current = -1
          engine.release('roll')
        },
      )
      return
    }
    if (start.area === 'lane') return laneDown(event, start)
    const hit = noteUnder(start.step, start.midi)
    if (tool === 'erase' || (tool === 'draw' && event.button === 1)) {
      const g = gesture('Erase notes')
      const gone = new Set<string>()
      const wipe = (e: { clientX: number; clientY: number }) => {
        const at = locate(e)
        const n = noteUnder(at.step, at.midi)
        if (!n || gone.has(n.key)) return
        gone.add(n.key)
        g.update((d) => void mapNotes(d.song, gone, () => null))
      }
      wipe(event)
      drag(event, wipe, () => g.end())
      return
    }
    if (hit) return noteDown(event, start, hit)
    if (tool === 'draw') {
      const midi = nearestInScale(start.midi)
      const step = grid_(start.step)
      const length = lastLength.current || Math.max(snap, 1)
      const g = gesture('Draw note')
      let key: string | undefined
      const put = (l: number) => g.update((d) => void (key = putNote(d.song, channel, { step, midi, length: l, velocity })))
      put(length)
      void engine.tap(sound, midi, velocity)
      drag(
        event,
        (e) => {
          const at = locate(e)
          const l = Math.max(snap, grid_(at.step - step) + snap)
          if (Math.abs(at.px - start.px) > 4) {
            put(l)
            lastLength.current = l
          }
        },
        () => {
          g.end()
          setStudio({ notes: key ? [key] : [], range: null, cursor: { ...studio().cursor, step } })
        },
      )
      return
    }
    // Drag a box around notes.
    const keep = event.shiftKey ? studio().notes : []
    setStudio({ notes: keep, range: null, cursor: { ...studio().cursor, step: grid_(start.step) }, focus: 'channel' })
    drag(
      event,
      (e) => {
        const at = locate(e)
        const area = { x: Math.min(start.px, at.px), y: Math.min(start.py, at.py), w: Math.abs(at.px - start.px), h: Math.abs(at.py - start.py) }
        setBox(area)
        const [a, b] = [Math.min(start.step, at.step), Math.max(start.step, at.step)]
        const [low, high] = [Math.min(start.midi, at.midi), Math.max(start.midi, at.midi)]
        const inside = notes.filter((n) => n.start < b && n.start + n.length > a && n.midi >= low && n.midi <= high).map((n) => n.key)
        setStudio({ notes: [...new Set([...keep, ...inside])] })
      },
      () => setBox(null),
    )
  }
  const nearestInScale = (midi: number) => {
    if (!scale.lock) return midi
    for (let d = 0; d < 7; d++) for (const m of [midi - d, midi + d]) if (fits(m)) return m
    return midi
  }
  const noteDown = (event: PointerEvent<HTMLDivElement>, start: ReturnType<typeof locate>, hit: Placed) => {
    const sound = song.channels[channel]!
    const edge = (hit.start + hit.length) * perStep - start.step * perStep
    const resizing = edge < Math.min(8, hit.length * perStep * 0.35)
    const { notes: old } = studio()
    const already = old.includes(hit.key)
    const keys_ = event.shiftKey ? (already ? old.filter((k) => k !== hit.key) : [...old, hit.key]) : already ? old : [hit.key]
    setStudio({ notes: keys_, range: null, focus: 'channel', cursor: { ...studio().cursor, step: grid_(hit.start) } })
    if (!keys_.includes(hit.key)) return
    void engine.tap(sound, hit.midi, hit.velocity, 0.35, hit.fx)
    const set = new Set(keys_)
    // A linked pattern shows its notes in every use. Move the ones in the block that was grabbed.
    const moving = notes.filter((n) => set.has(n.key) && (n.block.order === hit.block.order || n.block.name !== hit.block.name))
    const g = gesture(resizing ? 'Change note length' : event.altKey ? 'Copy notes' : 'Move notes')
    let heard = hit.midi
    let result = keys_
    drag(
      event,
      (e) => {
        const at = locate(e)
        if (Math.abs(at.px - start.px) + Math.abs(at.py - start.py) < 3 && g.base === studio().doc) return
        if (resizing) {
          const want = hit.length + at.step - start.step
          const next = e.shiftKey ? Math.max(1, Math.round(want)) : Math.max(1, Math.round((hit.start + want) / snap) * snap - hit.start || snap)
          const by = next - hit.length
          lastLength.current = next
          g.update((d) => void (result = mapNotes(d.song, set, (n) => ({ ...n, length: Math.max(1, n.length + by) }))))
          setHint(`${next} steps`)
          return
        }
        const raw = at.step - start.step
        const steps = e.shiftKey ? Math.round(raw) : Math.round(raw / snap) * snap
        const first = Math.min(...moving.map((n) => n.start))
        const dx = Math.max(steps, -first)
        let dy = at.midi - start.midi
        if (scale.lock && dy) while (!fits(hit.midi + dy) && Math.abs(dy) < 12) dy += Math.sign(dy)
        g.update((d) => {
          if (event.altKey)
            result = moving.flatMap((n) => putNote(d.song, channel, { step: n.start + dx, midi: clamp(n.midi + dy, 0, 127), length: n.length, velocity: n.velocity, fx: n.fx }) ?? [])
          else result = moveNotes(d.song, moving, dx, dy)
        })
        setStudio({ notes: result })
        setHint(`${positionLabel(timing, hit.start + dx)}, ${nameOf(clamp(hit.midi + dy, 0, 127))}`)
        if (hit.midi + dy !== heard) {
          heard = hit.midi + dy
          void engine.tap(sound, clamp(heard, 0, 127), hit.velocity, 0.25)
        }
      },
      () => {
        g.end()
        setHint('')
        if (g.base !== studio().doc) setStudio({ notes: result })
      },
    )
  }
  const laneDown = (event: PointerEvent<HTMLDivElement>, start: ReturnType<typeof locate>) => {
    const spec = LANES[lane]
    const sampled = !!song.channels[channel]?.sample
    if (!sampled && spec.sampled) return void toast.info(`${spec.label} needs a recorded instrument.`)
    const valueAt = (py: number) => round(clamp(spec.min + (1 - (py - start.floor - 6) / (laneHeight - 12)) * (spec.max - spec.min), spec.min, spec.max), spec.max > 10 ? 0 : 2)
    if (spec.curve) {
      const note = notes.findLast((n) => start.step >= n.start && start.step <= n.start + n.length && (!chosen.size || chosen.has(n.key))) ?? notes.findLast((n) => start.step >= n.start && start.step <= n.start + n.length)
      if (!note) return
      setStudio({ notes: [note.key] })
      const key = lane as 'pitchCurve'
      const old = note.fx?.[key] ?? []
      const span = (note.length - (note.fx?.delay ?? 0)) / (note.fx?.retrigger ?? 1)
      const near = old.findIndex(([o, v]) => Math.hypot(x(note.start + o) - start.px, laneY(v, start.floor) - start.py) < 9)
      const middle = near < 0 ? bends(note, start.floor).find((b) => Math.hypot(b.px - start.px, b.py - start.py) < 8) : undefined
      const g = gesture(near >= 0 && event.altKey ? 'Delete curve point' : 'Shape curve')
      const rest = old.filter((_, i) => i !== near)
      const write = (points: readonly Knot[]) => g.update((d) => writeCurve(d.song, note.key, key, points))
      if (middle) {
        const [from, to] = [old[middle.i]!, old[middle.i + 1]!]
        setTouched({ key: note.key, at: from[0] })
        drag(
          event,
          (e) => write(old.map((p, i) => (i === middle.i ? knot(p[0], p[1], bendThrough((valueAt(locate(e).py) - from[1]) / (to[1] - from[1]))) : p))),
          () => g.end(),
        )
        return
      }
      if (near >= 0 && event.altKey) {
        write(rest)
        setTouched(null)
        return g.end()
      }
      const way = old[near]?.[2]
      const place = (at: ReturnType<typeof locate>) => {
        const offset = round(clamp(at.step - note.start, 0, span), 2)
        const value = valueAt(at.py)
        write([...rest.filter(([o]) => o !== offset), knot(offset, value, way)].sort((a, b) => a[0] - b[0]))
        setTouched({ key: note.key, at: offset })
        setHint(spec.show(value))
      }
      place(start)
      drag(event, (e) => place(locate(e)), () => {
        g.end()
        setHint('')
      })
      return
    }
    const g = gesture(`Change ${spec.label.toLowerCase()}`)
    const values = new Map<string, number>()
    let last = start
    const paint = (at: ReturnType<typeof locate>) => {
      const [a, b] = last.step < at.step ? [last, at] : [at, last]
      const slack = 5 / perStep
      const reach = notes.filter((n) => n.start >= a.step - slack && n.start <= b.step + slack)
      const touched = chosen.size ? reach.filter((n) => chosen.has(n.key)) : reach
      for (const n of touched) {
        const f = b.step - a.step < 1e-6 ? 1 : clamp((n.start - a.step) / (b.step - a.step), 0, 1)
        values.set(n.key, valueAt(a.py + (b.py - a.py) * f))
      }
      last = at
      if (!values.size) return
      g.update((d) => {
        for (const [key, value] of values)
          mapNotes(d.song, new Set([key]), (n) => {
            if (lane === 'velocity') return { ...n, velocity: Math.max(0.01, value) }
            const { [lane as 'bendCents']: _, pitchCurve, ...fx } = n.fx ?? {}
            const bends = lane === 'bendCents' || lane === 'slideCents'
            const others = { ...fx, ...(pitchCurve && !bends ? { pitchCurve } : {}) }
            return { ...n, fx: (value === spec.rest ? others : { ...others, [lane]: value }) as RowEffects }
          })
      })
      setHint(spec.show(valueAt(at.py)))
    }
    paint(start)
    drag(event, (e) => paint(locate(e)), () => {
      g.end()
      setHint('')
    })
  }

  const curve: readonly Knot[] = (LANES[lane].curve && notes.find((n) => n.key === touched?.key)?.fx?.[lane as 'pitchCurve']) || []
  const place = curve.findIndex(([at]) => at === touched?.at)
  const setWay = (value: string) =>
    editSong('Shape curve', (s) => writeCurve(s, touched!.key, lane as 'pitchCurve', curve.map((p, i) => (i === place ? knot(p[0], p[1], WAYS.find((w) => w.value === value)!.way) : p))))

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    if (event.buttons) return
    const at = locate(event)
    let cursor = 'default'
    if (at.area === 'ruler') cursor = 'text'
    else if (at.area === 'lane') cursor = 'ns-resize'
    else if (at.area === 'keys') cursor = 'pointer'
    else {
      const n = noteUnder(at.step, at.midi)
      if (tool === 'erase') cursor = 'crosshair'
      else if (n) cursor = (n.start + n.length - at.step) * perStep < Math.min(8, n.length * perStep * 0.35) ? 'ew-resize' : 'move'
      else if (tool === 'draw') cursor = 'crosshair'
    }
    event.currentTarget.style.cursor = cursor
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const command = event.ctrlKey || event.metaKey
    const take = (run: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      run()
    }
    if (command || event.altKey) return
    const some = picked.length > 0
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
        if (some) take(() => transpose((event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1)))
        return
      case 'ArrowLeft':
      case 'ArrowRight': {
        const by = event.key === 'ArrowRight' ? 1 : -1
        return take(() => {
          if (some) return nudge(by * (event.shiftKey ? 1 : snap))
          // Step through the notes with nothing picked.
          const { cursor } = studio()
          const next = by > 0 ? notes.find((n) => n.start > cursor.step) : notes.findLast((n) => n.start < cursor.step)
          if (next) setStudio({ notes: [next.key], cursor: { ...cursor, step: next.start } })
        })
      }
      case 'Tab': {
        const at = notes.findIndex((n) => chosen.has(n.key))
        const next = notes[at + (event.shiftKey ? -1 : 1)]
        if (next && some) take(() => setStudio({ notes: [next.key], cursor: { ...studio().cursor, step: next.start } }))
        return
      }
      case 'Delete':
      case 'Backspace':
        return take(deleteNotes)
      case 'Escape':
        return take(() => setStudio({ notes: [], range: null }))
    }
    const midi = midiOfKey(event)
    if (midi !== null && !event.repeat) take(() => playKey(event.code, midi))
  }

  const only = picked.length === 1 ? notes.find((n) => n.key === picked[0]) : undefined
  const { error } = compile(song, studio().doc.conditions)
  return (
    <div className="studio-panel">
      <PanelBar
        label="Piano roll settings"
        end={
          <>
            <span className="bar-hint" aria-live="polite">
              {hint || (error ? '' : only ? `${nameOf(only.midi)}, ${positionLabel(timing, only.start)}` : picked.length ? `${picked.length} notes` : '')}
            </span>
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomOut />, tooltip: 'Zoom out' }} aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(6, z / 1.4))} />
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomIn />, tooltip: 'Zoom in' }} aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(400, z * 1.4))} />
          </>
        }
      >
        <Segmented
          {...{ size: 'sm', iconOnly: true, collapse: 'none', value: tool, onValueChange: setTool }}
          aria-label="Tool"
          options={[
            { value: 'select', label: 'Select and move', icon: <IconCursor /> },
            { value: 'draw', label: 'Draw notes', icon: <IconEdit /> },
            { value: 'erase', label: 'Erase notes', icon: <IconEraser /> },
          ]}
        />
        <Select
          {...{ size: 'sm', width: 'short', value: String(snap) }}
          aria-label="Grid"
          options={SNAPS.filter((n) => Number.isInteger(song.stepsPerBeat / n)).map((n) => ({ value: String(song.stepsPerBeat / n), label: n === 1 ? 'Beat' : `1/${n} beat` }))}
          onValueChange={(v) => v && setStudio({ snap: Number(v) })}
        />
        {!kit && (
          <>
            <Select
              {...{ size: 'sm', width: 'short', value: String(scale.root) }}
              aria-label="Scale root"
              options={Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: pitchClass(i) }))}
              onValueChange={(v) => v && setStudio({ scale: { ...scale, root: Number(v) } })}
            />
            <Select
              {...{ size: 'sm', width: 'short', value: scale.name }}
              aria-label="Scale"
              options={Object.entries(SCALES).map(([value, { label }]) => ({ value, label }))}
              onValueChange={(v) => v && setStudio({ scale: { ...scale, name: v } })}
            />
            <Button {...{ size: 'sm', variant: scale.lock ? 'soft' : 'ghost', tooltip: 'New and moved notes stay in the scale' }} aria-pressed={scale.lock} onClick={() => setStudio({ scale: { ...scale, lock: !scale.lock } })}>
              Lock scale
            </Button>
          </>
        )}
        <Button {...{ size: 'sm', variant: ghosts === 'others' ? 'soft' : 'ghost', tooltip: 'Show the other channels behind' }} aria-pressed={ghosts === 'others'} onClick={() => setGhosts((g) => (g === 'others' ? 'none' : 'others'))}>
          Ghosts
        </Button>
        <Select {...{ size: 'sm', width: 'short', value: lane }} aria-label="Lane below the notes" options={Object.entries(LANES).map(([value, l]) => ({ value: value as Lane, label: l.label }))} onValueChange={(v) => v && setLane(v)} />
        {LANES[lane].curve && (
          <Select
            {...{ size: 'sm', width: 'short', value: place < 0 ? null : wayName(curve[place]![2]), placeholder: 'Line' }}
            aria-label="Line after the last point you touched"
            disabled={place < 0 || place === curve.length - 1}
            options={WAYS.map(({ value, label }) => ({ value, label }))}
            onValueChange={(v) => v && setWay(v)}
          />
        )}
      </PanelBar>
      {!song.channels.length ? (
        <EmptyState icon={<IconPiano />} action={<Button size="sm" onClick={() => addChannel({ sample: 'grand' })}>Add a channel</Button>}>
          This score has recorded layers and no channels.
        </EmptyState>
      ) : (
        <ContextMenu.Root>
          <ContextMenu.Trigger
            render={
              <div
                {...{ ref: scroller, className: 'roll', tabIndex: 0, role: 'application', onKeyDown, onPointerDown }}
                aria-label={`Piano roll, ${channelLabel(song.channels[channel], channel)}`}
                onPointerMove={onMove}
                onDoubleClick={(e) => {
                  const at = locate(e)
                  if (tool !== 'select' || at.area !== 'notes') return
                  const hit = noteUnder(at.step, at.midi)
                  if (hit) return deleteNotes()
                  let key: string | undefined
                  const midi = nearestInScale(at.midi)
                  editSong('Add note', (s) => void (key = putNote(s, channel, { step: grid_(at.step), midi, length: lastLength.current || snap, velocity })))
                  if (key) setStudio({ notes: [key] })
                  void engine.tap(song.channels[channel]!, midi, velocity)
                }}
                onContextMenu={(e) => {
                  const at = locate(e)
                  const hit = at.area === 'notes' ? noteUnder(at.step, at.midi) : undefined
                  if (hit && !chosen.has(hit.key)) setStudio({ notes: [hit.key], range: null })
                  setStudio({ cursor: { ...studio().cursor, step: grid_(at.step) } })
                }}
                onWheel={(e) => {
                  if (!e.ctrlKey && !e.metaKey) return
                  const el = scroller.current!
                  const at = locate(e)
                  const next = clamp(zoom * Math.exp(-e.deltaY / 300), 6, 400)
                  setZoom(next)
                  requestAnimationFrame(() => (el.scrollLeft = (at.step * next * (rem / 16)) / song.stepsPerBeat - (at.px - keys)))
                }}
              />
            }
          >
            <div style={{ width, height, position: 'relative' }}>
              <div className="sticky-view">
                <ScrollCanvas draw={draw} live={playing} scroller={scroller} />
                <Playhead {...{ scroller, perStep }} left={keys} snap={(step) => Math.round(step / snap) * snap} />
              </div>
            </div>
          </ContextMenu.Trigger>
          <NoteMenu />
        </ContextMenu.Root>
      )}
    </div>
  )
}
