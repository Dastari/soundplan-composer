// The bar ruler and grid that every panel with a time axis draws the same way.
import type { Timing } from '~/model/song'
import { barAt, barStart } from '~/model/song'
import type { Loop } from '~/studio/store'
import type { Theme } from './theme'

export interface Axis {
  timing: Timing
  /** Pixel of a step. */
  x: (step: number) => number
  perStep: number
  from: number
  to: number
}
const bars = function* ({ timing, from, to }: Axis) {
  const count = timing.barSteps.length
  for (let bar = barAt(timing, Math.max(0, from)); bar < count; bar++) {
    const start = barStart(timing, bar)
    if (start > to || start >= timing.lengthSteps) return
    yield { bar, start, stop: barStart(timing, bar + 1) }
  }
}
export function drawGrid(g: CanvasRenderingContext2D, axis: Axis, top: number, height: number, t: Theme, snap?: number) {
  const { timing, x, perStep } = axis
  for (const { bar, start, stop } of bars(axis)) {
    const wide = (stop - start) * perStep
    // Shade every second group of four bars, so the eye keeps its place in a long song.
    if (Math.floor(bar / 4) % 2) {
      g.fillStyle = t.wellLine
      g.globalAlpha = 0.4
      g.fillRect(x(start), top, wide + 0.5, height)
      g.globalAlpha = 1
    }
    if (wide < 5 && bar % 4) continue
    g.fillStyle = bar % 4 ? t.line : t.lineStrong
    g.globalAlpha = bar % 4 ? 1 : 0.8
    g.fillRect(Math.round(x(start)), top, 1, height)
    g.globalAlpha = 1
    const beat = timing.beatAt(start)
    if (beat * perStep < 9) continue
    const inner = snap && snap * perStep >= 8 ? snap : beat
    g.fillStyle = t.wellLine
    for (let s = start + inner; s < stop - 1e-6; s += inner) g.fillRect(Math.round(x(s)), top, 1, height)
  }
}
export function drawRuler(g: CanvasRenderingContext2D, axis: Axis, left: number, height: number, width: number, t: Theme, loop: Loop | null, loopOn: boolean) {
  const { timing, x, perStep } = axis
  g.fillStyle = t.surface
  g.fillRect(left, 0, width, height)
  if (loop) {
    const a = Math.max(left, x(loop.from))
    const b = Math.max(left, x(loop.to))
    g.fillStyle = loopOn ? t.accentSoft : t.hover
    g.fillRect(a, 0, b - a, height)
    g.fillStyle = loopOn ? t.accent : t.faint
    g.fillRect(a, 0, b - a, 3)
    g.beginPath()
    g.roundRect(a, 0, 4, height * 0.55, [0, 0, 2, 0])
    g.roundRect(b - 4, 0, 4, height * 0.55, [0, 0, 0, 2])
    g.fill()
  }
  const size = Math.round(t.rem * 0.6875)
  g.textBaseline = 'middle'
  const first = (timing.barSteps[1] ?? timing.lengthSteps) * perStep
  const every = [1, 2, 4, 8, 16, 32, 64, 128].find((n) => n * first >= t.rem * 2.1) ?? 256
  for (const { bar, start, stop } of bars(axis)) {
    const at = Math.round(x(start))
    if (at < left - 1) continue
    const shown = bar % every === 0
    g.fillStyle = shown ? t.lineStrong : t.line
    if ((stop - start) * perStep >= 4 || shown) g.fillRect(at, height * (shown ? 0.3 : 0.65), 1, height)
    if (shown) {
      g.font = `${bar % 4 ? 500 : 600} ${size}px ${t.sans}`
      g.fillStyle = bar % 4 ? t.muted : t.text
      g.fillText(String(bar + 1), at + 4, height / 2 + 1)
    }
    const beat = timing.beatAt(start)
    if (beat * perStep > t.rem * 2.4) {
      g.font = `500 ${size - 1}px ${t.sans}`
      for (let s = start + beat, k = 2; s < stop - 1e-6; s += beat, k++) {
        g.fillStyle = t.line
        g.fillRect(Math.round(x(s)), height * 0.65, 1, height)
        g.fillStyle = t.faint
        g.fillText(`${bar + 1}.${k}`, x(s) + 4, height / 2 + 1)
      }
    }
  }
  g.fillStyle = t.lineStrong
  g.fillRect(left, height - 1, width, 1)
}
