// What a recording is: its pitch, and where it can loop without a click.

const mono = (buffer: Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData' | 'length'>, from: number, count: number) => {
  const out = new Float32Array(count)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < count; i++) out[i]! += (data[from + i] ?? 0) / buffer.numberOfChannels
  }
  return out
}
type Clip = Pick<AudioBuffer, 'numberOfChannels' | 'getChannelData' | 'length' | 'sampleRate'>

/** Fundamental of the loudest steady stretch, by YIN. Null for a sound without a clear pitch. */
export function detectPitch(buffer: Clip): { midi: number; cents: number } | null {
  const rate = buffer.sampleRate
  const size = Math.min(4096, buffer.length >> 1)
  if (size < 512) return null
  const votes: number[] = []
  // Skip the attack, where a pitch has not settled.
  const first = Math.min(Math.round(rate * 0.08), buffer.length - size * 2)
  for (let n = 0; n < 7; n++) {
    const from = Math.max(0, first) + n * Math.round(rate * 0.06)
    if (from + size * 2 > buffer.length) break
    const x = mono(buffer, from, size * 2)
    let power = 0
    for (let i = 0; i < size; i++) power += x[i]! ** 2
    if (power / size < 1e-6) continue
    const top = Math.min(size - 1, Math.floor(rate / 27))
    const difference = new Float32Array(top + 1)
    let sum = 0
    let lag = 0
    difference[0] = 1
    for (let tau = 1; tau <= top; tau++) {
      let d = 0
      for (let i = 0; i < size; i++) d += (x[i]! - x[i + tau]!) ** 2
      sum += d
      difference[tau] = (d * tau) / (sum || 1)
    }
    for (let tau = Math.floor(rate / 4500); tau < top; tau++)
      if (difference[tau]! < 0.12) {
        while (tau + 1 < top && difference[tau + 1]! < difference[tau]!) tau++
        lag = tau
        break
      }
    if (!lag) continue
    const [a, b, c] = [difference[lag - 1]!, difference[lag]!, difference[lag + 1]!]
    const refined = lag + (a - c) / (2 * (a - 2 * b + c) || 1)
    votes.push(69 + 12 * Math.log2(rate / refined / 440))
  }
  if (!votes.length) return null
  votes.sort((a, b) => a - b)
  const middle = votes[votes.length >> 1]!
  if (votes.filter((v) => Math.abs(v - middle) < 0.5).length < votes.length / 2) return null
  const midi = Math.round(middle)
  // A flat sample needs a positive correction.
  return midi < 0 || midi > 127 ? null : { midi, cents: Math.round((midi - middle) * 100) }
}

/** Move a loop's end, within 25 ms, to where the wave best continues into its start. */
export function smoothLoop(buffer: Clip, [start, end]: readonly [number, number]): [number, number] {
  const rate = buffer.sampleRate
  const window = Math.round(rate * 0.012)
  const reach = Math.round(rate * 0.025)
  const a = Math.round(start * rate)
  const b = Math.round(end * rate)
  const from = Math.max(a + window * 2, b - reach)
  const to = Math.min(buffer.length - window, b + reach)
  if (a < window || to <= from) return [start, end]
  const head = mono(buffer, a - window, window * 2)
  const tail = mono(buffer, from - window, to - from + window * 2)
  let best = Infinity
  let found = b
  for (let k = 0; k < to - from; k++) {
    let error = 0
    for (let i = 0; i < window * 2; i += 2) error += (head[i]! - tail[k + i]!) ** 2
    if (error < best) {
      best = error
      found = from + k
    }
  }
  return [Number((a / rate).toFixed(5)), Number((found / rate).toFixed(5))]
}

/** A pitch in a file name: "cello-C#3", "piano_60" or "Bb2 soft". */
export function pitchInName(name: string): number | null {
  const stem = name.replace(/\.[^.]+$/, '')
  const letter = /(?:^|[^a-z])([a-g])(#|s|b)?(-?\d)(?![0-9a-z])/i.exec(stem)
  if (letter) {
    const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[letter[1]!.toLowerCase()]!
    const midi = base + (letter[2] ? (letter[2] === 'b' ? -1 : 1) : 0) + (Number(letter[3]) + 1) * 12
    if (midi >= 0 && midi <= 127) return midi
  }
  const number = /(?:^|[^0-9.])(\d{2,3})(?![0-9])/.exec(stem)
  const midi = number ? Number(number[1]) : NaN
  return midi >= 21 && midi <= 108 ? midi : null
}
