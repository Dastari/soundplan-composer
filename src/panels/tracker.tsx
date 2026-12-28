import { Button } from 'glass-ux/button'
import { ContextMenu } from 'glass-ux/context-menu'
import { EmptyState } from 'glass-ux/empty-state'
import { Select } from 'glass-ux/select'
import { toast } from 'glass-ux/toast'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { readFx, showFx } from '~/model/fx-codes'
import {
  barAt, barStart, blockAt, blocksOf, channelLabel, clamp, compile, mapNotes, midiName, placedNotes, positionLabel, putNote, safeMidi,
  timingOf, trackerName, usesOf, type Placed,
  hueOf,
} from '~/model/song'
import { addChannel, changeNotes, deleteNotes, paste } from '~/studio/commands'
import { IconGrid, IconMinus, IconPlus } from '~/studio/icons'
import { midiOfKey, playKey } from '~/studio/keys'
import { NoteMenu } from '~/studio/note-menu'
import {
  editSong, isAudible, selectChannel, setStudio, studio, toggleMute, toggleSolo, useSong, useStudio, type Cursor,
} from '~/studio/store'
import { Num, PanelBar } from '~/ui/bits'
import { Canvas, drag, useFrame, type Draw } from '~/ui/canvas'
import { LevelBar } from '~/ui/meter'
import { partColour, partText, partVar, useTheme } from '~/ui/theme'

// Cell layout in characters: note, length, velocity, effects.
const FIELDS = { note: [0, 3], length: [3.5, 4], velocity: [8, 3], fx: [11.5, 8] } as const
const ORDER = ['note', 'length', 'velocity', 'fx'] as const
const CELL = 20.3
const GUTTER = 7.5
const PAD = 0.9
const MOST_COLUMNS = 8

/** Notes by row, highest first, so a chord reads from the top like a score. */
const rowCache = new WeakMap<readonly Placed[], Map<number, { rows: Map<number, Placed[]>; widest: number }>>()
function rowsOf(notes: readonly Placed[], rowSteps: number) {
  let bySize = rowCache.get(notes)
  if (!bySize) rowCache.set(notes, (bySize = new Map()))
  let entry = bySize.get(rowSteps)
  if (!entry) {
    const rows = new Map<number, Placed[]>()
    let widest = 1
    for (const note of notes) {
      const row = Math.floor(note.start / rowSteps)
      const list = rows.get(row)
      if (list) {
        list.push(note)
        widest = Math.max(widest, list.length)
      } else rows.set(row, [note])
    }
    entry = { rows, widest: Math.min(MOST_COLUMNS, widest) }
    bySize.set(rowSteps, entry)
  }
  return entry
}
const valueText = (note: Placed | undefined, field: Cursor['field']) => {
  if (!note) return ''
  if (field === 'note') return midiName(note.midi)
  if (field === 'length') return String(note.length)
  if (field === 'velocity') return String(Math.round(note.velocity * 100))
  return showFx(note.fx)
}
const PER_BEAT = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 96]

interface Editing extends Cursor {
  channel: number
  text: string
}

