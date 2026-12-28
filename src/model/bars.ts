// Insert and remove whole bars across every part of a score.
import type { SongSource } from 'soundplan'
import { barStart, blockAt, splitBlock, timingOf, type SongDraft } from './song'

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
  for (const part of [...song.channels, ...(song.recording ?? [])])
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
  for (const m of song.meter ?? []) if (m[0] >= at && m[0] > 0) m[0] += count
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
  if (song.meter) {
    const last = song.meter.findLast((m) => m[0] >= from && m[0] <= to)
    song.meter = [
      ...song.meter.filter((m) => m[0] < from),
      ...(last ? [[from, last[1], last[2]] as [number, number, number]] : []),
      ...song.meter.filter((m) => m[0] > to).map((m) => [m[0] - count, m[1], m[2]] as [number, number, number]),
    ]
  }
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
