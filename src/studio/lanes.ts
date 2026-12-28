// Everything in a score that changes over time, as one list of editable lanes.
import type { Shape, SongSource } from 'soundplan'
import { create } from 'zustand'
import { curveOf, nameOf, paramsOf, showParam, valueIn } from '~/model/inserts'
import { bend } from '~/model/shapes'
import { channelLabel, clamp, round, timingOf, type SongDraft } from '~/model/song'
import type { PointDraft, StripDraft } from '~/model/strip'
import { showPan, showPercent } from '~/ui/dial'

/** The third value says how the line goes on after the point, or for the tempo whether it ramps to the point. */
export type Point = readonly [step: number, value: number, way?: Shape | true]
export interface Lane {
  id: string
  label: string
  group: string
  min: number
  max: number
  step: number
  /** The value while nothing is drawn. */
  rest: number
  curve: { to: (v: number) => number; from: (p: number) => number }
  show: (value: number) => string
  /** bent: each point says how the line goes on. steps: values jump, or pass the ones between. ramp: each point says whether it is ramped to. */
  shape: 'bent' | 'hold' | 'steps' | 'ramp'
  /** Only these values. */
  choices?: readonly { value: number; label: string }[]
  /** Points sit on beats. */
  onBeat?: boolean
  /** The first point stays at the start of the song. */
  fromStart?: boolean
  points: readonly Point[]
  write: (song: SongDraft, points: Point[]) => void
}
const PEDAL = ['up', 'half', 'down'] as const
const line = (min: number, max: number) => curveOf({ min, max })

