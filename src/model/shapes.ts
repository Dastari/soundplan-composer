// The way from one point to the next: straight, bent, or held.
import type { Shape } from 'soundplan'
import { clamp, round } from './song'

/** How far a bent line has come on its way, as Soundplan bends it. */
export const bend = (shape: number, along: number) => (shape ? Math.expm1(5 * shape * along) / Math.expm1(5 * shape) : along)
/** The bend that has a line come this far in the middle of its way. */
export function bendThrough(halfway: number): number {
  const shape = round(clamp(Math.log((1 - clamp(halfway, 0.001, 0.999)) / clamp(halfway, 0.001, 0.999)) / 2.5, -1, 1), 2)
  return Math.abs(shape) < 0.05 ? 0 : shape
}
/** The ways from one point to the next that have a name. */
export const WAYS: readonly { value: string; label: string; way: Shape }[] = [
  { value: 'straight', label: 'Straight', way: 0 },
  { value: 'slow', label: 'Slow start', way: 0.5 },
  { value: 'fast', label: 'Fast start', way: -0.5 },
  { value: 'hold', label: 'Hold, then jump', way: 'hold' },
]
export const wayName = (way: Shape | true | undefined) => (way === 'hold' ? 'hold' : typeof way !== 'number' || !way ? 'straight' : way > 0 ? 'slow' : 'fast')

/** One point of a curve: where, how much, and the way to the next. */
export type Knot = readonly [at: number, value: number, way?: Shape]
export const knot = (at: number, value: number, way?: Shape): Knot => (way ? [at, value, way] : [at, value])
/** How far a curve has come at a place between two of its points. */
export const between = (from: Knot, to: Knot, at: number) =>
  from[2] === 'hold' ? from[1] : from[1] + (to[1] - from[1]) * bend(from[2] ?? 0, clamp((at - from[0]) / (to[0] - from[0]), 0, 1))
/** A curve as straight pieces, close enough together to draw. */
export function traced(points: readonly Knot[]): [number, number][] {
  return points.flatMap((p, i) => {
    const next = points[i + 1]
    if (!next || !p[2]) return [[p[0], p[1]]]
    if (p[2] === 'hold') return [[p[0], p[1]], [next[0], p[1]]]
    return Array.from({ length: 16 }, (_, k) => {
      const at = p[0] + ((next[0] - p[0]) * k) / 16
      return [at, between(p, next, at)]
    })
  }) as [number, number][]
}
