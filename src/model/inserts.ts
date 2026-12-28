// Every insert Soundplan has, with the ranges the studio offers.
import type { Insert } from 'soundplan'

export interface InsertParam {
  key: string
  label: string
  min: number
  max: number
  step: number
  /** Value on a fresh insert, and the one an optional setting falls back to. */
  value: number
  unit?: 'Hz' | 'dB' | 'ms' | '%' | 'cents' | 'ratio' | 's' | 'beats'
  log?: boolean
  /** Can be drawn over time. */
  automated?: boolean
  /** Sent only once somebody sets it. */
  optional?: boolean
}
/** A setting with names instead of numbers. The first option is the one a score leaves out. */
export interface InsertChoice {
  key: string
  label: string
  options: readonly { value: string; label: string; short: string }[]
}
export interface InsertSpec {
  label: string
  detail: string
  params: InsertParam[]
  choice?: InsertChoice
}
const hz = (key: string, label: string, min: number, max: number, value: number, more: Partial<InsertParam> = {}): InsertParam => ({
  ...{ key, label, min, max, value, step: 1, unit: 'Hz', log: true, automated: true },
  ...more,
})
export const INSERTS: Record<Insert['type'], InsertSpec> = {
  eq: {
    ...{ label: 'EQ band', detail: 'Lift or cut one frequency, or a whole end' },
    choice: {
      ...{ key: 'shape', label: 'Shape' },
      options: [
        { value: 'peak', label: 'EQ band', short: 'Band' },
        { value: 'lowShelf', label: 'Low shelf', short: 'Low shelf' },
        { value: 'highShelf', label: 'High shelf', short: 'High shelf' },
      ],
    },
    params: [
      hz('hz', 'Frequency', 20, 20000, 1000),
      { key: 'db', label: 'Gain', min: -18, max: 18, step: 0.1, value: 3, unit: 'dB', automated: true },
      { key: 'q', label: 'Width', min: 0.1, max: 12, step: 0.01, value: 0.7, log: true, automated: true, optional: true },
    ],
  },
  filter: {
    ...{ label: 'Filter', detail: 'Low-pass, high-pass or band-pass, with an LFO' },
    choice: {
      ...{ key: 'mode', label: 'Mode' },
      options: [
        { value: 'lowpass', label: 'Low-pass', short: 'Low-pass' },
        { value: 'highpass', label: 'High-pass', short: 'High-pass' },
        { value: 'bandpass', label: 'Band-pass', short: 'Band-pass' },
      ],
    },
    params: [
      hz('hz', 'Cutoff', 30, 20000, 4000),
      { key: 'q', label: 'Resonance', min: -3, max: 24, step: 0.1, value: 0.7, unit: 'dB', automated: true, optional: true },
      { key: 'depth', label: 'Sweep', min: 0, max: 4800, step: 10, value: 0, unit: 'cents', optional: true },
      { key: 'rate', label: 'Sweep rate', min: 0.01, max: 12, step: 0.01, value: 0.2, unit: 'Hz', log: true, automated: true, optional: true },
    ],
  },
  compressor: {
    ...{ label: 'Compressor', detail: 'Even out loud and quiet' },
    params: [
      { key: 'threshold', label: 'Threshold', min: -60, max: 0, step: 0.5, value: -20, unit: 'dB', automated: true },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.1, value: 3, unit: 'ratio', log: true, automated: true },
      { key: 'attack', label: 'Attack', min: 0, max: 0.3, step: 0.001, value: 0.003, unit: 'ms', automated: true, optional: true },
      { key: 'release', label: 'Release', min: 0, max: 1, step: 0.005, value: 0.25, unit: 'ms', automated: true, optional: true },
      { key: 'knee', label: 'Knee', min: 0, max: 40, step: 0.5, value: 30, unit: 'dB', automated: true, optional: true },
    ],
  },
  saturation: {
    ...{ label: 'Saturation', detail: 'Warmth and soft clipping' },
    params: [
      { key: 'drive', label: 'Drive', min: 0.1, max: 12, step: 0.05, value: 1.6, log: true, automated: true },
      hz('tone', 'Tone', 500, 20000, 11000, { optional: true }),
    ],
  },
  amp: {
    ...{ label: 'Guitar amp', detail: 'Driven preamp and tone' },
    params: [
      { key: 'drive', label: 'Drive', min: 0.5, max: 30, step: 0.1, value: 6, log: true, automated: true },
      hz('tone', 'Tone', 500, 12000, 4600, { optional: true }),
    ],
  },
  highGain: {
    ...{ label: 'High-gain amp', detail: 'Two stages of drive for a clean guitar' },
    params: [
      { key: 'drive', label: 'Drive', min: 0, max: 60, step: 0.5, value: 24, unit: 'dB', automated: true },
      { key: 'input', label: 'Input', min: -36, max: 36, step: 0.5, value: 0, unit: 'dB', automated: true, optional: true },
      hz('bassCut', 'Bass cut', 20, 1000, 140, { optional: true }),
      hz('tone', 'Tone', 1000, 16000, 6000, { optional: true }),
      { key: 'output', label: 'Output', min: -48, max: 24, step: 0.5, value: 0, unit: 'dB', automated: true, optional: true },
    ],
  },
  cabinet: {
    ...{ label: 'Cabinet', detail: 'Closed speaker after an amp' },
    params: [
      hz('resonance', 'Resonance', 60, 200, 110, { optional: true }),
      { key: 'presence', label: 'Presence', min: -12, max: 12, step: 0.1, value: 1, unit: 'dB', automated: true, optional: true },
      hz('cutoff', 'Cutoff', 1800, 10000, 4900, { optional: true }),
    ],
  },
  delay: {
    ...{ label: 'Echo', detail: 'Repeats in time with the song' },
    params: [
      { key: 'beats', label: 'Time', min: 0.0625, max: 8, step: 0.0625, value: 0.75, unit: 'beats', log: true, automated: true },
      { key: 'feedback', label: 'Feedback', min: 0, max: 0.95, step: 0.01, value: 0.35, unit: '%', automated: true },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, value: 0.3, unit: '%', automated: true },
      hz('tone', 'Tone', 200, 20000, 6000, { optional: true }),
    ],
  },
  room: {
    ...{ label: 'Room', detail: 'Short early reflections' },
    params: [
      { key: 'size', label: 'Size', min: 0.25, max: 3, step: 0.01, value: 1 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, value: 0.25, unit: '%', automated: true },
    ],
  },
  tremolo: {
    ...{ label: 'Tremolo', detail: 'Level moved by an LFO' },
    params: [
      { key: 'rate', label: 'Rate', min: 0.1, max: 20, step: 0.05, value: 4.5, unit: 'Hz', log: true, automated: true },
      { key: 'depth', label: 'Depth', min: 0, max: 1, step: 0.01, value: 0.35, unit: '%' },
    ],
  },
  width: {
    ...{ label: 'Stereo width', detail: 'Narrow or widen the image' },
    params: [{ key: 'width', label: 'Width', min: 0, max: 4, step: 0.01, value: 1.3, unit: '%', automated: true }],
  },
}
export const INSERT_TYPES = Object.keys(INSERTS) as Insert['type'][]
export function freshInsert(type: Insert['type']): Insert {
  const values = INSERTS[type].params.filter((p) => !p.optional).map((p) => [p.key, p.value])
  return { type, ...Object.fromEntries(values) } as Insert
}
/** The option an insert has chosen. */
export function chosenIn(insert: Insert) {
  const { choice } = INSERTS[insert.type]
  const value = choice && (insert as unknown as Record<string, string | undefined>)[choice.key]
  return choice && (choice.options.find((o) => o.value === value) ?? choice.options[0]!)
}
/** What to call it: "High shelf" says more than "EQ band". */
export const nameOf = (insert: Insert) => chosenIn(insert)?.label ?? INSERTS[insert.type].label
/** The settings that do something as the insert stands. A shelf has no width, and a filter that does not sweep no rate. */
export const paramsOf = (insert: Insert): InsertParam[] =>
  INSERTS[insert.type].params.flatMap((p) => {
    if (insert.type === 'filter' && p.key === 'rate' && !insert.depth) return []
    if (insert.type === 'eq' && p.key === 'q' && (insert.shape ?? 'peak') !== 'peak') return []
    // The Q of a band-pass is its width. The other two take a resonance in decibels.
    if (insert.type === 'filter' && p.key === 'q' && insert.mode === 'bandpass')
      return [{ key: 'q', label: 'Width', min: 0.1, max: 24, step: 0.01, value: 0.7, log: true, automated: true, optional: true }]
    return [p]
  })
