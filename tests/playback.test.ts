import { afterEach, expect, it, vi } from 'vitest'
import { engine, setTransport, useTransport } from '../src/audio/engine'
import { AUDIO_PAUSED, requestPlaybackSession, resumePlayback } from '../src/audio/playback'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  engine.stop(true)
  engine.context = undefined
  setTransport({ error: null })
})

it('requests music playback and resumes in the Play handler even if graph setup is pending', async () => {
  const session = { type: 'auto' }
  vi.stubGlobal('navigator', { audioSession: session })
  const resume = vi.fn(async () => { throw new DOMException('Blocked', 'NotAllowedError') })
  const pending = Promise.withResolvers<AudioContext>()
  const context = { state: 'suspended', resume } as unknown as AudioContext
  engine.context = context
  vi.spyOn(engine, 'prepare').mockReturnValue(pending.promise)

  const play = engine.toggle()
  expect(session.type).toBe('playback')
  expect(resume).toHaveBeenCalledOnce()
  await play
  expect(useTransport.getState()).toMatchObject({ playing: false, loading: null, error: AUDIO_PAUSED })
  pending.resolve(context)
})

it('tries again on a live key during a pending warm-up and drops a stale tap', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<AudioContext>()
  const context = { state: 'interrupted', resume: vi.fn(async () => { context.state = 'running' }) }
  engine.context = context as unknown as AudioContext
  vi.spyOn(engine, 'prepare').mockReturnValue(pending.promise)
  const key = engine.press('finger', { patch: 'pluck', vol: 1, patterns: [] }, 60, 0.8, undefined, false, true)
  expect(context.resume).toHaveBeenCalledOnce()
  engine.release('finger')
  await vi.advanceTimersByTimeAsync(550)
  pending.resolve(engine.context)
  await key
  expect(useTransport.getState().error).toBeNull()
})

it('handles missing and read-only session APIs', () => {
  vi.stubGlobal('navigator', {})
  expect(requestPlaybackSession).not.toThrow()
  vi.stubGlobal('navigator', { audioSession: Object.freeze({ type: 'auto' }) })
  expect(requestPlaybackSession).not.toThrow()
})

it('bounds a pending resume and lets the next tap try again', async () => {
  vi.useFakeTimers()
  const context = { state: 'suspended', resume: vi.fn(async () => { context.state = 'running' }) }
  context.resume.mockReturnValueOnce(new Promise<void>(() => {}))
  const audio = context as unknown as AudioContext
  const blocked = expect(resumePlayback(audio)).rejects.toThrow(AUDIO_PAUSED)
  await vi.advanceTimersByTimeAsync(3000)
  await blocked
  await resumePlayback(audio)
  await resumePlayback(audio)
  expect(context.resume).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('restores interrupted playback, leaves a paused song alone and stops a blocked transport', async () => {
  vi.stubGlobal('document', { hidden: false })
  const context = { state: 'interrupted', resume: vi.fn(async () => { context.state = 'running' }) }
  engine.context = context as unknown as AudioContext
  await engine.foreground()
  expect(context.resume).not.toHaveBeenCalled()
  setTransport({ playing: true, position: 12 })
  await engine.foreground()
  expect(context.resume).toHaveBeenCalledOnce()
  expect(useTransport.getState().playing).toBe(true)
  context.state = 'interrupted'
  context.resume.mockResolvedValueOnce(undefined)
  await engine.foreground()
  expect(useTransport.getState()).toMatchObject({ playing: false, position: 12, error: AUDIO_PAUSED })
})

it.each(['pending', 'denied'])('retries a %s touch request on lift exactly once', async (result) => {
  const events = new EventTarget()
  vi.stubGlobal('window', events)
  const context = { state: 'suspended', resume: vi.fn(async () => { context.state = 'running' }) }
  if (result === 'pending') context.resume.mockReturnValueOnce(new Promise<void>(() => {}))
  else context.resume.mockRejectedValueOnce(new DOMException('Wait for touch release', 'NotAllowedError'))
  const started = resumePlayback(context as unknown as AudioContext, true)
  await Promise.resolve()
  expect(context.resume).toHaveBeenCalledOnce()
  events.dispatchEvent(new Event('pointerup'))
  await started
  context.state = 'suspended'
  events.dispatchEvent(new Event('pointerup'))
  expect(context.resume).toHaveBeenCalledTimes(2)
})
