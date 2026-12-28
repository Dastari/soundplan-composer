// Insert and remove whole bars across every part of a score.
import type { SongSource } from 'soundplan'
import { bend } from './shapes'
import { barStart, blockAt, round, splitBlock, timingOf, type SongDraft } from './song'

type Point = [number, ...unknown[]]

function pointLists(song: SongDraft): { owner: Record<string, unknown>; key: string; list: Point[] }[] {
  const lists: { owner: Record<string, unknown>; key: string; list: Point[] }[] = []
  const take = (owner: object | undefined, key: string) => {
    const list = (owner as Record<string, unknown> | undefined)?.[key] as Point[] | undefined
    if (list) lists.push({ owner: owner as Record<string, unknown>, key, list })
  }
  take(song, 'tempo')
  take(song, 'intensity')
  take(song, 'pedal')
  for (const part of [...song.channels, ...(song.recording ?? []), ...(song.master ? [song.master] : [])])
    for (const name of Object.keys(part.automation ?? {})) take(part.automation, name)
  return lists
}

export function insertBars(song: SongDraft, at: number, count: number) {
  const timing = timingOf(song as SongSource)
  const step = barStart(timing, at)
  const barSteps = barStart(timing, Math.min(at, song.loopBars - 1) + 1) - barStart(timing, Math.min(at, song.loopBars - 1))
  const steps = barSteps * count
  const rest = `rest-${steps}`
  song.channels.forEach((channel, i) => {
    splitBlock(song, i, step)
    const block = blockAt(song as SongSource, i, step)
    if (!block) return
    song.patterns[rest] ??= { steps, notes: [] }
    channel.patterns.splice(block.order, 0, rest)
  })
  // A value set exactly on the line belongs to the music that moves. The first one also covers the new bars.
  for (const { list } of pointLists(song)) for (const p of list) if (p[0] >= step && p[0] > 0) p[0] += steps
  for (const m of [...(song.meter ?? []), ...(song.keys ?? [])]) if (m[0] >= at && m[0] > 0) m[0] += count
  for (const layer of song.recording ?? []) for (const clip of layer.clips) if (clip.step >= step) clip.step += steps
  for (const s of song.sections ?? []) {
    if (s.hold !== undefined && s.hold >= at) s.hold += count
    if (s.entry >= at) s.entry += count
    if (s.exit > at) s.exit += count
  }
  if (song.markers) {
    if (song.markers.entryBar >= at && at > 0) song.markers.entryBar += count
    if (song.markers.closingStep !== undefined && song.markers.closingStep >= step) song.markers.closingStep += steps
  }
  song.loopBars += count
}

/** Remove bars [from, to). At least one bar stays. */
export function deleteBars(song: SongDraft, from: number, to: number) {
  const timing = timingOf(song as SongSource)
  to = Math.min(to, song.loopBars)
  const count = to - from
  if (count < 1 || count >= song.loopBars) return false
  const [a, b] = [barStart(timing, from), barStart(timing, to)]
  const steps = b - a
  song.channels.forEach((channel, i) => {
    splitBlock(song, i, a)
    splitBlock(song, i, b)
    const first = blockAt(song as SongSource, i, a)
    if (!first) return
    const next = blockAt(song as SongSource, i, b)
    channel.patterns.splice(first.order, (next?.order ?? channel.patterns.length) - first.order)
  })
  for (const { owner, key, list } of pointLists(song)) {
    // What applied at the end of the cut still applies after it.
    const last = list.findLast((p) => p[0] >= a && p[0] <= b)
    const next = [
      ...list.filter((p) => p[0] < a),
      ...(last ? [[a, ...last.slice(1)] as Point] : []),
      ...list.filter((p) => p[0] > b).map((p) => [p[0] - steps, ...p.slice(1)] as Point),
    ]
    owner[key] = next
  }
  const shift = <T extends [number, ...unknown[]]>(list: T[]): T[] => {
    const last = list.findLast((m) => m[0] >= from && m[0] <= to)
    return [...list.filter((m) => m[0] < from), ...(last ? [[from, ...last.slice(1)] as T] : []), ...list.filter((m) => m[0] > to).map((m) => [m[0] - count, ...m.slice(1)] as T)]
  }
  if (song.meter) song.meter = shift(song.meter)
  if (song.keys) song.keys = shift(song.keys)
  for (const layer of song.recording ?? [])
    layer.clips = layer.clips.filter((c) => c.step < a || c.step >= b).map((c) => (c.step >= b ? { ...c, step: c.step - steps } : c))
  const bar = (n: number) => (n <= from ? n : n >= to ? n - count : from)
  if (song.sections)
    song.sections = song.sections
      .map((s) => ({ ...s, entry: bar(s.entry), exit: bar(s.exit), ...(s.hold === undefined ? {} : { hold: bar(s.hold) }) }))
      .filter((s) => s.exit > s.entry)
      .map((s) => (s.hold !== undefined && s.hold >= s.exit ? { ...s, hold: s.exit - 1 } : s))
  if (song.markers) {
    song.markers.entryBar = Math.min(bar(song.markers.entryBar), song.loopBars - count - 1)
    const { closingStep } = song.markers
    if (closingStep !== undefined) song.markers.closingStep = closingStep <= a ? closingStep : Math.max(a, closingStep - steps)
  }
  song.loopBars -= count
  return true
}