export const valueIn = (insert: Insert, param: InsertParam) => (insert as unknown as Record<string, number | undefined>)[param.key] ?? param.value
export const curveOf = ({ min, max, log }: Pick<InsertParam, 'min' | 'max' | 'log'>) =>
  log && min > 0
    ? { to: (v: number) => Math.log(Math.max(min, v) / min) / Math.log(max / min), from: (p: number) => min * (max / min) ** p }
    : { to: (v: number) => (v - min) / (max - min), from: (p: number) => min + p * (max - min) }

const minus = (text: string) => text.replace('-', '−')
export function showParam(value: number, unit: InsertParam['unit']): string {
  if (unit === 'Hz') return value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)} kHz` : `${value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)} Hz`
  if (unit === 'dB') return `${minus(value.toFixed(1))} dB`
  if (unit === 'ms') return `${(value * 1000).toFixed(0)} ms`
  if (unit === 's') return `${value.toFixed(2)} s`
  if (unit === 'beats') return `${Number(value.toFixed(3))} ${value === 1 ? 'beat' : 'beats'}`
  if (unit === '%') return `${Math.round(value * 100)} %`
  if (unit === 'cents') return `${minus(value.toFixed(0))} ct`
  if (unit === 'ratio') return `${value.toFixed(1)}:1`
  return value.toFixed(2)
}
/** A few words for a slot: "Low-pass 850 Hz". */
export function describeInsert(insert: Insert) {
  const first = INSERTS[insert.type].params.find((p) => p.automated)!
  return { label: nameOf(insert), value: showParam(valueIn(insert, first), first.unit) }
}

/** Add a Web Audio filter's magnitude in decibels to a curve. */
export function addResponse(db: Float32Array, frequencies: Float32Array, type: BiquadFilterType, hz: number, q: number, gain = 0, rate = 48000) {
  const w0 = (2 * Math.PI * Math.min(hz, rate * 0.49)) / rate
  const cos = Math.cos(w0)
  // Web Audio reads the Q of a low-pass and a high-pass in decibels.
  const alpha = Math.sin(w0) / (2 * (type === 'lowpass' || type === 'highpass' ? 10 ** (q / 20) : q))
  let [b0, b1, b2, a0, a1, a2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
  if (type === 'highpass') [b0, b1, b2] = [(1 + cos) / 2, -1 - cos, (1 + cos) / 2]
  if (type === 'bandpass') [b0, b1, b2] = [alpha, 0, -alpha]
  if (type === 'peaking') {
    const A = 10 ** (gain / 40)
    ;[b0, b1, b2, a0, a1, a2] = [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A]
  }
  if (type === 'lowshelf' || type === 'highshelf') {
    // Web Audio gives shelves a slope of 1. A high shelf is a low one with the frequencies turned round.
    const A = 10 ** (gain / 40)
    const [c, r] = [type === 'lowshelf' ? cos : -cos, 2 * Math.sqrt(A) * (Math.sin(w0) / Math.SQRT2)]
    const turn = type === 'lowshelf' ? 1 : -1
    b0 = A * (A + 1 - (A - 1) * c + r)
    b1 = turn * 2 * A * (A - 1 - (A + 1) * c)
    b2 = A * (A + 1 - (A - 1) * c - r)
    a0 = A + 1 + (A - 1) * c + r
    a1 = turn * -2 * (A - 1 + (A + 1) * c)
    a2 = A + 1 + (A - 1) * c - r
  }
  frequencies.forEach((f, i) => {
    const w = (2 * Math.PI * f) / rate
    const [c1, c2, s1, s2] = [Math.cos(w), Math.cos(2 * w), Math.sin(w), Math.sin(2 * w)]
    const top = (b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2
    const low = (a0 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2
    db[i]! += 10 * Math.log10(Math.max(1e-9, top / low))
  })
  return db
}
/** Magnitude of the filters in an insert chain, for the drawing over their settings. */
export function responseOf(chain: readonly Insert[], frequencies: Float32Array): Float32Array {
  const db = new Float32Array(frequencies.length)
  const add = (type: BiquadFilterType, hz: number, q: number, gain = 0) => addResponse(db, frequencies, type, hz, q, gain)
  for (const x of chain) {
    if (x.type === 'eq') add(({ peak: 'peaking', lowShelf: 'lowshelf', highShelf: 'highshelf' } as const)[x.shape ?? 'peak'], x.hz, x.q ?? 0.7, x.db)
    else if (x.type === 'filter') add(x.mode ?? 'lowpass', x.hz, x.q ?? 0.7)
    else if (x.type === 'cabinet') {
      const cutoff = x.cutoff ?? 4900
      add('peaking', x.resonance ?? 110, 1.2, 2.4)
      add('peaking', 370, 0.8, -1.8)
      add('peaking', 2200, 0.9, x.presence ?? 1)
      add('peaking', 3900, 1.8, -2.5)
      add('lowpass', cutoff, -3)
      add('lowpass', Math.min(12000, cutoff * 1.25), -3)
    }
  }
  return db
}
