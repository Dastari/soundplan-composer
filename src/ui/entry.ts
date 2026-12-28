// Reading back a value that was typed into a dial, in the words the dial shows it with.

const number = (text: string) => {
  const found = /[-+]?\d*[.,]?\d+/.exec(text.replace(/[−–]/g, '-').replace(/([-+±×x])\s+/g, '$1'))
  return found ? Number(found[0].replace(',', '.')) : undefined
}
/** Units that say the same thing in another size, against the one the value is kept in. */
const SIZES: Record<string, number> = { khz: 1000, k: 1000, hz: 1, ms: 0.001, s: 1, sec: 1 }
const unitOf = (text: string) => /[a-z]+\s*$/i.exec(text)?.[0].trim().toLowerCase() ?? ''
const plain = (text: string) => text.toLowerCase().replace(/[\s−–-]+/g, '')

/** A shown value as one number: pan to the left is negative, and kilohertz and milliseconds are in their base unit. */
function reading(text: string) {
  const n = number(text)
  if (n === undefined) return undefined
  const left = /^\s*l|l(eft)?\s*$/i.test(text)
  return (left ? -Math.abs(n) : n) * (SIZES[unitOf(text)] ?? 1)
}

export interface Entry {
  value: number
  min: number
  max: number
  step: number
  reset?: number | undefined
  format: (value: number) => string
}
/** The value that was meant, or undefined when it cannot be told. */
export function parseEntry(text: string, { value, min, max, step, reset, format }: Entry): number | undefined {
  const typed = plain(text)
  if (!typed) return undefined
  // A word the dial uses itself: Held, C, −∞ dB.
  for (const v of [0, min, max, reset, value]) if (v !== undefined && v >= min && v <= max && number(format(v)) === undefined && [plain(format(v)), plain(format(v)).replace(/[^a-z]/g, '')].includes(typed)) return v
  if (/^(inf|∞|off)/.test(typed.replace(/db$/, '')) && number(format(min)) === undefined) return min
  const n = reading(text)
  if (n === undefined || !Number.isFinite(n)) return undefined
  const fits = (v: number) => v >= min - 1e-9 && v <= max + 1e-9
  const tidy = (v: number) => Math.min(max, Math.max(min, step >= 1 ? Math.round(v / step) * step : Number(v.toFixed(5))))
  // Decibels on a dial that keeps a multiplier.
  if (/db$/i.test(format(max)) && Math.abs((reading(format(max)) ?? max) - 20 * Math.log10(max)) < 0.06 && number(format(min)) === undefined) return tidy(10 ** (n / 20))
  const far = Math.abs(max) >= Math.abs(min) ? max : min
  const scale = (reading(format(far)) ?? far) / far || 1
  const unit = unitOf(text)
  if (unit in SIZES || !(unitOf(format(value)) in SIZES)) return tidy(n / scale)
  // No unit was typed. It is in the one that was shown, or else in the first that makes it fit.
  const shown = SIZES[unitOf(format(value))]!
  const sizes = [shown, ...[...new Set(Object.values(SIZES))].filter((s) => s !== shown && (shown === 1 || s === 1 || s === shown))]
  return tidy((n * (sizes.find((s) => fits((n * s) / scale)) ?? shown)) / scale)
}
