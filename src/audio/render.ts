// Offline renders. The same path as Soundplan's own render tool: Sequencer, MusicMixer and Player into the limiter.
import { compileSong, MusicMixer, Player, protectOutput, SampleBank, Sequencer } from 'soundplan'
import type { InstrumentMap, SongSource } from 'soundplan'
import peakUrl from '~/audio/peak-url'
import { urlOf } from '~/model/files'
import type { Rendering } from '~/studio/store'

const RATE = 48000
export interface RenderOptions {
  song: SongSource
  conditions: readonly string[]
  map: InstrumentMap
  source: Rendering
  /** Seconds of the score. The whole song by default. */
  from?: number
  to?: number
  /** Times to play the song through. Recorded layers take their alternate performances on later passes. */
  passes?: number
  /** Seconds after the last bar for releases and the hall. */
  tail: number
  /** Fixed intensity, 0–1. Null follows the score's own intensity track. */
  intensity: number | null
  master: 'standard' | 'flat'
  room?: number
  limiter: boolean
  /** One channel or layer on its own. */
  only?: { kind: 'channel' | 'layer'; index: number }
  muted?: { channels: readonly number[]; layers: readonly number[] }
  progress?: (fraction: number) => void
  signal?: AbortSignal
}

/** Seconds that a last cymbal sounds past the end of the song. Zero for a stretch that ends before it. */
export async function ringing({ song: source, conditions, map, source: rendering, to, muted }: RenderOptions): Promise<number> {
  const song = compileSong(source, { conditions })
  if (rendering === 'recording' || (to ?? Infinity) < song.lengthSeconds - 1e-3) return 0
  const notes = song.notes.filter((n) => !muted?.channels.includes(n.channel))
  return new SampleBank(map, urlOf).tail(new OfflineAudioContext(2, 1, RATE), { ...song, notes })
}