export function Tracker() {
  const song = useSong()
  const { channel, cursor, range, rowSteps, octave, advance, velocity, channels, layers } = useStudio()
  const playing = useTransport((s) => s.playing)
  const theme = useTheme()
  const timing = timingOf(song)
  const scroller = useRef<HTMLDivElement>(null)
  const heads = useRef<HTMLDivElement>(null)
  const [extra, setExtra] = useState<Record<number, number>>({})
  const [editing, setEditing] = useState<Editing | null>(null)
  const [focused, setFocused] = useState(false)

  const size = Math.round(theme.rem * 0.75)
  const rowHeight = Math.round(theme.rem * 1.25)
  const char = useMemo(() => {
    const g = document.createElement('canvas').getContext('2d')!
    g.font = `${size}px ${theme.mono}`
    return g.measureText('0000000000').width / 10
  }, [size, theme.mono])

  const layout = useMemo(() => {
    let x = GUTTER * char
    return song.channels.map((_, i) => {
      const columns = Math.min(MOST_COLUMNS, rowsOf(placedNotes(song, i), rowSteps).widest + (extra[i] ?? 0))
      const width = (columns * CELL + PAD * 2) * char
      const left = x
      x += width
      return { left, width, columns }
    })
  }, [song, rowSteps, extra, char])
  const rows = Math.ceil(timing.lengthSteps / rowSteps)
  const width = (layout.at(-1)?.left ?? 0) + (layout.at(-1)?.width ?? 0)
  const height = rows * rowHeight

  const cellX = (i: number, column: number) => layout[i]!.left + (PAD + column * CELL) * char
  const noteAt = (c: number, step: number, column: number) => rowsOf(placedNotes(song, c), rowSteps).rows.get(Math.floor(step / rowSteps))?.[column]

  // ---- Scrolling ---------------------------------------------------------------------------------
  const reveal = useCallback(
    (at: { step: number; column: number }, c: number) => {
      const box = scroller.current
      const place = layout[c]
      if (!box || !place) return
      const top = Math.floor(at.step / rowSteps) * rowHeight
      const margin = rowHeight * 3
      if (top < box.scrollTop + margin) box.scrollTop = top - margin
      else if (top + rowHeight > box.scrollTop + box.clientHeight - margin) box.scrollTop = top + rowHeight + margin - box.clientHeight
      const left = place.left + (PAD + at.column * CELL) * char
      const gutter = GUTTER * char
      if (left - gutter < box.scrollLeft) box.scrollLeft = left - gutter - PAD * char
      else if (left + CELL * char > box.scrollLeft + box.clientWidth) box.scrollLeft = left + CELL * char - box.clientWidth
    },
    [layout, rowSteps, rowHeight, char],
  )
  useLayoutEffect(() => {
    if (!playing) reveal(cursor, channel)
    // Only a cursor move scrolls. A wider layout must not pull the view along.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, channel, playing])
  useFrame(() => {
    const box = scroller.current
    if (!box || !studio().follow) return
    const row = Math.floor(engine.position() / rowSteps)
    const top = Math.max(0, row * rowHeight - Math.floor((box.clientHeight * 0.4) / rowHeight) * rowHeight)
    if (Math.abs(box.scrollTop - top) > 0.5) box.scrollTop = top
  }, playing)

  // ---- Drawing -----------------------------------------------------------------------------------
  const draw: Draw = (g, view, t) => {
    const box = scroller.current
    if (!box) return
    const { scrollLeft, scrollTop } = box
    const first = Math.max(0, Math.floor(scrollTop / rowHeight))
    const last = Math.min(rows - 1, Math.ceil((scrollTop + view.height) / rowHeight))
    const gutter = GUTTER * char
    const y = (row: number) => row * rowHeight - scrollTop
    const middle = rowHeight / 2 + 0.5
    g.font = `${size}px ${t.mono}`
    g.textBaseline = 'middle'
    const { length: count } = song.channels

    // Bars and beats.
    for (let row = first; row <= last; row++) {
      const step = row * rowSteps
      const bar = barAt(timing, step)
      const inside = step - barStart(timing, bar)
      const onBar = inside < rowSteps && inside >= 0 && (row === 0 || barAt(timing, step - rowSteps) !== bar)
      const beat = timing.beatAt(step)
      const onBeat = inside % beat < rowSteps
      if (onBar || onBeat) {
        g.fillStyle = t.hover
        g.fillRect(0, y(row), view.width, rowHeight)
        if (onBar) g.fillRect(0, y(row), view.width, rowHeight)
      }
    }
    // Marked cells.
    if (range) {
      const a = layout[range.firstChannel]
      const b = layout[range.lastChannel]
      if (a && b) {
        g.fillStyle = t.accentSoft
        const top = (range.from / rowSteps) * rowHeight - scrollTop
        g.fillRect(a.left - scrollLeft, top, b.left + b.width - a.left, ((range.to - range.from) / rowSteps) * rowHeight)
      }
    }
    const at = engine.position()
    const nowRow = Math.floor(at / rowSteps)
    if (nowRow >= first && nowRow <= last) {
      g.fillStyle = t.accentSoft
      g.fillRect(0, y(nowRow), view.width, rowHeight)
      g.fillStyle = t.accent
      g.fillRect(0, y(nowRow), 2, rowHeight)
    }

    for (let c = 0; c < count; c++) {
      const place = layout[c]!
      const left = place.left - scrollLeft
      if (left > view.width || left + place.width < gutter) continue
      const colour = partColour(t, hueOf(song, c))
      const quiet = !isAudible({ channels, layers }, 'channels', c)
      const placed = placedNotes(song, c)
      const { rows: byRow } = rowsOf(placed, rowSteps)
      g.globalAlpha = quiet ? 0.45 : 1
      // Where each pattern starts.
      let end = 0
      for (const block of blocksOf(song, c)) {
        end = block.start + block.steps
        const top = (block.start / rowSteps) * rowHeight - scrollTop
        if (top > view.height || (end / rowSteps) * rowHeight < scrollTop) continue
        g.fillStyle = t.lineStrong
        g.fillRect(left, Math.round(top), place.width, 1)
      }
      const tail = (end / rowSteps) * rowHeight - scrollTop
      if (tail < view.height) {
        g.fillStyle = t.canvas
        g.globalAlpha = 0.45
        g.fillRect(left, Math.max(0, tail), place.width, view.height)
        g.globalAlpha = quiet ? 0.45 : 1
      }
      // How long each note is held.
      for (const [row, notes] of byRow) {
        for (const [k, note] of notes.entries()) {
          if (k >= place.columns) break
          const from = y(row) + rowHeight * 0.18
          const to = ((note.start + note.length) / rowSteps) * rowHeight - scrollTop - 2
          if (to < 0 || from > view.height) continue
          g.fillStyle = colour
          g.globalAlpha = (quiet ? 0.35 : 0.75) * (0.4 + 0.6 * note.velocity)
          const x = left + (PAD + k * CELL - 0.55) * char
          g.fillRect(Math.round(x), from, 2, Math.max(3, to - from))
        }
      }
      g.globalAlpha = quiet ? 0.45 : 1
      for (let row = first; row <= last; row++) {
        const notes = byRow.get(row)
        const line = y(row) + middle
        const block = blockAt(song, c, row * rowSteps)
        const heading = block && block.start >= row * rowSteps && block.start < (row + 1) * rowSteps ? block : undefined
        for (let k = 0; k < place.columns; k++) {
          const x = left + (PAD + k * CELL) * char
          const note = notes?.[k]
          if (note) {
            g.fillStyle = t.text
            g.fillText(Number.isNaN(note.midi) ? '???' : trackerName(note.midi), x, line)
            if (note.start % rowSteps) {
              // Off the grid. The rule under the pitch shows how far into the row it falls.
              g.fillStyle = t.warning
              g.fillRect(x, line + size * 0.62, ((note.start % rowSteps) / rowSteps) * 3 * char, 1.5)
            }
            g.fillStyle = t.muted
            const held = String(note.length)
            g.fillText(held, x + (FIELDS.length[0] + 4 - Math.min(4, held.length)) * char, line)
            const force = String(Math.round(note.velocity * 100))
            g.fillStyle = partText(t, hueOf(song, c))
            g.fillText(force, x + (FIELDS.velocity[0] + 3 - force.length) * char, line)
            const fx = showFx(note.fx)
            if (fx) {
              g.fillStyle = t.accentText
              g.fillText(fx.length > 8 ? fx.slice(0, 7) + '…' : fx, x + FIELDS.fx[0] * char, line)
            }
          } else {
            g.fillStyle = t.faint
            g.globalAlpha = (quiet ? 0.45 : 1) * (block ? 0.55 : 0.25)
            g.fillText('···', x, line)
            g.globalAlpha = quiet ? 0.45 : 1
          }
        }
        if (notes && notes.length > place.columns) {
          g.fillStyle = t.warning
          g.fillText(`+${notes.length - place.columns}`, left + place.width - 2.4 * char, line)
        } else if (heading && !notes?.[place.columns - 1]?.fx) {
          g.save()
          g.font = `${Math.round(size * 0.86)}px ${t.sans}`
          g.fillStyle = usesOf(song, heading.name) > 1 ? t.accentText : t.faint
          g.textAlign = 'right'
          g.beginPath()
          g.rect(left + (PAD + (place.columns - 1) * CELL + (notes?.[place.columns - 1] ? FIELDS.fx[0] : FIELDS.length[0])) * char, y(row), CELL * char, rowHeight)
          g.clip()
          g.fillText(heading.name, left + place.width - PAD * char, line)
          g.restore()
        }
      }
      g.globalAlpha = 1
      g.fillStyle = t.line
      g.fillRect(Math.round(left + place.width) - 1, 0, 1, view.height)
    }

    // The cursor.
    const place = layout[channel]
    if (place) {
      const [from, length] = FIELDS[cursor.field]
      const x = cellX(channel, Math.min(cursor.column, place.columns - 1)) - scrollLeft + from * char
      const row = Math.floor(cursor.step / rowSteps)
      g.strokeStyle = focused ? t.accent : t.lineStrong
      g.lineWidth = 1.5
      g.beginPath()
      g.roundRect(x - 2.5, y(row) + 1, length * char + 5, rowHeight - 2, 3)
      g.stroke()
    }
    // Bar and row numbers, over anything scrolled beneath them.
    g.fillStyle = t.surface
    g.fillRect(0, 0, gutter, view.height)
    g.textAlign = 'right'
    for (let row = first; row <= last; row++) {
      const step = row * rowSteps
      const bar = barAt(timing, step)
      const inside = step - barStart(timing, bar)
      const beat = timing.beatAt(step)
      const onBar = inside < rowSteps && (row === 0 || barAt(timing, step - rowSteps) !== bar)
      const onBeat = inside % beat < rowSteps
      if (row === nowRow) {
        g.fillStyle = t.accentSoft
        g.fillRect(0, y(row), gutter, rowHeight)
      }
      g.fillStyle = onBar ? t.text : onBeat ? t.muted : t.faint
      const label = onBar || onBeat ? `${bar + 1}.${Math.floor(inside / beat) + 1}` : String(Math.round(inside))
      g.fillText(label, gutter - 1.2 * char, y(row) + middle)
    }
    g.textAlign = 'left'
    g.fillStyle = t.line
    g.fillRect(gutter - 1, 0, 1, view.height)
  }

  // ---- Pointing ----------------------------------------------------------------------------------
  const locate = (event: { clientX: number; clientY: number }) => {
    const box = scroller.current!
    const rect = box.getBoundingClientRect()
    const x = event.clientX - rect.left + box.scrollLeft
    const top = event.clientY - rect.top + box.scrollTop
    let c = layout.findIndex((p) => x < p.left + p.width)
    if (c < 0) c = layout.length - 1
    const place = layout[c]!
    const chars = (x - place.left) / char - PAD
    const column = clamp(Math.floor(chars / CELL), 0, place.columns - 1)
    const inside = chars - column * CELL
    const field = ORDER.findLast((f) => inside >= FIELDS[f][0] - 0.3) ?? 'note'
    return { channel: c, column, field, step: clamp(Math.floor(top / rowHeight), 0, rows - 1) * rowSteps, gutter: event.clientX - rect.left < GUTTER * char }
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!layout.length || event.button === 2 || (event.target as Element).tagName === 'INPUT') return
    const box = scroller.current!
    const rect = box.getBoundingClientRect()
    if (event.clientX > rect.left + box.clientWidth || event.clientY > rect.top + box.clientHeight) return
    const start = locate(event)
    if (start.gutter) {
      engine.seek(start.step)
      return
    }
    const from = event.shiftKey ? { ...cursor, channel } : start
    const mark = (to: typeof start) =>
      setStudio({
        range: {
          ...{ from: Math.min(from.step, to.step), to: Math.max(from.step, to.step) + rowSteps },
          ...{ firstChannel: Math.min(from.channel, to.channel), lastChannel: Math.max(from.channel, to.channel) },
        },
        notes: [],
      })
    if (event.shiftKey) mark(start)
    else {
      selectChannel(start.channel)
      setStudio({ cursor: { step: start.step, column: start.column, field: start.field }, range: null, notes: [], block: null })
    }
    if (event.pointerType === 'touch') return
    drag(event, (e) => {
      const to = locate(e)
      if (to.step !== from.step || to.channel !== from.channel || studio().range) mark(to)
    })
  }

  // ---- Editing -----------------------------------------------------------------------------------
  const move = (change: Partial<Cursor>, c = channel, extend = false) => {
    const next = { ...cursor, ...change }
    next.step = clamp(next.step, 0, (rows - 1) * rowSteps)
    if (extend) {
      const { range: old } = studio()
      // Grow the mark from the corner across from the cursor.
      const anchor = old
        ? { step: old.from === cursor.step ? old.to - rowSteps : old.from, channel: old.firstChannel === channel ? old.lastChannel : old.firstChannel }
        : { step: cursor.step, channel }
      setStudio({
        ...{ cursor: next, channel: c, focus: 'channel', notes: [] },
        range: {
          ...{ from: Math.min(anchor.step, next.step), to: Math.max(anchor.step, next.step) + rowSteps },
          ...{ firstChannel: Math.min(anchor.channel, c), lastChannel: Math.max(anchor.channel, c) },
        },
      })
    } else {
      if (c !== channel) selectChannel(c)
      setStudio({ cursor: next, range: null, notes: [], block: null })
    }
  }
  const sideways = (by: 1 | -1) => {
    const at = ORDER.indexOf(cursor.field) + by
    if (ORDER[at]) return move({ field: ORDER[at] })
    const column = cursor.column + by
    const field = by > 0 ? 'note' : 'fx'
    if (column >= 0 && column < layout[channel]!.columns) return move({ column, field })
    const c = channel + by
    if (layout[c]) move({ column: by > 0 ? 0 : layout[c].columns - 1, field }, c)
  }
  const down = () => move({ step: cursor.step + advance * rowSteps })
  const enter = (midi: number, chord: boolean) => {
    const old = noteAt(channel, cursor.step, cursor.column)
    editSong('Enter note', (s) => {
      if (old) mapNotes(s, new Set([old.key]), () => null)
      putNote(s, channel, {
        ...{ step: old?.start ?? cursor.step, midi, length: old?.length ?? Math.max(1, advance) * rowSteps },
        ...{ velocity: old?.velocity ?? velocity, fx: old?.fx },
      })
    })
    if (chord) {
      const { widest } = rowsOf(placedNotes(studio().doc.song, channel), rowSteps)
      if (cursor.column + 1 >= widest + (extra[channel] ?? 0)) setExtra((x) => ({ ...x, [channel]: cursor.column + 2 - widest }))
      move({ column: Math.min(MOST_COLUMNS - 1, cursor.column + 1) })
    } else down()
  }
  /** End the note above here, as a note-off does. */
  const noteOff = () => {
    const before = placedNotes(song, channel).findLast((n) => n.start < cursor.step)
    if (before) editSong('End note', (s) => void mapNotes(s, new Set([before.key]), (n) => ({ ...n, length: Math.max(1, cursor.step - before.start) })))
    down()
  }
  const commit = (value: Editing) => {
    setEditing(null)
    scroller.current?.focus({ preventScroll: true })
    const old = noteAt(value.channel, value.step, value.column)
    const text = value.text.trim()
    if (text === valueText(old, value.field)) return
    try {
      if (value.field === 'note') {
        if (!text) {
          if (old) editSong('Delete note', (s) => void mapNotes(s, new Set([old.key]), () => null))
          return
        }
        const midi = safeMidi(text[0]!.toUpperCase() + text.slice(1).replace('-', ''))
        if (Number.isNaN(midi)) throw Error(`${text} is not a pitch. Write C4 or F#3.`)
        return enter(midi, false)
      }
      if (!old) throw Error('Enter a note first')
      if (value.field === 'fx') {
        const fx = readFx(text, old.fx)
        editSong('Change effects', (s) => void mapNotes(s, new Set([old.key]), (n) => ({ ...n, fx })))
        const problem = compile(studio().doc.song, studio().doc.conditions).error
        if (problem) toast.warning(problem)
        return
      }
      const number = Number(text)
      if (!Number.isFinite(number) || number < (value.field === 'length' ? 1 : 0)) throw Error(`${text} is not a ${value.field}`)
      editSong(`Change ${value.field}`, (s) =>
        void mapNotes(s, new Set([old.key]), (n) => (value.field === 'length' ? { ...n, length: number } : { ...n, velocity: clamp(number / 100, 0, 1) })),
      )
    } catch (error) {
      toast.warning(error instanceof Error ? error.message : String(error))
    }
  }
  const edit = (text?: string) =>
    setEditing({ ...cursor, channel, text: text ?? valueText(noteAt(channel, cursor.step, cursor.column), cursor.field) })

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing || !layout.length) return
    const command = event.ctrlKey || event.metaKey
    const bar = barAt(timing, cursor.step)
    const take = (run: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      run()
    }
    if (!command && !event.altKey) {
      const { shiftKey: extend } = event
      switch (event.key) {
        case 'ArrowDown':
          return take(() => move({ step: cursor.step + rowSteps }, channel, extend))
        case 'ArrowUp':
          return take(() => move({ step: cursor.step - rowSteps }, channel, extend))
        case 'ArrowRight':
          return take(() => (extend ? channel + 1 < layout.length && move({}, channel + 1, true) : sideways(1)))
        case 'ArrowLeft':
          return take(() => (extend ? channel > 0 && move({}, channel - 1, true) : sideways(-1)))
        case 'PageDown':
          return take(() => move({ step: Math.ceil(barStart(timing, bar + 1) / rowSteps) * rowSteps }, channel, extend))
        case 'PageUp':
          return take(() => move({ step: Math.floor(barStart(timing, cursor.step > barStart(timing, bar) ? bar : Math.max(0, bar - 1)) / rowSteps) * rowSteps }, channel, extend))
        case 'Home':
          return take(() => move({ step: 0 }, channel, extend))
        case 'End':
          return take(() => move({ step: (rows - 1) * rowSteps }, channel, extend))
        case 'Enter':
          return take(() => edit())
        case 'Escape':
          return take(() => setStudio({ range: null, notes: [] }))
        case 'Delete':
        case 'Backspace':
          return take(() => {
            if (range) return deleteNotes()
            const note = noteAt(channel, cursor.step, cursor.column)
            if (note) {
              if (cursor.field === 'fx') editSong('Clear effects', (s) => void mapNotes(s, new Set([note.key]), (n) => ({ ...n, fx: undefined })))
              else editSong('Delete note', (s) => void mapNotes(s, new Set([note.key]), () => null))
            }
            if (event.key === 'Backspace') move({ step: cursor.step - rowSteps })
            else down()
          })
        case 'Insert':
          return take(() => pushRows(1))
        case '[':
          return take(() => setStudio({ octave: clamp(octave - 1, 0, 8) }))
        case ']':
          return take(() => setStudio({ octave: clamp(octave + 1, 0, 8) }))
        case '=':
          return take(noteOff)
      }
      if (cursor.field === 'note') {
        const midi = midiOfKey(event)
        if (midi === null || event.repeat) return
        return take(() => {
          playKey(event.code, midi)
          // While the song runs, keys play along. The record button writes them where they are heard.
          if (!playing) enter(midi, extend)
        })
      }
      if (event.key.length === 1 && event.key !== ' ' && (cursor.field === 'fx' || /\d/.test(event.key))) return take(() => edit(event.key))
    }
    if (command && event.key === 'Delete') return take(() => pushRows(-1))
    if (command && !event.shiftKey && event.key.toLowerCase() === 'v') return take(() => paste(cursor.step))
    // Transposing without a mark means the note under the cursor.
    if (command && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !range && !studio().notes.length) {
      const note = noteAt(channel, cursor.step, cursor.column)
      const by = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1)
      if (note) take(() => {
        setStudio({ notes: [note.key] })
        changeNotes('Transpose', (n) => ({ ...n, midi: clamp(n.midi + by, 0, 127) }), 'transpose')
        setStudio({ notes: [] })
      })
    }
  }
  /** Open or close a row in this pattern. Its length stays, so later patterns do not move. */
  const pushRows = (by: 1 | -1) => {
    const block = blockAt(song, channel, cursor.step)
    if (!block) return
    const local = cursor.step - block.start
    editSong(by > 0 ? 'Insert row' : 'Delete row', (s) => {
      const pattern = s.patterns[block.name]!
      pattern.notes = pattern.notes
        .filter((n) => by > 0 || n[0] < local || n[0] >= local + rowSteps)
        .map((n) => {
          if (n[0] >= local) n[0] += by * rowSteps
          return n
        })
        .filter((n) => n[0] < pattern.steps)
      for (const n of pattern.notes) n[2] = Math.min(n[2], pattern.steps - n[0])
    })
  }

  const current = song.channels.length ? noteAt(channel, cursor.step, cursor.column) : undefined
  const words = song.channels.length
    ? `${positionLabel(timing, cursor.step)}, ${channelLabel(song.channels[channel], channel)}, column ${cursor.column + 1}, ${cursor.field}: ${valueText(current, cursor.field) || 'empty'}`
    : ''
  const editor = editing && layout[editing.channel] ? editing : null

  return (
    <div className="studio-panel">
      <PanelBar label="Tracker settings">
        <Select
          {...{ size: 'sm', width: 'short' }}
          aria-label="Rows per beat"
          value={String(rowSteps)}
          options={PER_BEAT.filter((n) => Number.isInteger(song.stepsPerBeat / n)).map((n) => ({ value: String(song.stepsPerBeat / n), label: n === 1 ? '1 row a beat' : `${n} rows a beat` }))}
          onValueChange={(v) => {
            const next = Number(v)
            if (v) setStudio({ rowSteps: next, snap: next, cursor: { ...cursor, step: Math.floor(cursor.step / next) * next } })
          }}
        />
        <label className="bar-field">
          <span>Octave</span>
          <Num {...{ label: 'Octave', value: octave, min: 0, max: 8 }} onChange={(v) => v !== undefined && setStudio({ octave: Math.round(v) })} />
        </label>
        <label className="bar-field">
          <span>Step</span>
          <Num {...{ label: 'Rows to move after a note', value: advance, min: 0, max: 64 }} onChange={(v) => v !== undefined && setStudio({ advance: Math.round(v) })} />
        </label>
        <label className="bar-field">
          <span>Velocity</span>
          <Num {...{ label: 'Velocity of new notes', value: Math.round(velocity * 100), min: 1, max: 100 }} onChange={(v) => v !== undefined && setStudio({ velocity: v / 100 })} />
        </label>
        <span className="bar-field">
          <span>Columns</span>
          <Button
            {...{ size: 'sm', variant: 'ghost', icon: <IconMinus />, tooltip: 'Remove a note column' }}
            aria-label="Remove a note column"
            {...((extra[channel] ?? 0) > 0 ? {} : { disabledReason: 'Every column holds notes' })}
            onClick={() => setExtra((x) => ({ ...x, [channel]: Math.max(0, (x[channel] ?? 0) - 1) }))}
          />
          <Button
            {...{ size: 'sm', variant: 'ghost', icon: <IconPlus />, tooltip: 'Add a note column' }}
            aria-label="Add a note column"
            {...((layout[channel]?.columns ?? 0) < MOST_COLUMNS ? {} : { disabledReason: 'A channel shows eight columns' })}
            onClick={() => setExtra((x) => ({ ...x, [channel]: (x[channel] ?? 0) + 1 }))}
          />
        </span>
      </PanelBar>
      {song.channels.length === 0 ? (
        <EmptyState icon={<IconGrid />} action={<Button size="sm" onClick={() => addChannel({ sample: 'grand' })}>Add a channel</Button>}>
          This score has recorded layers and no channels.
        </EmptyState>
      ) : (
        <>
          <div className="tracker-heads" ref={heads}>
            <div className="tracker-heads-row" style={{ width: width + 400 }}>
              {song.channels.map((c, i) => {
                const place = layout[i]!
                const name = channelLabel(c, i)
                return (
                  <div key={i} className="tracker-head" data-selected={i === channel || undefined} style={{ left: place.left, width: place.width, '--part': partVar(hueOf(song, i)) } as React.CSSProperties}>
                    <button type="button" className="tracker-name" aria-pressed={i === channel} onClick={() => selectChannel(i)}>
                      {name}
                    </button>
                    <LevelBar {...{ live: playing, label: `${name} level`, orientation: 'horizontal' }} read={() => engine.levelOf('channel', i)} />
                    <MonitorButtons kind="channels" index={i} name={name} />
                  </div>
                )
              })}
            </div>
          </div>
          <ContextMenu.Root>
            <ContextMenu.Trigger
              render={
                <div
                  {...{ ref: scroller, className: 'tracker-grid', tabIndex: 0, role: 'application', onKeyDown, onPointerDown }}
                  aria-label="Tracker"
                  aria-describedby="tracker-cell"
                  onDoubleClick={(e) => (e.target as Element).tagName !== 'INPUT' && !locate(e).gutter && edit()}
                  onContextMenu={(e) => {
                    const at = locate(e)
                    const inside = range && at.step >= range.from && at.step < range.to && at.channel >= range.firstChannel && at.channel <= range.lastChannel
                    if (inside) return
                    selectChannel(at.channel)
                    setStudio({ cursor: { step: at.step, column: at.column, field: at.field }, range: { from: at.step, to: at.step + rowSteps, firstChannel: at.channel, lastChannel: at.channel }, notes: [] })
                  }}
                  onFocus={() => setFocused(true)}
                  onBlur={() => setFocused(false)}
                  onScroll={(e) => {
                    if (heads.current) heads.current.scrollLeft = e.currentTarget.scrollLeft
                  }}
                />
              }
            >
              <div style={{ width, height, position: 'relative' }}>
                <div className="sticky-view">
                  <ScrollCanvas draw={draw} live={playing} scroller={scroller} />
                </div>
                {editor && (
                  <input
                    autoFocus
                    className="cell-editor"
                    aria-label={editor.field}
                    value={editor.text}
                    style={{
                      left: cellX(editor.channel, editor.column) + FIELDS[editor.field][0] * char - 3,
                      top: Math.floor(editor.step / rowSteps) * rowHeight,
                      width: (editor.field === 'fx' ? 22 : FIELDS[editor.field][1] + 1) * char + 6,
                      height: rowHeight,
                      fontSize: size,
                    }}
                    onChange={(e) => setEditing({ ...editor, text: e.target.value })}
                    onBlur={() => editing && commit(editor)}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === 'Enter') commit(editor)
                      if (e.key === 'Escape') {
                        setEditing(null)
                        scroller.current?.focus({ preventScroll: true })
                      }
                    }}
                  />
                )}
              </div>
            </ContextMenu.Trigger>
            <NoteMenu />
          </ContextMenu.Root>
          <span id="tracker-cell" className="sr-only" aria-live="polite">
            {words}
          </span>
        </>
      )}
    </div>
  )
}

