// Fretted instruments: how their strings are tuned, and where a hand would play a part.
import { midiName, type Placed } from './song'

export interface Tuning {
  id: string
  label: string
  group: 'Guitar' | 'Bass' | 'Other'
  /** Open strings, from the highest line of the tab down. */
  strings: readonly number[]
  frets: number
}
/** Where a note is stopped. Strings count from one at the top line. Frets count from the capo. */
export interface Fret {
  string: number
  fret: number
}

const E = [64, 59, 55, 50, 45, 40]
const guitar = (id: string, label: string, strings: readonly number[]): Tuning => ({ id, label, group: 'Guitar', strings, frets: 24 })
const down = (by: number) => E.map((m) => m - by)
export const TUNINGS: readonly Tuning[] = [
  guitar('standard', 'Standard', E),
  guitar('dropD', 'Drop D', [64, 59, 55, 50, 45, 38]),
  guitar('eFlat', 'E♭ standard', down(1)),
  guitar('dStandard', 'D standard', down(2)),
  guitar('dropC', 'Drop C', [62, 57, 53, 48, 43, 36]),
  guitar('dropB', 'Drop B', [61, 56, 52, 47, 42, 35]),
  guitar('dadgad', 'DADGAD', [62, 57, 55, 50, 45, 38]),
  guitar('openG', 'Open G', [62, 59, 55, 50, 43, 38]),
  guitar('openD', 'Open D', [62, 57, 54, 50, 45, 38]),
  guitar('openE', 'Open E', [64, 59, 56, 52, 47, 40]),
  guitar('seven', '7 strings', [...E, 35]),
  guitar('eight', '8 strings', [...E, 35, 30]),
  { id: 'bass4', label: 'Bass', group: 'Bass', strings: [43, 38, 33, 28], frets: 24 },
  { id: 'bassDropD', label: 'Bass, drop D', group: 'Bass', strings: [43, 38, 33, 26], frets: 24 },
  { id: 'bass5', label: 'Bass, 5 strings', group: 'Bass', strings: [43, 38, 33, 28, 23], frets: 24 },
  { id: 'ukulele', label: 'Ukulele', group: 'Other', strings: [69, 64, 60, 67], frets: 18 },
  { id: 'mandolin', label: 'Mandolin', group: 'Other', strings: [76, 69, 62, 55], frets: 20 },
  { id: 'banjo', label: 'Banjo, open G', group: 'Other', strings: [62, 59, 55, 50, 67], frets: 22 },
]
export const tuningOf = (id: string): Tuning => TUNINGS.find((t) => t.id === id) ?? TUNINGS[0]!
export const openNames = (tuning: Tuning) => tuning.strings.map((m) => midiName(m).replace(/-?\d+$/, ''))

interface Shape {
  places: (Fret | null)[]
  /** Lowest stopped fret, or null when every string is open. */
  hand: number | null
  cost: number
}
/** Ways to hold a chord, easiest first: one string to a note, within the reach of a hand. */
function shapesFor(midis: readonly number[], { strings, frets }: Tuning, capo: number): Shape[] {
  const found: Shape[] = []
  const places: (Fret | null)[] = []
  const used = new Set<number>()
  const visit = (index: number, low: number, high: number, cost: number) => {
    if (found.length > 400) return
    if (index === midis.length) {
      found.push({ places: [...places], hand: high < 0 ? null : low, cost: cost + (high < 0 ? 0 : (high - low) * 0.8) })
      return
    }
    let any = false
    for (let s = 0; s < strings.length; s++) {
      const fret = midis[index]! - strings[s]! - capo
      if (used.has(s) || fret < 0 || fret > frets - capo) continue
      const [l, h] = fret === 0 ? [low, high] : [Math.min(low, fret), Math.max(high, fret)]
      // Hands stretch further where the frets are close together.
      if (h >= 0 && h - l > (l >= 7 ? 5 : 4)) continue
      any = true
      used.add(s)
      places.push({ string: s + 1, fret })
      // Open strings are easy, and high frets on thick strings are dull and hard to reach.
      visit(index + 1, l, h, cost + (fret === 0 ? -0.4 : fret * 0.12 + Math.max(0, fret - 12) * 0.35))
      places.pop()
      used.delete(s)
    }
    // A note that no string is left for is dropped, at a price.
    if (!any) {
      places.push(null)
      visit(index + 1, low, high, cost + 40)
      places.pop()
    }
  }
  visit(0, 99, -1, 0)
  return found.sort((a, b) => a.cost - b.cost).slice(0, 24)
}

