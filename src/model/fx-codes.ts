// The tracker's effect column: short codes for a note's Soundplan effects.
import type { RowEffects } from 'soundplan'

export interface FxCode {
  letter: string
  key: keyof RowEffects
  label: string
  min: number
  max: number
  step: number
  unit: string
  whole?: boolean
  /** Only recorded instruments can play it. */
  sampled?: boolean
  show: (value: number) => string
  read: (text: number) => number
}
const plain = (value: number) => String(Number(value.toFixed(3)))
const hundredths = (value: number) => String(Math.round(value * 100))
export const FX_CODES: readonly FxCode[] = [
  { letter: 'D', key: 'delay', label: 'Delay', min: 0, max: 0.99, step: 0.01, unit: 'step', show: hundredths, read: (v) => v / 100 },
  { letter: 'R', key: 'retrigger', label: 'Retrigger', min: 1, max: 8, step: 1, unit: 'hits', whole: true, show: plain, read: (v) => v },
  { letter: 'T', key: 'take', label: 'Take', min: 1, max: 65535, step: 1, unit: '', whole: true, sampled: true, show: plain, read: (v) => v },
  { letter: 'B', key: 'bendCents', label: 'Bend in', min: -1200, max: 1200, step: 10, unit: 'cents', show: plain, read: (v) => v },
  { letter: 'S', key: 'slideCents', label: 'Slide out', min: -1200, max: 1200, step: 10, unit: 'cents', show: plain, read: (v) => v },
  { letter: 'V', key: 'vibratoCents', label: 'Vibrato', min: 0, max: 100, step: 1, unit: 'cents', sampled: true, show: plain, read: (v) => v },
  { letter: 'W', key: 'vibratoDelay', label: 'Vibrato wait', min: 0, max: 4, step: 0.05, unit: 's', sampled: true, show: hundredths, read: (v) => v / 100 },
  { letter: 'L', key: 'legatoMs', label: 'Legato', min: 0, max: 200, step: 5, unit: 'ms', sampled: true, show: plain, read: (v) => v },
  { letter: 'P', key: 'pan', label: 'Pan', min: -1, max: 1, step: 0.05, unit: '', show: hundredths, read: (v) => v / 100 },
  { letter: 'M', key: 'damping', label: 'Mute', min: 0, max: 1, step: 0.05, unit: '', sampled: true, show: hundredths, read: (v) => v / 100 },
  { letter: 'F', key: 'releaseMs', label: 'Release', min: 5, max: 10000, step: 10, unit: 'ms', sampled: true, show: plain, read: (v) => v },
  { letter: 'E', key: 'endVolume', label: 'End level', min: 0, max: 2, step: 0.05, unit: '×', show: hundredths, read: (v) => v / 100 },
]

export function showFx(fx: RowEffects | undefined): string {
  if (!fx) return ''
  const parts = FX_CODES.flatMap((code) => {
    const value = fx[code.key]
    return typeof value === 'number' ? [code.letter + code.show(value)] : []
  })
  if (fx.grace) parts.push('G')
  if (fx.pitchCurve) parts.push('P~')
  if (fx.gainCurve) parts.push('A~')
  if (fx.sample) parts.push('@' + fx.sample)
  return parts.join(' ')
}

/** Read codes such as "D25 R3 B-200 @fingerNylon". Curves cannot be typed, so "P~" and "A~" keep the old ones. */
export function readFx(text: string, previous?: RowEffects): RowEffects | undefined {
  const fx: Record<string, unknown> = {}
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (word.startsWith('@')) {
      if (word.length < 2) throw Error('Name an instrument after @')
      fx.sample = word.slice(1)
      continue
    }
    const letter = word[0]!.toUpperCase()
    if (letter === 'G' && word.length === 1) {
      fx.grace = 1
      continue
    }
    if (word.slice(1) === '~' && (letter === 'P' || letter === 'A')) {
      const key = letter === 'P' ? 'pitchCurve' : 'gainCurve'
      if (previous?.[key]) fx[key] = previous[key]
      continue
    }
    const code = FX_CODES.find((c) => c.letter === letter)
    const number = Number(word.slice(1))
    if (!code || word.length < 2 || !Number.isFinite(number)) throw Error(`Unknown effect ${word}`)
    const value = code.read(number)
    if (value < code.min || value > code.max || (code.whole && !Number.isInteger(value)))
      throw Error(`${code.label} takes ${code.show(code.min)} to ${code.show(code.max)}`)
    fx[code.key] = value
  }
  return Object.keys(fx).length ? (fx as RowEffects) : undefined
}