/** A canvas that also redraws when its scroller moves. */
/** A canvas pinned to a scroller's window. It draws again whenever the scroller moves. */
export function ScrollCanvas({ draw, live, scroller }: { draw: Draw; live: boolean; scroller: React.RefObject<HTMLElement | null> }) {
  const [, tick] = useState(0)
  // Not a layout effect: the scroller is an ancestor, and its ref is still empty when those run in here.
  useEffect(() => {
    const box = scroller.current!
    let queued = 0
    const moved = () => {
      queued ||= requestAnimationFrame(() => {
        queued = 0
        tick((n) => n + 1)
      })
    }
    box.addEventListener('scroll', moved, { passive: true })
    // The panel may have scrolled itself into place before this ran.
    moved()
    return () => {
      box.removeEventListener('scroll', moved)
      cancelAnimationFrame(queued)
    }
  }, [scroller])
  return <Canvas draw={draw} live={live} />
}

export function MonitorButtons({ kind, index, name }: { kind: 'channels' | 'layers'; index: number; name: string }) {
  const { muted, soloed } = useStudio((s) => s[kind])
  return (
    <span className="monitor">
      <button type="button" data-kind="mute" aria-pressed={muted.includes(index)} aria-label={`Mute ${name}`} title="Mute" onClick={() => toggleMute(kind, index)}>
        M
      </button>
      <button type="button" data-kind="solo" aria-pressed={soloed.includes(index)} aria-label={`Solo ${name}`} title="Solo. Shift-click for this one only." onClick={(e) => toggleSolo(kind, index, e.shiftKey)}>
        S
      </button>
    </span>
  )
}
