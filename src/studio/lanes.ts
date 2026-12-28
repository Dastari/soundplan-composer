// Everything in a score that changes over time, as one list of editable lanes.
import type { SongSource } from 'soundplan'
import { create } from 'zustand'
import { curveOf, INSERTS, showParam, valueIn, type InsertParam } from '~/model/inserts'
import { channelLabel, clamp, round, timingOf, type SongDraft } from '~/model/song'
import { showPan, showPercent } from '~/ui/dial'

export type Point = readonly [step: number, value: number, linear?: boolean]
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
  /** hold: the value jumps at each point. choice: each point also says whether it ramps. */
  shape: 'linear' | 'hold' | 'choice'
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
      ...{ show: (v: number) => `${round(v, 1)} BPM`, shape: 'choice' as const, fromStart: true },
      points: (song.tempo ?? []).map(([s, v, c]) => [s, v, c === 'linear'] as const),
      write(draft, points) {
        if (!points.length) return void delete draft.tempo
        draft.tempo = points.map(([s, v, linear]) => (linear && s > 0 ? [s, clamp(v, 20, 400), 'linear'] : [s, clamp(v, 20, 400)]) as [number, number])
        if (draft.tempo[0]![0] !== 0) draft.tempo.unshift([0, draft.bpm])
      },
    },
    {
      ...{ id: 'intensity', label: 'Intensity', group: 'Song', min: 0, max: 3, step: 1, rest: 3, curve: line(-0.3, 3.3) },
      ...{ show: (v: number) => ['Bed', 'Low', 'Medium', 'Full'][Math.round(v)]!, shape: 'hold' as const, onBeat: true },
      choices: [0, 1, 2, 3].map((value) => ({ value, label: ['Bed', 'Low', 'Medium', 'Full'][value]! })),
      points: song.intensity ?? [],
      write(draft, points) {
        if (points.length) draft.intensity = points.map(([s, v]) => [s, Math.round(v)])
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
  ]
}
type Strip = Pick<SongSource['channels'][number], 'inserts' | 'automation'>
function stripLanes(strip: Strip, group: string, base: Lane[], write: (song: SongDraft, key: string, points: Point[]) => void): Lane[] {
  const lanes = [...base]
  strip.inserts?.forEach((insert, i) => {
    const spec = INSERTS[insert.type]
    for (const param of spec.params as InsertParam[]) {
      if (!param.automated) continue
      // An LFO only has a rate to draw once it has a depth, and a compressor only exposes what is set.
      if (insert.type === 'filter' && param.key === 'rate' && !insert.depth) continue
      if (insert.type === 'compressor' && param.optional && (insert as unknown as Record<string, unknown>)[param.key] === undefined) continue
      const id = `${i}.${param.key}`
      lanes.push({
        ...{ id, group, label: `${spec.label}: ${param.label.toLowerCase()}`, min: param.min, max: param.max, step: param.step, rest: valueIn(insert, param) },
        ...{ curve: curveOf(param), show: (v: number) => showParam(v, param.unit), shape: 'linear' as const, points: [] },
        write: () => {},
      })
    }
  })
  return lanes.map((lane) => ({ ...lane, points: strip.automation?.[lane.id] ?? [], write: (song, points) => write(song, lane.id, points) }))
}
const plain = (id: string, label: string, group: string, min: number, max: number, rest: number, show: (v: number) => string): Lane => ({
  ...{ id, label, group, min, max, rest, step: 0.01, curve: line(min, max), show, shape: 'linear', points: [] },
  write: () => {},
})
const writer = (find: (song: SongDraft) => { automation?: Record<string, [number, number][]> } | undefined) => (song: SongDraft, key: string, points: Point[]) => {
  const strip = find(song)
  if (!strip) return
  const next = { ...strip.automation }
  if (points.length) next[key] = points.map(([s, v]) => [s, round(v, 4)])
  else delete next[key]
  if (Object.keys(next).length) strip.automation = next
  else delete strip.automation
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
  const { points } = lane
  const k = points.findLastIndex(([s]) => s <= step)
  if (k < 0) return lane.shape === 'linear' && points[0] ? points[0][1] : lane.rest
  const [a, b] = [points[k]!, points[k + 1]]
  if (!b || lane.shape === 'hold' || (lane.shape === 'choice' && !b[2])) return a[1]
  const timing = timingOf(song)
  // Soundplan ramps parameters in seconds and tempo in steps.
  const at = lane.shape === 'choice' ? (s: number) => s : timing.secondsAt
  return a[1] + ((b[1] - a[1]) * (at(step) - at(a[0]))) / Math.max(1e-9, at(b[0]) - at(a[0]))
}

/** The lane the Automation panel shows. Channel and layer lanes follow the selected part. */
export const useLane = create<{ scope: 'song' | 'part'; id: string }>(() => ({ scope: 'part', id: 'volume' }))
export const openLane = (scope: 'song' | 'part', id: string) => useLane.setState({ scope, id })