export async function render(options: RenderOptions): Promise<AudioBuffer> {
  const { song: source, conditions, source: rendering, tail, only, muted, signal, progress } = options
  const song = compileSong(source, { conditions })
  const from = options.from ?? 0
  const to = Math.min(options.to ?? song.lengthSeconds, song.lengthSeconds)
  const passes = options.passes ?? 1
  const length = (to - from) * passes + tail
  if (!(length > 0)) throw Error('There is nothing to render')
  const context = new OfflineAudioContext(2, Math.ceil(length * RATE), RATE)
  const output = options.limiter ? (await protectOutput(context, context.destination, new URL(peakUrl, location.href))).input : context.destination
  const bank = new SampleBank(options.map, urlOf)
  const jobs: { every: number; run: () => unknown }[] = []
  const heard = (kind: 'channel' | 'layer', index: number) =>
    only ? only.kind === kind && only.index === index : !muted?.[kind === 'channel' ? 'channels' : 'layers'].includes(index)

  if (rendering !== 'recording' && only?.kind !== 'layer') {
    const wanted = { ...song, notes: song.notes.filter((n) => heard('channel', n.channel)) }
    await bank.prepare(context, wanted)
    signal?.throwIfAborted()
    const mixer = new MusicMixer(context, output, bank, options.room, options.master)
    let pass = 0
    const start = () => {
      const deck = mixer.createDeck(song)
      const at = pass * (to - from)
      deck.fadeTo(1, 0.003, at, 0)
      if (options.intensity !== null) deck.setIntensity(options.intensity * 3, at, 0.005)
      else if (!source.intensity?.length) deck.setIntensity(3, at, 0.005)
      const sequencer = new Sequencer({
        currentTime: () => context.currentTime,
        automate: (when, step) => deck.automate(when, step),
        playVoice: (voice) => {
          // Solo one part here, not on its strip, so a bus it ducks keeps moving.
          if (heard('channel', voice.note.channel) && voice.start < at + to - from) deck.playVoice(voice)
        },
        setIntensity: (level, when, beat) => {
          if (options.intensity === null) deck.setIntensity(level, when, beat)
        },
        setInterval: () => null,
        clearInterval: () => {},
      })
      sequencer.start(song, { at, fromStep: song.stepAt(from), loop: false })
      return sequencer
    }
    let sequencer = start()
    // Wire a few seconds at a time. A whole dense score at once slows an offline render to a crawl.
    jobs.push({
      every: 1,
      run() {
        while (pass + 1 < passes && context.currentTime + 1.5 >= (pass + 1) * (to - from)) {
          sequencer.tick((pass + 1) * (to - from))
          pass++
          sequencer = start()
        }
        sequencer.tick()
      },
    })
  }
  if (rendering !== 'notes' && source.recording?.length && only?.kind !== 'channel') {
    const layers = source.recording
    const player = new Player(context, output, urlOf, undefined, bank)
    const bar = (seconds: number) => song.barSteps.findIndex((s) => Math.abs(song.secondsAt(s) - seconds) < 1e-3)
    const exit = to >= song.lengthSeconds - 1e-3 ? source.loopBars : bar(to)
    const window = { name: '__render', entry: Math.max(0, bar(from)), exit: exit < 0 ? source.loopBars : exit, repeat: true }
    const score = {
      ...source,
      sections: [...(source.sections ?? []), window],
      channels: rendering === 'both' ? [] : source.channels.filter((c) => c.alongside),
    }
    const paged = 'suspend' in context
    await player.load(score, paged ? { ahead: 8, from } : {})
    signal?.throwIfAborted()
    player.play({
      ...{ at: 0, from, intensity: options.intensity ?? (source.intensity?.[0]?.[1] ?? 3) / 3, offlineSeconds: (to - from) * passes },
      ...(passes > 1 ? { section: '__render', repeat: true } : {}),
    })
    layers.forEach((_, i) => {
      const gain = player.tap(i).gain
      if (!heard('layer', i)) gain.value = 0
      else if (tail > 0 && to < song.lengthSeconds - 1e-3) {
        gain.setValueAtTime(1, (to - from) * passes)
        gain.linearRampToValueAtTime(0, (to - from) * passes + 0.05)
      }
    })
    if (options.intensity === null)
      for (const [step, level] of song.intensity) {
        const at = song.secondsAt(step) - from
        if (at > 0) jobs.push({ every: -at, run: () => player.setIntensity(level / 3) })
      }
    jobs.push({ every: 3, run: () => player.fill() })
  }

  // Checkpoints at which the offline clock waits for the next stretch to be ready.
  const stops = new Map<number, (() => unknown)[]>()
  const quantum = 128 / RATE
  const stop = (time: number, run: () => unknown) => {
    const at = Math.floor(time / quantum) * quantum
    if (at <= 0 || at >= length) return
    stops.set(at, [...(stops.get(at) ?? []), run])
  }
  for (const { every, run } of jobs) {
    if (every < 0) stop(-every, run)
    else for (let t = every; t < length; t += every) stop(t, run)
  }
  if (progress) for (let t = 1; t < length; t += Math.max(1, length / 60)) stop(t, () => progress(t / length))
  const waits =
    'suspend' in context
      ? [...stops].map(([at, runs]) =>
          context.suspend(at).then(async () => {
            for (const run of runs) await run()
            // An offline context cannot be cancelled. Leaving it suspended frees it.
            if (!signal?.aborted) await context.resume()
          }),
        )
      : (jobs.forEach(({ run }) => run()), [])
  const done = context.startRendering()
  const buffer = await (signal
    ? Promise.race([done, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)))])
    : done)
  await Promise.all(waits)
  progress?.(1)
  return buffer
}

// ---- Measurement ---------------------------------------------------------------------------------

