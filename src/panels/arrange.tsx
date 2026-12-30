import { Button } from 'glass-ux/button'
import { ContextMenu } from 'glass-ux/context-menu'
import { EmptyState } from 'glass-ux/empty-state'
import { Menu } from 'glass-ux/menu'
import { Segmented } from 'glass-ux/segmented'
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { engine, setLoop, useTransport } from '~/audio/engine'
import { clipEnd, trimEnd, trimStart } from '~/model/clips'
import { peaksOf, PEAKS_PER_SECOND, secondsOf } from '~/model/files'
import {
  barAt, barStart, blockAt, blocksOf, channelLabel, clamp, firstFrom, placedNotes, soundName, timingOf, usesOf, type Block,
  hueOf, lookOf,
} from '~/model/song'
import { PATCH_NAMES, soundGroups } from '~/model/sounds'
import { addBlock, addChannel, addSection, copyClip, currentBlock, cutClip, dropBlock, editBlock, editChannel, editSection, moveChannel, removeClip, removeSection, setBars } from '~/studio/commands'
import { IconAutomation, IconFit, IconLayers, IconMusic, IconPlus, IconTrash, IconWaves, IconZoomIn, IconZoomOut } from '~/studio/icons'
import { openLane, songLanes, valueAt, type Lane } from '~/studio/lanes'
import { ActionItem } from '~/studio/note-menu'
import { editSong, gesture, isHeard, selectChannel, selectLayer, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { showPanel } from '~/studio/ui-state'
import { Num, PanelBar } from '~/ui/bits'
import { drag, gloss, type Draw } from '~/ui/canvas'
import { DialValue, Knob, levelCurve, showLevel } from '~/ui/dial'
import { LevelBar } from '~/ui/meter'
import { Playhead } from '~/ui/playhead'
import { partColour, partSoft, partVar, useTheme, type Theme } from '~/ui/theme'
import { drawGrid, drawRuler, type Axis } from '~/ui/timeline'
import { MonitorButtons, ScrollCanvas } from './tracker'

type Height = 's' | 'm' | 'l'
const HEIGHTS: Record<Height, number> = { s: 1.5, m: 2.75, l: 5 }
type Row = { kind: 'channel' | 'layer'; index: number }
type Hit =
  | { area: 'ruler' | 'none' }
  | { area: 'sections'; name?: string; edge?: 'entry' | 'exit' }
  | { area: 'lane'; id: string }
  | { area: 'row'; row: Row; block?: Block; clip?: number; edge?: 'start' | 'end' }

/** Row of a section, so two that overlap can both be read. */
function stackSections(sections: readonly { name: string; entry: number; exit: number }[]) {
  const ends: number[] = []
  return sections.map((s) => {
    let row = ends.findIndex((end) => end <= s.entry)
    if (row < 0) row = ends.length
    ends[row] = s.exit
    return row
  })
}

export function Arrange() {
  const song = useSong()
  const { channel, layer, clip: chosenClip, focus, block, zoom, loop, loopOn, channels, layers, cursor, source, doc } = useStudio()
  const playing = useTransport((s) => s.playing)
  const section = useTransport((s) => s.section)
  const theme = useTheme()
  const timing = timingOf(song)
  const scroller = useRef<HTMLDivElement>(null)
  const heads = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState(Infinity)
  const [height, setHeight] = useState<Height>('m')
  const [moving, setMoving] = useState<{ channel: number; from: number; steps: number; copy: boolean; name: string } | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const [menu, setMenu] = useState<Hit & { step: number }>({ area: 'none', step: 0 })
  const { rem } = theme

  const recording = song.recording ?? []
  const rows: Row[] = [...song.channels.map((_, index) => ({ kind: 'channel' as const, index })), ...recording.map((_, index) => ({ kind: 'layer' as const, index }))]
  const lanes = songLanes(song).filter((l) => l.points.length)
  const sections = song.sections ?? []
  const stacked = stackSections(sections)
  const sectionRows = Math.max(1, ...stacked.map((r) => r + 1))

  const ruler = Math.round(rem * 1.5)
  const line = Math.round(rem * 1.375)
  const sectionsHeight = sectionRows * line
  const top = ruler + sectionsHeight + lanes.length * line
  const rowHeight = Math.round(rem * HEIGHTS[height])
  // Leave room for a track. On short panels, the automation lanes (and
  // exceptionally tall section stacks) scroll into view above the first track.
  const pinLanes = top + rowHeight <= available
  const pinSections = ruler + sectionsHeight + rowHeight <= available
  const pinned = pinLanes ? top : pinSections ? ruler + sectionsHeight : ruler
  const scrollingHeaders = top - pinned
  const perStep = (zoom * (rem / 16)) / song.stepsPerBeat
  const width = Math.round(timing.lengthSteps * perStep + rem * 6)
  const full = top + rows.length * rowHeight + Math.round(rem * 2.5)

  const x = (step: number) => step * perStep - (scroller.current?.scrollLeft ?? 0)
  const rowTop = (i: number) => top + i * rowHeight - (scroller.current?.scrollTop ?? 0)
  const barsOf = (a: number, b: number) => ({ from: barStart(timing, a), to: barStart(timing, b) })

  // ---- Moving with the music ---------------------------------------------------------------------
  const setZoom = (next: number, anchor?: number) => {
    const box = scroller.current
    const value = clamp(next, 0.75, 160)
    if (box) {
      const at = anchor ?? box.clientWidth / 2
      const step = (box.scrollLeft + at) / perStep
      setStudio({ zoom: value })
      requestAnimationFrame(() => {
        box.scrollLeft = step * ((value * (rem / 16)) / song.stepsPerBeat) - at
      })
    }
  }
  const fit = () => {
    const box = scroller.current
    if (box) setStudio({ zoom: clamp(((box.clientWidth - rem) / timing.lengthSteps) * song.stepsPerBeat * (16 / rem), 0.75, 160) })
  }
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom(studio().zoom * Math.exp(-e.deltaY * 0.004), e.clientX - box.getBoundingClientRect().left)
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  })
  // Classic scrollbars take up room. Container units include that gutter in some browsers,
  // pushing the sticky canvas off the top at the bottom of the score. Both panes need the
  // same visible height and scroll range, even when zoom changes the horizontal scrollbar.
  useLayoutEffect(() => {
    const box = scroller.current
    const list = heads.current
    const view = viewport.current
    if (!box || !list || !view) return
    let mirrored = 0
    const follow = () => {
      list.scrollTop = box.scrollTop
      mirrored = list.scrollTop
    }
    const fitView = () => {
      setAvailable(box.clientHeight)
      view.style.width = box.clientWidth + 'px'
      view.style.height = box.clientHeight + 'px'
      list.style.marginBottom = box.offsetHeight - box.clientHeight + 'px'
      follow()
    }
    const move = () => {
      // A touch swipe or keyboard focus may scroll the list itself.
      if (list.scrollTop !== mirrored) box.scrollTop = list.scrollTop
    }
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.defaultPrevented) return
      event.preventDefault()
      const scale = event.deltaMode === 1 ? line : event.deltaMode === 2 ? box.clientHeight : 1
      box.scrollBy(event.deltaX * scale, event.deltaY * scale)
    }
    const resize = new ResizeObserver(fitView)
    resize.observe(box)
    fitView()
    box.addEventListener('scroll', follow)
    list.addEventListener('scroll', move)
    list.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      box.removeEventListener('scroll', follow)
      list.removeEventListener('scroll', move)
      list.removeEventListener('wheel', wheel)
    }
  }, [full, width, line, pinned])
  // Enter compact mode on the tracks. Scroll up for the lanes.
  useLayoutEffect(() => {
    const box = scroller.current
    if (box && box.scrollTop < scrollingHeaders) box.scrollTop = scrollingHeaders
  }, [scrollingHeaders])
  const { id } = useStudio()
  useLayoutEffect(fit, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Drawing -----------------------------------------------------------------------------------
  const draw: Draw = (g, view, t) => {
    const box = scroller.current
    if (!box) return
    const axis: Axis = { timing, x, perStep, from: box.scrollLeft / perStep, to: (box.scrollLeft + view.width) / perStep }
    const header = Math.max(pinned, top - box.scrollTop)
    drawGrid(g, axis, header, view.height - header, t)
    const end = x(timing.lengthSteps)
    rows.forEach((row, i) => {
      const y = rowTop(i)
      if (y > view.height || y + rowHeight < header) return
      const chosen = focus === row.kind && row.index === (row.kind === 'channel' ? channel : layer)
      if (chosen) {
        g.fillStyle = t.hover
        g.fillRect(0, y, view.width, rowHeight)
      }
      const quiet = !isHeard({ channels, layers, source, doc }, row.kind === 'channel' ? 'channels' : 'layers', row.index)
      g.globalAlpha = quiet ? 0.35 : 1
      if (row.kind === 'channel') drawChannel(g, axis, row.index, y, t)
      else drawLayer(g, axis, row.index, y, i, t)
      g.globalAlpha = 1
      g.fillStyle = t.line
      g.fillRect(0, y + rowHeight - 1, view.width, 1)
    })
    if (moving) {
      const i = rows.findIndex((r) => r.kind === 'channel' && r.index === moving.channel)
      const y = rowTop(i)
      g.fillStyle = t.accentSoft
      g.strokeStyle = t.accent
      g.lineWidth = 1.5
      g.beginPath()
      g.roundRect(x(moving.from) + 0.75, y + 1.75, moving.steps * perStep - 1.5, rowHeight - 4, 3)
      g.fill()
      g.stroke()
    }
    if (loop && loopOn) {
      g.fillStyle = t.accent
      g.globalAlpha = 0.5
      for (const s of [loop.from, loop.to]) g.fillRect(Math.round(x(s)), header, 1, view.height)
      g.globalAlpha = 1
    }
    // The edit cursor.
    if (focus === 'channel' && song.channels.length) {
      const i = rows.findIndex((r) => r.kind === 'channel' && r.index === channel)
      g.fillStyle = t.text
      g.fillRect(Math.round(x(cursor.step)), Math.max(header, rowTop(i)), 1, rowHeight - 1)
    }
    if (end < view.width) {
      g.fillStyle = t.canvas
      g.globalAlpha = 0.72
      g.fillRect(end, header, view.width, view.height)
      g.globalAlpha = 1
      g.fillStyle = t.lineStrong
      g.fillRect(end, 0, 1, view.height)
    }
    // Lanes above the parts.
    g.fillStyle = t.surface
    g.fillRect(0, 0, view.width, header)
    if (pinSections) drawSections(g, view.width, t)
    if (pinLanes || header > pinned) {
      g.save()
      if (!pinLanes) {
        g.beginPath()
        g.rect(0, pinned, view.width, header - pinned)
        g.clip()
        g.translate(0, -box.scrollTop)
      }
      if (!pinSections) drawSections(g, view.width, t)
      lanes.forEach((lane, i) => drawLane(g, lane, ruler + sectionsHeight + i * line, axis, view.width, t))
      g.restore()
    }
    drawRuler(g, axis, 0, ruler, view.width, t, loop, loopOn)
    drawMeters(g, axis, t)
    g.fillStyle = t.lineStrong
    g.fillRect(0, header - 1, view.width, 1)
  }
  const drawMeters = (g: CanvasRenderingContext2D, axis: Axis, t: Theme) => {
    g.font = `600 ${Math.round(rem * 0.625)}px ${t.sans}`
    g.fillStyle = t.accentText
    for (const [bar, beats, unit] of song.meter ?? []) {
      const at = axis.x(barStart(timing, bar))
      if (bar < song.loopBars && at > -40) g.fillText(`${beats}/${unit}`, at + 4 + rem * 1.1, ruler / 2 + 1)
    }
  }
  const drawChannel = (g: CanvasRenderingContext2D, axis: Axis, index: number, y: number, t: Theme) => {
    const hue = hueOf(song, index)
    const colour = partColour(t, hue)
    const soft = partSoft(t, hue)
    const notes = placedNotes(song, index)
    let [low, high] = [127, 0]
    for (const n of notes) {
      if (n.midi < low) low = n.midi
      if (n.midi > high) high = n.midi
    }
    const span = Math.max(11, high - low)
    const strip = height === 's' ? 0 : Math.round(rem * 0.875)
    const active = studio().doc.conditions
    for (const b of blocksOf(song, index)) {
      const left = x(b.start)
      const w = b.steps * perStep
      if (left > axis.x(axis.to) || left + w < 0 || b.start >= timing.lengthSteps) continue
      const empty = b.name.startsWith('rest-') && !song.patterns[b.name]?.notes.length
      if (empty) continue
      const off = b.when !== undefined && !active.includes(b.when)
      const on = focus === 'channel' && channel === index && block === b.order
      g.save()
      if (off) g.globalAlpha *= 0.4
      g.beginPath()
      g.roundRect(left + 0.5, y + 1, Math.max(2, w - 1), rowHeight - 3, 3)
      g.fillStyle = soft
      g.fill()
      g.clip()
      if (strip) {
        g.fillStyle = colour
        g.globalAlpha *= on ? 1 : 0.82
        g.fillRect(left, y, w, strip + 1)
        gloss(g, t, y, strip + 1, () => g.fillRect(left, y, w, strip + 1))
        g.globalAlpha = 1
        if (w > rem * 1.5) {
          g.fillStyle = t.onPart
          g.font = `600 ${Math.round(rem * 0.625)}px ${t.sans}`
          g.textBaseline = 'middle'
          const extra = [b.transpose ? `${b.transpose > 0 ? '+' : '−'}${Math.abs(b.transpose)}` : '', b.when ? `if ${b.when}` : ''].filter(Boolean).join(' ')
          g.fillText(b.name + (extra ? `  ${extra}` : ''), Math.max(left, 0) + 5, y + strip / 2 + 1.5)
        }
      }
      g.restore()
      if (on) {
        g.strokeStyle = t.text
        g.lineWidth = 1.5
        g.beginPath()
        g.roundRect(left + 0.75, y + 1.25, Math.max(2, w - 1.5), rowHeight - 3.5, 3)
        g.stroke()
      }
    }
    const [inner, room] = [y + strip + 3, rowHeight - strip - 8]
    const tall = Math.max(1.5, Math.min(rem * 0.3, room / (span + 1)))
    g.fillStyle = colour
    const alpha = g.globalAlpha
    for (let i = firstFrom(notes, axis.from - 800); i < notes.length && notes[i]!.start < axis.to; i++) {
      const n = notes[i]!
      if (Number.isNaN(n.midi) || (n.block.when !== undefined && !active.includes(n.block.when))) continue
      g.globalAlpha = alpha * (0.45 + 0.55 * n.velocity)
      g.fillRect(x(n.start) + 0.5, inner + (1 - (n.midi - low) / span) * (room - tall), Math.max(1, n.length * perStep - 0.75), tall)
    }
    g.globalAlpha = alpha
  }
  const drawLayer = (g: CanvasRenderingContext2D, axis: Axis, index: number, y: number, row: number, t: Theme) => {
    const colour = partColour(t, row)
    const middle = y + rowHeight / 2 - 0.5
    const room = rowHeight / 2 - 4
    for (const [k, clip] of recording[index]!.clips.entries()) {
      const start = timing.secondsAt(clip.step)
      const stop = timing.stepAt(Math.min(timing.lengthSeconds, start + clip.frames / 48000))
      const [left, right] = [x(clip.step), x(stop)]
      if (right < 0 || clip.step > axis.to) continue
      g.save()
      g.beginPath()
      g.roundRect(left + 0.5, y + 1, Math.max(2, right - left - 1), rowHeight - 3, 3)
      g.fillStyle = partSoft(t, row)
      g.fill()
      g.clip()
      const peaks = peaksOf(clip.file)
      g.fillStyle = colour
      const gain = (clip.gain ?? 1) * room * 1.25
      const [a, b] = [Math.max(0, Math.floor(left)), Math.min(g.canvas.clientWidth, Math.ceil(right))]
      if (peaks) {
        let at = Math.floor((timing.secondsAt((a + (scroller.current?.scrollLeft ?? 0)) / perStep) - start + (clip.offset ?? 0)) * PEAKS_PER_SECOND)
        for (let px = a; px < b; px++) {
          const next = Math.max(at + 1, Math.floor((timing.secondsAt((px + 1 + (scroller.current?.scrollLeft ?? 0)) / perStep) - start + (clip.offset ?? 0)) * PEAKS_PER_SECOND))
          let loud = 0
          for (let i = Math.max(0, at); i < next && i < peaks.length; i++) loud = Math.max(loud, peaks[i]!)
          const h = Math.max(0.5, Math.min(room, (loud / 255) * gain))
          g.fillRect(px, middle - h, 1, h * 2)
          at = next - 1 > at ? next : at
        }
      } else g.fillRect(left, middle, right - left, 1)
      if (height !== 's' && right - left > rem * 4) {
        g.font = `600 ${Math.round(rem * 0.625)}px ${t.sans}`
        const label = clip.file.replace(/\.[^.]+$/, '') + (clip.takes?.length ? `  ${clip.takes.length + 1} takes` : '')
        const at = Math.max(left, 0) + 5
        const w = Math.min(g.measureText(label).width + 8, right - at)
        g.fillStyle = t.well
        g.globalAlpha *= 0.75
        g.beginPath()
        g.roundRect(at - 3, y + 3, w, rem * 0.875, 2)
        g.fill()
        g.globalAlpha /= 0.75
        g.fillStyle = t.text
        g.textBaseline = 'middle'
        g.fillText(label, at, y + 3 + rem * 0.45)
      }
      g.restore()
      if (focus === 'layer' && layer === index && k === Math.min(chosenClip, recording[index]!.clips.length - 1)) {
        g.strokeStyle = t.text
        g.lineWidth = 1.5
        g.beginPath()
        g.roundRect(left + 1, y + 1.5, Math.max(3, right - left - 2), rowHeight - 4, 3)
        g.stroke()
      }
    }
  }
  const drawSections = (g: CanvasRenderingContext2D, wide: number, t: Theme) => {
    g.textBaseline = 'middle'
    g.font = `600 ${Math.round(rem * 0.6875)}px ${t.sans}`
    sections.forEach((s, i) => {
      const { from, to } = barsOf(s.entry, s.exit)
      const y = ruler + stacked[i]! * line
      const [left, right] = [x(from), x(to)]
      if (right < 0 || left > wide) return
      const on = section === s.name
      g.fillStyle = on ? t.accent : t.raised
      g.beginPath()
      g.roundRect(left + 0.5, y + 2, right - left - 1.5, line - 5, 3)
      g.fill()
      gloss(g, t, y + 2, line - 5, () => g.fill(), 0.6)
      g.strokeStyle = on ? t.accent : t.lineStrong
      g.lineWidth = 1
      g.stroke()
      if (s.hold !== undefined) {
        // The part that repeats once the section has been entered.
        g.fillStyle = on ? t.onAccent : t.accent
        g.globalAlpha = 0.8
        const hold = Math.max(left, x(barStart(timing, s.hold)))
        g.fillRect(hold + 1, y + line - 6, right - hold - 3, 2)
        g.globalAlpha = 1
      }
      g.save()
      g.beginPath()
      g.rect(left, y, right - left - 4, line)
      g.clip()
      g.fillStyle = on ? t.onAccent : t.text
      g.fillText((s.repeat || s.hold !== undefined ? '↻ ' : '') + s.name, Math.max(left, 0) + 6, y + line / 2)
      g.restore()
    })
    g.fillStyle = t.line
    g.fillRect(0, ruler + sectionsHeight - 1, wide, 1)
  }
  const drawLane = (g: CanvasRenderingContext2D, lane: Lane, y: number, axis: Axis, wide: number, t: Theme) => {
    const values = lane.points.map((p) => p[1])
    const [low, high] = lane.choices ? [lane.min - 0.4, lane.max + 0.4] : [Math.min(...values) - 6, Math.max(...values) + 6]
    const at = (v: number) => y + line - 4 - ((v - low) / (high - low)) * (line - 8)
    g.strokeStyle = t.accent
    g.lineWidth = 1.25
    g.beginPath()
    for (let px = 0; px <= Math.min(wide, x(timing.lengthSteps)); px += 2) {
      const v = at(valueAt(lane, song, axis.from + px / perStep))
      if (px) g.lineTo(px, v)
      else g.moveTo(px, v)
    }
    g.stroke()
    g.fillStyle = t.line
    g.fillRect(0, y + line - 1, wide, 1)
  }

  // ---- Pointing ----------------------------------------------------------------------------------
  const locate = (e: { clientX: number; clientY: number }): Hit & { step: number; px: number } => {
    const box = scroller.current!
    const rect = box.getBoundingClientRect()
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top]
    const step = clamp((px + box.scrollLeft) / perStep, 0, timing.lengthSteps - 1e-6)
    const base = { step, px }
    if (px > box.clientWidth || py > box.clientHeight) return { ...base, area: 'none' }
    if (py < ruler) return { ...base, area: 'ruler' }
    const y = py < pinned ? py : py + box.scrollTop
    if (y < ruler + sectionsHeight) {
      const row = Math.floor((y - ruler) / line)
      const i = sections.findLastIndex((s, k) => stacked[k] === row && px >= x(barStart(timing, s.entry)) - 2 && px <= x(barStart(timing, s.exit)) + 2)
      const s = sections[i]
      if (!s) return { ...base, area: 'sections' }
      const [a, b] = [x(barStart(timing, s.entry)), x(barStart(timing, s.exit))]
      const edge = px > b - 6 ? 'exit' : px < a + 6 ? 'entry' : undefined
      return { ...base, area: 'sections', name: s.name, ...(edge ? { edge } : {}) }
    }
    if (y < top) return { ...base, area: 'lane', id: lanes[Math.floor((y - ruler - sectionsHeight) / line)]?.id ?? 'tempo' }
    const row = rows[Math.floor((y - top) / rowHeight)]
    if (!row) return { ...base, area: 'none' }
    if (row.kind === 'channel') {
      const found = blockAt(song, row.index, step)
      return { ...base, area: 'row', row, ...(found ? { block: found } : {}) }
    }
    const clip = recording[row.index]!.clips.findLastIndex((c) => c.step <= step && timing.secondsAt(step) < timing.secondsAt(c.step) + c.frames / 48000)
    if (clip < 0) return { ...base, area: 'row', row }
    const c = recording[row.index]!.clips[clip]!
    const [a, b] = [x(c.step), x(clipEnd(c, timing))]
    const edge = b - a < 24 ? undefined : px > b - 6 ? 'end' : px < a + 6 ? 'start' : undefined
    return { ...base, area: 'row', row, clip, ...(edge ? { edge } : {}) }
  }
  const nearestBar = (step: number) => {
    const bar = barAt(timing, clamp(step, 0, timing.lengthSteps - 1e-6))
    const [a, b] = [barStart(timing, bar), barStart(timing, bar + 1)]
    return step - a > b - step ? bar + 1 : bar
  }
  const snapped = (step: number) => barStart(timing, nearestBar(step))
  const choose = (hit: ReturnType<typeof locate>) => {
    if (hit.area !== 'row') return
    if (hit.row.kind === 'layer') return selectLayer(hit.row.index, hit.clip)
    selectChannel(hit.row.index)
    const { rowSteps } = studio()
    setStudio({ block: hit.block?.order ?? null, focus: 'channel', notes: [], range: null, cursor: { step: Math.floor(hit.step / rowSteps) * rowSteps, column: 0, field: 'note' } })
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const hit = locate(event)
    const startX = event.clientX
    const moved = (e: globalThis.PointerEvent) => Math.abs(e.clientX - startX) > 4
    if (hit.area === 'ruler') {
      const near = (s: number) => Math.abs(x(s) - hit.px) < 7
      const edge = loop && (near(loop.from) ? 'from' : near(loop.to) ? 'to' : null)
      const anchor = barStart(timing, barAt(timing, hit.step))
      let dragged = false
      drag(
        event,
        (e) => {
          if (!dragged && !moved(e)) return
          dragged = true
          const at = locate(e).step
          if (loop && edge) {
            const next = snapped(at)
            const other = edge === 'from' ? loop.to : loop.from
            if (next !== other) setLoop({ from: Math.min(next, other), to: Math.max(next, other) })
          } else {
            const bar = barAt(timing, at)
            setLoop(at >= anchor ? { from: anchor, to: barStart(timing, bar + 1) } : { from: barStart(timing, bar), to: barStart(timing, barAt(timing, anchor) + 1) })
          }
        },
        () => {
          if (!dragged) engine.seek(event.shiftKey ? hit.step : snapToGrid(hit.step))
        },
      )
      return
    }
    if (hit.area === 'sections' && hit.name) {
      const { name, edge } = hit
      const from = sections.find((s) => s.name === name)!
      const grab = barAt(timing, hit.step)
      const g = gesture(edge ? 'Resize section' : 'Move section')
      let dragged = false
      drag(
        event,
        (e) => {
          if (!dragged && !moved(e)) return
          dragged = true
          const at = locate(e).step
          const near = nearestBar(at)
          const by = clamp(barAt(timing, at) - grab, -from.entry, song.loopBars - from.exit)
          g.update((doc) => {
            const s = doc.song.sections!.find((k) => k.name === name)!
            if (edge === 'entry') s.entry = clamp(near, 0, s.exit - 1)
            else if (edge === 'exit') s.exit = clamp(near, s.entry + 1, song.loopBars)
            else {
              s.entry += by
              s.exit += by
              if (s.hold !== undefined) s.hold += by
            }
            if (s.hold !== undefined) s.hold = clamp(s.hold, s.entry, s.exit - 1)
          })
        },
        () => {
          g.end()
          if (!dragged) setLoop(barsOf(from.entry, from.exit))
        },
      )
      return
    }
    if (hit.area === 'lane') return
    choose(hit)
    if (hit.area !== 'row' || event.pointerType === 'touch') return
    if (hit.row.kind === 'layer' && hit.clip !== undefined) {
      const { index } = hit.row
      const { clip, edge } = hit
      const from = edge === 'end' ? clipEnd(recording[index]!.clips[clip]!, timing) : recording[index]!.clips[clip]!.step
      const g = gesture(edge ? 'Trim clip' : 'Move clip')
      const { file } = recording[index]!.clips[clip]!
      drag(
        event,
        (e) => {
          if (!moved(e)) return
          const { snap } = studio()
          const to = from + (e.clientX - startX) / perStep
          const step = e.shiftKey ? Math.round(to) : Math.round(to / snap) * snap
          g.update((doc) => {
            const c = doc.song.recording![index]!.clips[clip]!
            if (edge === 'start') trimStart(c, timing, step)
            else if (edge === 'end') trimEnd(c, timing, step, secondsOf(file))
            else c.step = clamp(step, 0, timing.lengthSteps - 1)
          })
        },
        g.end,
      )
      return
    }
    if (hit.row.kind === 'channel' && hit.block) {
      const { block: picked } = hit
      const grab = hit.step - picked.start
      let target: { channel: number; step: number; copy: boolean } | null = null
      drag(
        event,
        (e) => {
          if (!target && !moved(e) && Math.abs(e.clientY - event.clientY) < rowHeight / 2) return
          const over = locate(e)
          const to = over.area === 'row' && over.row.kind === 'channel' ? over.row.index : (target?.channel ?? picked.channel)
          const step = clamp(snapped(clamp((over.px + scroller.current!.scrollLeft) / perStep - grab, 0, timing.lengthSteps)), 0, barStart(timing, song.loopBars - 1))
          target = { channel: to, step, copy: e.altKey }
          setMoving({ channel: to, from: step, steps: picked.steps, copy: e.altKey, name: picked.name })
        },
        () => {
          setMoving(null)
          if (target && (target.copy || target.channel !== picked.channel || target.step !== picked.start)) dropBlock(picked, target.channel, target.step, target.copy)
        },
      )
    }
  }
  const snapToGrid = (step: number) => {
    const beat = timing.beatAt(step)
    const bar = barStart(timing, barAt(timing, step))
    const at = perStep * beat < 10 ? snapped(step) : bar + Math.round((step - bar) / beat) * beat
    return at >= timing.lengthSteps ? step : at
  }
  const open = (e: { clientX: number; clientY: number }) => {
    const hit = locate(e)
    if (hit.area === 'sections') {
      if (hit.name) return showPanel('adaptive')
      const bar = barAt(timing, hit.step)
      return void addSection(bar, Math.min(song.loopBars, bar + 4))
    }
    if (hit.area === 'lane') {
      openLane('song', hit.id)
      return showPanel('automation')
    }
    if (hit.area !== 'row') return
    if (hit.row.kind === 'layer') return showPanel('recording')
    if (hit.block && !hit.block.name.startsWith('rest-')) return showPanel('tracker')
    const start = barStart(timing, barAt(timing, hit.step))
    addPatternAt(hit.row.index, start)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const take = (run: () => void) => {
      e.preventDefault()
      e.stopPropagation()
      run()
    }
    const at = rows.findIndex((r) => r.kind === focus && r.index === (focus === 'channel' ? channel : layer))
    const go = (i: number) => {
      const row = rows[clamp(i, 0, rows.length - 1)]
      if (row) (row.kind === 'channel' ? selectChannel : selectLayer)(row.index)
    }
    const blocks = blocksOf(song, channel)
    const step = (by: number) => {
      const here = block ?? blockAt(song, channel, cursor.step)?.order ?? -1
      const next = blocks[clamp(here + by, 0, blocks.length - 1)]
      if (next) setStudio({ block: next.order, cursor: { ...cursor, step: next.start }, notes: [], range: null })
    }
    if (e.key === 'ArrowDown') take(() => go(at + 1))
    else if (e.key === 'ArrowUp') take(() => go(at - 1))
    else if (e.key === 'ArrowRight' && focus === 'channel') take(() => step(1))
    else if (e.key === 'ArrowLeft' && focus === 'channel') take(() => step(-1))
    else if (e.key === 'ArrowRight') take(() => setStudio({ clip: clamp(chosenClip + 1, 0, recording[layer]!.clips.length - 1) }))
    else if (e.key === 'ArrowLeft') take(() => setStudio({ clip: Math.max(0, chosenClip - 1) }))
    else if (e.key === 'Enter') take(() => showPanel(focus === 'channel' ? 'tracker' : 'recording'))
    else if ((e.key === 'Delete' || e.key === 'Backspace') && focus === 'layer') take(() => removeClip(layer, chosenClip))
    else if ((e.key === 'Delete' || e.key === 'Backspace') && focus === 'channel' && block !== null) take(() => void import('~/studio/actions').then((m) => m.ACTIONS['pattern.delete']!.run()))
    else if (e.key === '+' || e.key === '=') take(() => setZoom(zoom * 1.3))
    else if (e.key === '-') take(() => setZoom(zoom / 1.3))
  }

  const sectionsLabel = <span style={{ height: sectionsHeight }}>Sections</span>
  const laneLabels = lanes.map((l) => (
    <button
      key={l.id}
      type="button"
      style={{ height: line }}
      onClick={() => {
        openLane('song', l.id)
        showPanel('automation')
      }}
    >
      {l.label}
    </button>
  ))
  const chosen = focus === 'channel' ? currentBlock() : undefined
  const words =
    focus === 'channel' && song.channels[channel]
      ? `${channelLabel(song.channels[channel], channel)}${chosen ? `, pattern ${chosen.name}, bar ${barAt(timing, chosen.start) + 1}` : ''}`
      : recording[layer]
        ? `Recorded layer ${recording[layer].name}, clip ${Math.min(chosenClip, recording[layer].clips.length - 1) + 1} of ${recording[layer].clips.length}`
        : ''

  return (
    <div className="studio-panel">
      <PanelBar
        label="Arrangement tools"
        end={
          <>
            <label className="bar-field">
              <span>Bars</span>
              <Num {...{ label: 'Song length in bars', value: song.loopBars, min: 1, max: 4096 }} onChange={(v) => v && setBars(v)} />
            </label>
            <Segmented
              size="sm"
              aria-label="Row height"
              options={[
                { value: 's', label: 'S' },
                { value: 'm', label: 'M' },
                { value: 'l', label: 'L' },
              ]}
              value={height}
              onValueChange={(v) => setHeight(v as Height)}
            />
            <span className="bar-buttons">
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomOut />, tooltip: 'Zoom out' }} aria-label="Zoom out" onClick={() => setZoom(zoom / 1.4)} />
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomIn />, tooltip: 'Zoom in' }} aria-label="Zoom in" onClick={() => setZoom(zoom * 1.4)} />
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconFit />, tooltip: 'Show the whole song' }} aria-label="Show the whole song" onClick={fit} />
            </span>
          </>
        }
      >
        <AddPart />
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconLayers /> }} {...(song.channels.length ? {} : { disabledReason: 'Add a channel first' })} onClick={() => addBlock()}>
          Pattern
        </Button>
        <Button
          {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }}
          onClick={() => {
            const bar = barAt(timing, loop?.from ?? cursor.step)
            addSection(bar, loop ? barAt(timing, loop.to - 1) + 1 : Math.min(song.loopBars, bar + 4))
          }}
        >
          Section
        </Button>
      </PanelBar>
      {rows.length === 0 ? (
        <EmptyState icon={<IconMusic />} action={<Button size="sm" onClick={() => addChannel({ sample: 'grand' })}>Add a channel</Button>}>
          This song has no parts.
        </EmptyState>
      ) : (
        <div className="arrange">
          <div className="arrange-side">
            <div className="arrange-corner" style={{ height: pinned }}>
              <span style={{ height: ruler }}>Bars</span>
              {pinSections && sectionsLabel}
              {pinLanes && laneLabels}
            </div>
            <div
              className="arrange-heads"
              ref={heads}
              style={{ overflowY: 'auto', scrollbarWidth: 'none', overscrollBehavior: 'contain' }}
            >
              <div style={{ height: full - pinned }}>
                {scrollingHeaders > 0 && (
                  <div className="arrange-corner" style={{ height: scrollingHeaders }}>
                    {!pinSections && sectionsLabel}
                    {laneLabels}
                  </div>
                )}
                {rows.map((row, i) => (
                  <Head
                    key={row.kind + row.index}
                    {...{ row, i, height, rowHeight, playing }}
                    dropBefore={row.kind === 'channel' && dropAt === row.index}
                    dropAfter={row.kind === 'channel' && dropAt === song.channels.length && row.index === song.channels.length - 1}
                    onMove={(e, end) => {
                      const rect = heads.current!.getBoundingClientRect()
                      const to = clamp(Math.round((e.clientY - rect.top + heads.current!.scrollTop - scrollingHeaders) / rowHeight), 0, song.channels.length)
                      setDropAt(end ? null : to)
                      if (end) moveChannel(row.index, to > row.index ? to - 1 : to)
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
          <ContextMenu.Root>
            <ContextMenu.Trigger
              render={
                <div
                  {...{ ref: scroller, className: 'lanes', tabIndex: 0, role: 'application', onKeyDown, onPointerDown }}
                  aria-label="Arrangement"
                  aria-describedby="arrange-words"
                  onDoubleClick={open}
                  onPointerMove={(e) => {
                    if (e.buttons) return
                    const hit = locate(e)
                    const edge = hit.area === 'sections' || hit.area === 'row' ? hit.edge : hit.area === 'ruler' && loop && [loop.from, loop.to].some((s) => Math.abs(x(s) - hit.px) < 7)
                    e.currentTarget.style.cursor = edge ? 'ew-resize' : hit.area === 'ruler' || hit.area === 'lane' ? 'pointer' : hit.area === 'row' && (hit.clip !== undefined || (hit.block && !hit.block.name.startsWith('rest-'))) ? 'grab' : 'default'
                  }}
                  onContextMenu={(e) => {
                    const hit = locate(e)
                    setMenu(hit)
                    choose(hit)
                  }}
                />
              }
            >
              <div style={{ width, height: full, minWidth: '100%', minHeight: '100%', position: 'relative' }}>
                <div className="sticky-view" ref={viewport}>
                  <ScrollCanvas draw={draw} live={false} scroller={scroller} />
                  <Playhead {...{ scroller, perStep }} snap={snapToGrid} />
                </div>
              </div>
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
              <LaneMenu hit={menu} />
            </ContextMenu.Popup>
          </ContextMenu.Root>
          <span id="arrange-words" className="sr-only" aria-live="polite">
            {words}
          </span>
        </div>
      )}
    </div>
  )
}

function addPatternAt(channel: number, step: number) {
  selectChannel(channel)
  const { rowSteps } = studio()
  void import('~/model/song').then(({ ensureBlock, makeUnique }) => {
    let order: number | undefined
    editSong('Add pattern', (song) => {
      const found = ensureBlock(song, channel, step)
      order = found?.order
      if (found?.name.startsWith('rest-')) makeUnique(song, channel, found.order)
    })
    setStudio({ block: order ?? null, cursor: { step: Math.floor(step / rowSteps) * rowSteps, column: 0, field: 'note' } })
  })
}

function LaneMenu({ hit }: { hit: Hit & { step: number } }) {
  const song = useSong()
  const timing = timingOf(song)
  if (hit.area === 'sections' && hit.name) {
    const { name } = hit
    const s = song.sections?.find((k) => k.name === name)
    if (!s) return null
    return (
      <>
        <ContextMenu.Item onClick={() => void engine.play(0, name)}>Play section</ContextMenu.Item>
        <ContextMenu.Item onClick={() => setLoop({ from: barStart(timing, s.entry), to: barStart(timing, s.exit) })}>Loop section</ContextMenu.Item>
        <ContextMenu.CheckboxItem checked={!!s.repeat} onCheckedChange={(on: boolean) => editSection('Change repeat', name, (d) => void (d.repeat = on))}>
          Repeat
        </ContextMenu.CheckboxItem>
        <ContextMenu.Item onClick={() => showPanel('adaptive')}>Edit section…</ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item tone="danger" icon={<IconTrash />} onClick={() => removeSection(name)}>
          Delete section
        </ContextMenu.Item>
      </>
    )
  }
  if (hit.area === 'row' && hit.row.kind === 'layer')
    return (
      <>
        <ContextMenu.Item icon={<IconWaves />} onClick={() => showPanel('recording')}>
          Edit layer…
        </ContextMenu.Item>
        {hit.clip !== undefined && (
          <>
            <ContextMenu.Item onClick={() => cutClip(hit.row.index, hit.clip!, Math.round(hit.step / studio().snap) * studio().snap)}>Split here</ContextMenu.Item>
            <ContextMenu.Item onClick={() => copyClip(hit.row.index, hit.clip!)}>Repeat clip</ContextMenu.Item>
            <ContextMenu.Separator />
            <ContextMenu.Item tone="danger" icon={<IconTrash />} onClick={() => removeClip(hit.row.index, hit.clip!)}>
              Delete clip
            </ContextMenu.Item>
          </>
        )}
      </>
    )
  if (hit.area === 'row' && hit.block && !hit.block.name.startsWith('rest-')) {
    const { name, transpose } = hit.block
    const uses = usesOf(song, name)
    return (
      <>
        <ContextMenu.Item onClick={() => showPanel('tracker')}>Open in the tracker</ContextMenu.Item>
        <ContextMenu.Item onClick={() => showPanel('piano')}>Open in the piano roll</ContextMenu.Item>
        <ContextMenu.Separator />
        <ActionItem id="pattern.repeat" />
        <ActionItem id="pattern.duplicate" />
        <ActionItem id="pattern.fill" />
        <ActionItem id="pattern.unique" disabledReason={uses > 1 ? null : 'This pattern is used once'} />
        <ActionItem id="pattern.split" />
        <ActionItem id="pattern.join" />
        <ContextMenu.Submenu label="Transpose this use">
          {[12, 7, 5, 1, 0, -1, -5, -7, -12].map((n) => (
            <ContextMenu.CheckboxItem key={n} checked={transpose === n} onCheckedChange={() => editBlock('Transpose pattern', { transpose: n })}>
              {n === 0 ? 'None' : `${n > 0 ? '+' : '−'}${Math.abs(n)}`}
            </ContextMenu.CheckboxItem>
          ))}
        </ContextMenu.Submenu>
        <ActionItem id="pattern.loop" />
        <ContextMenu.Separator />
        <ActionItem id="pattern.clear" />
        <ActionItem id="pattern.delete" />
      </>
    )
  }
  if (hit.area === 'row')
    return (
      <>
        <ContextMenu.Item icon={<IconPlus />} onClick={() => addPatternAt(hit.row.index, barStart(timing, barAt(timing, hit.step)))}>
          Add pattern here
        </ContextMenu.Item>
        <ActionItem id="edit.paste" />
        <ContextMenu.Separator />
        <ActionItem id="channel.duplicate" />
        <ActionItem id="channel.delete" />
      </>
    )
  if (hit.area === 'lane')
    return (
      <ContextMenu.Item
        icon={<IconAutomation />}
        onClick={() => {
          openLane('song', hit.id)
          showPanel('automation')
        }}
      >
        Edit lane
      </ContextMenu.Item>
    )
  return (
    <>
      <ContextMenu.Item onClick={() => addSection(barAt(timing, hit.step), Math.min(song.loopBars, barAt(timing, hit.step) + 4))}>Add section here</ContextMenu.Item>
      <ActionItem id="bars.insert" />
      <ActionItem id="bars.delete" />
      <ContextMenu.Item onClick={() => setLoop(null)}>Clear loop</ContextMenu.Item>
    </>
  )
}

function Head({
  row, i, height, rowHeight, playing, dropBefore, dropAfter, onMove,
}: {
  row: Row
  i: number
  height: Height
  rowHeight: number
  playing: boolean
  dropBefore: boolean
  dropAfter: boolean
  onMove: (e: globalThis.PointerEvent, end: boolean) => void
}) {
  const song = useSong()
  const { focus, channel, layer } = useStudio()
  const own = row.kind === 'channel'
  const part = own ? song.channels[row.index]! : song.recording![row.index]!
  const name = own ? channelLabel(song.channels[row.index], row.index) : song.recording![row.index]!.name
  const title = own ? lookOf(song.channels[row.index]).label || soundName(song.channels[row.index]!.sample ?? song.channels[row.index]!.patch) : name
  const chosen = focus === row.kind && row.index === (own ? channel : layer)
  const select = () => (own ? selectChannel : selectLayer)(row.index)
  const level = 'vol' in part ? part.vol : (part.gain ?? 1)
  const setLevel = (v: number) =>
    own
      ? editChannel('Change level', (c) => void (c.vol = v), 'vol', row.index)
      : editSong('Change level', (d) => void (d.recording![row.index]!.gain = v), 'layer-gain-' + row.index)
  const dial = { label: `${name} level`, value: level, min: 0, max: 2, step: 0.005, reset: own ? 0.7 : 1, format: showLevel, onChange: setLevel }
  return (
    <div
      className="arrange-head"
      data-selected={chosen || undefined}
      data-size={height}
      data-drop={dropBefore ? 'before' : dropAfter ? 'after' : undefined}
      style={{ height: rowHeight, '--part': partVar(own ? hueOf(song, row.index) : i) } as CSSProperties}
      onDoubleClick={() => showPanel(own ? 'instrument' : 'recording')}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest('button:not(.arrange-name),[role="slider"],.arrange-value')) return
        select()
        if (!own || e.pointerType === 'touch') return
        const { clientY } = e
        let on = false
        drag(e, (m) => (on ||= Math.abs(m.clientY - clientY) > 6) && onMove(m, false), (m) => on && onMove(m, true))
      }}
    >
      <span className="arrange-number" aria-hidden>
        {own ? String(row.index + 1).padStart(2, '0') : <IconWaves size="sm" />}
      </span>
      <button type="button" className="arrange-name" aria-pressed={chosen} aria-label={name} onClick={select}>
        {title}
      </button>
      <MonitorButtons kind={own ? 'channels' : 'layers'} index={row.index} name={name} />
      {height !== 's' && (
        <>
          <span className="arrange-level">
            <LevelBar {...{ live: playing, label: `${name} level`, orientation: 'horizontal' }} read={() => engine.levelOf(row.kind, row.index)} />
          </span>
          <DialValue {...dial} className="arrange-value" />
          <Knob {...dial} {...{ curve: levelCurve, caption: false, colour: 'var(--part)' }} />
        </>
      )}
    </div>
  )
}

/** Pick a sound for a new channel. */
export function AddPart({ children = 'Channel' }: { children?: ReactNode }) {
  const own = useStudio((s) => s.doc.instruments)
  return (
    <Menu.Root>
      <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }}>{children}</Button>} />
      <Menu.Popup>
        {soundGroups(own).map(([label, names]) => (
          <Menu.Submenu key={label} label={label}>
            {names.map((n) => (
              <Menu.Item key={n} onClick={() => addChannel({ sample: n })}>
                {soundName(n)}
              </Menu.Item>
            ))}
          </Menu.Submenu>
        ))}
        <Menu.Submenu label="Synths">
          {PATCH_NAMES.map((patch) => (
            <Menu.Item key={patch} onClick={() => addChannel({ patch })}>
              {soundName(patch)}
            </Menu.Item>
          ))}
        </Menu.Submenu>
      </Menu.Popup>
    </Menu.Root>
  )
}