/** Give the song a new length. Notes past the end stay for later. Everything Soundplan refuses there goes, and a ramp that is cut ends at the value it had reached. */
export function resizeSong(song: SongDraft, bars: number) {
  if (bars < song.loopBars) {
    const { barSteps, secondsAt } = timingOf(song as SongSource)
    const end = barSteps[bars]!
    if (song.tempo) {
      const next = song.tempo.find((p) => p[0] >= end)
      song.tempo = song.tempo.filter((p) => p[0] < end)
      const [step, bpm] = song.tempo.at(-1) ?? [0, song.bpm]
      if (next?.[2] && step < end - 1) song.tempo.push([end - 1, round(bpm + ((next[1] - bpm) * (end - 1 - step)) / (next[0] - step)), 'linear'])
    }
    if (song.intensity) song.intensity = song.intensity.filter((p) => p[0] < end)
    if (song.pedal) song.pedal = song.pedal.filter((p) => p[0] <= end)
    for (const { automation } of [...song.channels, ...(song.recording ?? []), ...(song.master ? [song.master] : [])])
      for (const [name, list] of Object.entries(automation ?? {})) {
        const next = list.find((p) => p[0] > end)
        const kept = list.filter((p) => p[0] <= end)
        const last = kept.at(-1)
        if (next && (!last || last[0] < end)) {
          const [from, value, way] = last ?? next
          const steps = (end - from) / (next[0] - from)
          const part = !last || way === 'hold' ? 0 : way ? bend(way, steps) : (secondsAt(end) - secondsAt(from)) / (secondsAt(next[0]) - secondsAt(from))
          // The first stretch of a bent line is a line that is bent less.
          if (last && typeof way === 'number' && way) last[2] = round(way * steps, 3)
          kept.push([end, round(value + (next[1] - value) * part, 4)])
        }
        automation![name] = kept
      }
    if (song.meter) song.meter = song.meter.filter((m) => m[0] < bars)
    if (song.keys) song.keys = song.keys.filter((k) => k[0] < bars)
    for (const layer of song.recording ?? []) layer.clips = layer.clips.filter((c) => c.step < end)
    if (song.sections)
      song.sections = song.sections
        .filter((s) => s.entry < bars)
        .map((s) => ({ ...s, exit: Math.min(s.exit, bars), ...(s.hold === undefined ? {} : { hold: Math.min(s.hold, Math.min(s.exit, bars) - 1) }) }))
    if (song.markers) {
      song.markers.entryBar = Math.min(song.markers.entryBar, bars - 1)
      if (song.markers.closingStep !== undefined) song.markers.closingStep = Math.min(song.markers.closingStep, end)
    }
  }
  song.loopBars = bars
}