export function songLanes(song: SongSource): Lane[] {
  return [
    {
      ...{ id: 'tempo', label: 'Tempo', group: 'Song', min: 20, max: 240, step: 0.1, rest: song.bpm, curve: line(20, 240) },
      ...{ show: (v: number) => `${round(v, 1)} BPM`, shape: 'ramp' as const, fromStart: true },
      points: (song.tempo ?? []).map(([s, v, c]) => (c === 'linear' ? ([s, v, true] as const) : ([s, v] as const))),
      write(draft, points) {
        if (!points.length) return void delete draft.tempo
        draft.tempo = points.map(([s, v, linear]) => (linear && s > 0 ? [s, clamp(v, 20, 400), 'linear'] : [s, clamp(v, 20, 400)]) as [number, number])
        if (draft.tempo[0]![0] !== 0) draft.tempo.unshift([0, draft.bpm])
      },
    },
    {
      ...{ id: 'intensity', label: 'Intensity', group: 'Song', min: 0, max: 3, step: 1, rest: 3, curve: line(-0.3, 3.3) },
      ...{ show: (v: number) => ['Bed', 'Low', 'Medium', 'Full'][Math.round(v)]!, shape: 'steps' as const, onBeat: true },
      choices: [0, 1, 2, 3].map((value) => ({ value, label: ['Bed', 'Low', 'Medium', 'Full'][value]! })),
      points: song.intensity ?? [],
      write(draft, points) {
        if (points.length) draft.intensity = points.map(([s, v, way]) => (typeof way === 'number' ? [s, Math.round(v), way] : [s, Math.round(v)]))
        else delete draft.intensity
      },
    },
    {
      ...{ id: 'pedal', label: 'Piano pedal', group: 'Song', min: 0, max: 2, step: 1, rest: 0, curve: line(-0.3, 2.3) },
      ...{ show: (v: number) => ['Up', 'Half', 'Down'][Math.round(v)]!, shape: 'hold' as const },
      choices: [0, 1, 2].map((value) => ({ value, label: ['Up', 'Half', 'Down'][value]! })),
      points: (song.pedal ?? []).map(([s, d]) => [s, PEDAL.indexOf(d)] as const),
      write(draft, points) {
        if (points.length) draft.pedal = points.map(([s, v]) => [Math.round(s), PEDAL[clamp(Math.round(v), 0, 2)]!])
        else delete draft.pedal
      },
    },
    ...stripLanes(
      song.master ?? {},
      'Master',
      [plain('volume', 'Volume', 'Master', 0, 2, 1, showPercent)],
      writer((s) => (s.master ??= {}), (s) => s.master && !s.master.inserts && !s.master.automation && delete s.master),
      'master.',
    ),
  ]
}
type Strip = Pick<SongSource['channels'][number], 'inserts' | 'automation'>
function stripLanes(strip: Strip, group: string, base: Lane[], write: (song: SongDraft, key: string, points: Point[]) => void, prefix = ''): Lane[] {
  const lanes = [...base]
  strip.inserts?.forEach((insert, i) => {
    for (const param of paramsOf(insert)) {
      if (!param.automated) continue
      // A compressor only exposes what is set.
      if (insert.type === 'compressor' && param.optional && (insert as unknown as Record<string, unknown>)[param.key] === undefined) continue
      const id = `${i}.${param.key}`
      lanes.push({
        ...{ id, group, label: `${nameOf(insert)}: ${param.label.toLowerCase()}`, min: param.min, max: param.max, step: param.step, rest: valueIn(insert, param) },
        ...{ curve: curveOf(param), show: (v: number) => showParam(v, param.unit), shape: 'bent' as const, points: [] },
        write: () => {},
      })
    }
  })
  return lanes.map((lane) => ({ ...lane, id: prefix + lane.id, points: strip.automation?.[lane.id] ?? [], write: (song, points) => write(song, lane.id, points) }))
}
const plain = (id: string, label: string, group: string, min: number, max: number, rest: number, show: (v: number) => string): Lane => ({
  ...{ id, label, group, min, max, rest, step: 0.01, curve: line(min, max), show, shape: 'bent', points: [] },
  write: () => {},
})
const writer = (find: (song: SongDraft) => StripDraft | undefined, tidy?: (song: SongDraft) => void) => (song: SongDraft, key: string, points: Point[]) => {
  const strip = find(song)
  if (!strip) return
  const next = { ...strip.automation }
  if (points.length) next[key] = points.map(([s, v, way]): PointDraft => (way && way !== true ? [s, round(v, 4), way] : [s, round(v, 4)]))
  else delete next[key]
  if (Object.keys(next).length) strip.automation = next
  else delete strip.automation
  tidy?.(song)
}
export function channelLanes(song: SongSource, index: number): Lane[] {
  const channel = song.channels[index]
  if (!channel) return []
  const group = channelLabel(channel, index)
  const { reverb = 0, chorus = 0, delay = 0 } = channel.sends ?? {}
  return stripLanes(
    channel,
    group,
    [
      plain('volume', 'Volume', group, 0, 2, 1, showPercent),
      plain('pan', 'Pan', group, -1, 1, channel.pan ?? 0, showPan),
      plain('reverb', 'Reverb send', group, 0, 1, reverb, showPercent),
      plain('chorus', 'Chorus send', group, 0, 1, chorus, showPercent),
      plain('delay', 'Delay send', group, 0, 1, delay, showPercent),
    ],
    writer((s) => s.channels[index] as never),
  )
}
export function layerLanes(song: SongSource, index: number): Lane[] {
  const layer = song.recording?.[index]
  if (!layer) return []
  return stripLanes(
    layer,
    layer.name,
    [
      plain('gain', 'Volume', layer.name, 0, 2, layer.gain ?? 1, showPercent),
      plain('pan', 'Pan', layer.name, -1, 1, layer.pan ?? 0, showPan),
      ...(layer.cutoff === undefined
        ? []
        : [{ ...plain('cutoff', 'Cutoff', layer.name, 40, 20000, layer.cutoff, (v) => showParam(v, 'Hz')), step: 1, curve: curveOf({ min: 40, max: 20000, log: true }) }]),
    ],
    writer((s) => s.recording?.[index] as never),
  )
}
/** Value on the way from one point to the next. */
export function valueAt(lane: Lane, song: SongSource, step: number): number {
  const { points, shape } = lane
  const k = points.findLastIndex(([s]) => s <= step)
  const [a, b] = [points[k], points[k + 1]]
  // Soundplan ramps parameters in seconds, and tempo and bent lines in steps.
  const between = (from: Point, to: Point, at: (s: number) => number) => (at(step) - at(from[0])) / Math.max(1e-9, at(to[0]) - at(from[0]))
  const inSeconds = (from: Point, to: Point) => between(from, to, timingOf(song).secondsAt)
  const inSteps = (from: Point, to: Point) => between(from, to, (s) => s)
  // The line sets out from the strip's own value to the first point.
  if (!a) return shape === 'bent' && b ? lane.rest + (b[1] - lane.rest) * inSeconds([0, lane.rest], b) : lane.rest
  if (!b || shape === 'hold') return a[1]
  if (shape === 'ramp') return b[2] ? a[1] + (b[1] - a[1]) * inSteps(a, b) : a[1]
  const [, , way] = a
  if (way === 'hold' || (shape === 'steps' && typeof way !== 'number')) return a[1]
  if (typeof way === 'number' && way) return a[1] + (b[1] - a[1]) * bend(way, inSteps(a, b))
  return a[1] + (b[1] - a[1]) * inSeconds(a, b)
}

/** The lane the Automation panel shows. Channel and layer lanes follow the selected part. */
export const useLane = create<{ scope: 'song' | 'part'; id: string }>(() => ({ scope: 'part', id: 'volume' }))
export const openLane = (scope: 'song' | 'part', id: string) => useLane.setState({ scope, id })