/** Choose a place on the neck for every note, so that the hand moves as little as it can. */
export function fingering(notes: readonly Placed[], tuning: Tuning, capo: number, stepsPerBeat: number): Map<Placed, Fret> {
  const groups: Placed[][] = []
  for (const note of notes) {
    if (Number.isNaN(note.midi)) continue
    const last = groups.at(-1)
    // A strummed or rolled chord is still one shape.
    if (last && note.start - last[0]!.start < stepsPerBeat / 12 && last.length < tuning.strings.length && !last.some((n) => n.midi === note.midi)) last.push(note)
    else groups.push([note])
  }
  const cache = new Map<string, Shape[]>()
  interface Step {
    shape: Shape
    cost: number
    hand: number
    back: number
  }
  const table: Step[][] = []
  for (const [g, group] of groups.entries()) {
    group.sort((a, b) => a.midi - b.midi)
    const midis = group.map((n) => n.midi)
    const key = midis.join()
    let shapes = cache.get(key)
    if (!shapes) cache.set(key, (shapes = shapesFor(midis, tuning, capo)))
    const before = table[g - 1]
    const previous = groups[g - 1]
    const rest = previous ? (group[0]!.start - Math.max(...previous.map((n) => n.start + n.length))) / stepsPerBeat : 0
    // With time to spare the hand can go anywhere.
    const ease = rest > 1 ? 0.35 : 1
    table.push(
      shapes.map((shape): Step => {
        if (!before?.length) return { shape, cost: shape.cost, hand: shape.hand ?? 1, back: -1 }
        let [best, back] = [Infinity, 0]
        before.forEach((step, i) => {
          const hand = shape.hand ?? step.hand
          // A finger rests within four frets of its position without moving the hand.
          const top = Math.max(0, ...shape.places.map((p) => p?.fret ?? 0))
          const stays = shape.hand === null || (shape.hand >= step.hand && top <= step.hand + 3)
          let move = stays ? 0 : 0.6 + Math.abs(hand - step.hand) * 0.45
          // A string that still sounds cannot take another note.
          previous!.forEach((held, k) => {
            const place = step.shape.places[k]
            if (place && held.start + held.length > group[0]!.start + stepsPerBeat / 8 && shape.places.some((p) => p?.string === place.string)) move += 1.5
          })
          // A legato note stays on the string it comes from.
          if (group.length === 1 && previous!.length === 1 && (group[0]!.fx?.legatoMs ?? 0) > 0 && shape.places[0]?.string !== step.shape.places[0]?.string) move += 4
          const cost = step.cost + move * ease
          if (cost < best) [best, back] = [cost, i]
        })
        const from = before[back]!
        const top = Math.max(0, ...shape.places.map((p) => p?.fret ?? 0))
        const stays = shape.hand === null || (shape.hand >= from.hand && top <= from.hand + 3)
        return { shape, cost: best + shape.cost, hand: stays ? from.hand : shape.hand!, back }
      }),
    )
  }
  const out = new Map<Placed, Fret>()
  let at = table.at(-1)?.reduce((best, step, i, all) => (step.cost < all[best]!.cost ? i : best), 0) ?? 0
  for (let g = groups.length - 1; g >= 0; g--) {
    const step = table[g]![at]!
    groups[g]!.forEach((note, k) => {
      const place = step.shape.places[k]
      if (place) out.set(note, place)
    })
    at = step.back
  }
  return out
}
