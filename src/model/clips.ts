// Edits to the clips of a recorded layer. Each takes an Immer draft of the clip or its layer.
import type { Draft } from 'immer'
import type { PhraseLayer, SongSource } from 'soundplan'
import { clamp, type Timing } from './song'

export type Layer = NonNullable<SongSource['recording']>[number]
export type Clip = PhraseLayer['clips'][number]
export const FRAMES = 48000
const SHORTEST = 0.02
const tidy = (seconds: number) => Number(seconds.toFixed(5))

export const clipSeconds = (clip: Pick<Clip, 'frames'>) => clip.frames / FRAMES
/** The step where a clip stops sounding. */
export const clipEnd = (clip: Pick<Clip, 'step' | 'frames'>, timing: Timing) =>
  timing.stepAt(Math.min(timing.lengthSeconds, timing.secondsAt(Math.min(clip.step, timing.lengthSteps)) + clipSeconds(clip)))

/** Move the audio inside the clip. Takes keep their distance from the main performance. */
export function slipClip(clip: Draft<Clip>, offset: number) {
  const to = tidy(Math.max(0, offset))
  const by = to - (clip.offset ?? 0)
  if (to) clip.offset = to
  else delete clip.offset
  for (const take of clip.takes ?? []) take.offset = tidy(Math.max(0, (take.offset ?? 0) + by))
  if ((clip.join ?? 0) > to) clip.join = to
  if (!clip.join) delete clip.join
}
/** Drag the left edge: the audio stays where it is on the score. */
export function trimStart(clip: Draft<Clip>, timing: Timing, step: number) {
  const now = timing.secondsAt(clip.step)
  const by = clamp(timing.secondsAt(clamp(step, 0, timing.lengthSteps)) - now, -(clip.offset ?? 0), clipSeconds(clip) - SHORTEST)
  clip.step = Math.max(0, Number(timing.stepAt(now + by).toFixed(4)))
  clip.frames = Math.round(clip.frames - by * FRAMES)
  slipClip(clip, (clip.offset ?? 0) + by)
}
/** Drag the right edge, up to the end of the file when its length is known. */
export function trimEnd(clip: Draft<Clip>, timing: Timing, step: number, file?: number) {
  const seconds = timing.secondsAt(clamp(step, 0, timing.lengthSteps)) - timing.secondsAt(clip.step)
  clip.frames = Math.round(clamp(seconds, SHORTEST, file === undefined ? Infinity : Math.max(SHORTEST, file - (clip.offset ?? 0))) * FRAMES)
}
/** Cut a clip in two that play as one. Returns whether the step was inside it. */
export function splitClip(layer: Draft<Layer>, index: number, timing: Timing, step: number): boolean {
  const clip = layer.clips[index]
  if (!clip) return false
  const at = timing.secondsAt(step) - timing.secondsAt(clip.step)
  if (at < SHORTEST || at > clipSeconds(clip) - SHORTEST) return false
  const { join: _, ...rest } = clip
  const head = Math.round(at * FRAMES)
  const after = head / FRAMES
  layer.clips.splice(index + 1, 0, {
    ...rest,
    step,
    frames: clip.frames - head,
    offset: tidy((clip.offset ?? 0) + after),
    ...(clip.takes ? { takes: clip.takes.map((t) => ({ ...t, offset: tidy((t.offset ?? 0) + after) })) } : {}),
  })
  clip.frames = head
  return true
}
/** Copy a clip to the first bar line at or after its end. Undefined when it would start past the song. */
export function repeatClip(layer: Draft<Layer>, index: number, timing: Timing): number | undefined {
  const clip = layer.clips[index]
  if (!clip) return
  const end = clipEnd(clip, timing)
  const step = timing.barSteps.find((s) => s >= end - 1e-3)
  if (step === undefined || step >= timing.lengthSteps) return
  layer.clips.push({ ...clip, step, ...(clip.takes ? { takes: clip.takes.map((t) => ({ ...t })) } : {}) })
  layer.clips.sort((a, b) => a.step - b.step)
  return layer.clips.findIndex((c) => c.step === step && c.file === clip.file)
}