type Biquad = readonly [number, number, number, number, number]
// ITU-R BS.1770-4 at 48 kHz.
const SHELF: Biquad = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]
const HIGHPASS: Biquad = [1, -2, 1, -1.99004745483398, 0.99007225036621]
function filter(input: Float32Array, [b0, b1, b2, a1, a2]: Biquad) {
  const out = new Float32Array(input.length)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  for (let i = 0; i < input.length; i++) {
    const x = input[i]!
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
    out[i] = y
  }
  return out
}
export interface Loudness {
  /** Gated programme loudness in LUFS. */
  integrated: number
  /** Highest oversampled peak in dBTP. */
  truePeak: number
}
export function measure(channels: readonly Float32Array[]): Loudness {
  const weighted = channels.map((c) => filter(filter(c, SHELF), HIGHPASS))
  const [block, hop] = [RATE * 0.4, RATE * 0.1]
  const powers: number[] = []
  const length = channels[0]!.length
  for (let at = 0; at + block <= length; at += hop) {
    let sum = 0
    for (const c of weighted) for (let i = at; i < at + block; i++) sum += c[i]! ** 2
    powers.push(sum / block)
  }
  const loud = (power: number) => -0.691 + 10 * Math.log10(power)
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length)
  const open = powers.filter((p) => p > 0 && loud(p) > -70)
  const gate = loud(mean(open)) - 10
  const kept = open.filter((p) => loud(p) > gate)
  let peak = 0
  for (const c of channels) {
    for (let i = 0; i < c.length; i++) {
      const v = Math.abs(c[i]!)
      if (v > peak) peak = v
      // Only a sample near the top can hide a higher peak beside it.
      if (v < peak * 0.6) continue
      for (const taps of OVERSAMPLE) {
        let y = 0
        for (let k = 0; k < 24; k++) y += (c[i - 11 + k] ?? 0) * taps[k]!
        const w = Math.abs(y)
        if (w > peak) peak = w
      }
    }
  }
  return { integrated: kept.length ? loud(mean(kept)) : -Infinity, truePeak: peak > 0 ? 20 * Math.log10(peak) : -Infinity }
}
const OVERSAMPLE = [0.25, 0.5, 0.75].map((offset) => {
  const taps = Array.from({ length: 24 }, (_, k) => {
    const x = k - 11 - offset
    return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 12.5))
  })
  const sum = taps.reduce((a, b) => a + b, 0)
  return taps.map((t) => t / sum)
})

export type WavFormat = 'pcm16' | 'pcm24' | 'float32'
export function encodeWav(channels: readonly Float32Array[], format: WavFormat = 'pcm24', rate = RATE): Blob {
  const bytes = format === 'pcm16' ? 2 : format === 'pcm24' ? 3 : 4
  const frames = channels[0]!.length
  const size = frames * channels.length * bytes
  const view = new DataView(new ArrayBuffer(44 + size))
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, format === 'float32' ? 3 : 1, true)
  view.setUint16(22, channels.length, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * channels.length * bytes, true)
  view.setUint16(32, channels.length * bytes, true)
  view.setUint16(34, bytes * 8, true)
  text(36, 'data')
  view.setUint32(40, size, true)
  let at = 44
  // Triangular dither keeps 16-bit fades free of steps.
  const dither = format === 'pcm16' ? () => Math.random() - Math.random() : () => 0
  for (let i = 0; i < frames; i++)
    for (const c of channels) {
      const v = c[i]!
      if (format === 'float32') view.setFloat32(at, v, true)
      else {
        const top = format === 'pcm16' ? 32767 : 8388607
        const n = Math.max(-top - 1, Math.min(top, Math.round(v * top + dither())))
        if (format === 'pcm16') view.setInt16(at, n, true)
        else {
          view.setUint8(at, n & 255)
          view.setUint8(at + 1, (n >> 8) & 255)
          view.setUint8(at + 2, (n >> 16) & 255)
        }
      }
      at += bytes
    }
  return new Blob([view.buffer], { type: 'audio/wav' })
}
