import { describe, expect, it } from 'vitest'
import { detectPitch, pitchInName, smoothLoop } from '../src/audio/analyse'
import { applyGain, encodeAudio, gainFor, id3 } from '../src/audio/encode'

const RATE = 48000
const buffer = (wave: (t: number) => number, seconds = 1.5) => {
  const data = Float32Array.from({ length: RATE * seconds }, (_, i) => wave(i / RATE))
  return { numberOfChannels: 1, length: data.length, sampleRate: RATE, getChannelData: () => data }
}
const harmonics = (hz: number) => (t: number) => [1, 0.6, 0.45, 0.3].reduce((sum, a, i) => sum + a * Math.sin(2 * Math.PI * hz * (i + 1) * t), 0) * 0.3

describe('pitch', () => {
  it.each([[33, 0], [60, 0], [69, 14], [96, -20]])('hears note %i, %i cents out', (midi, cents) => {
    const heard = detectPitch(buffer(harmonics(440 * 2 ** ((midi - 69 + cents / 100) / 12))))!
    expect(heard.midi).toBe(midi)
    // The correction is opposite to the error.
    expect(heard.cents).toBeGreaterThan(-cents - 3)
    expect(heard.cents).toBeLessThan(-cents + 3)
  })
  it('hears none in noise', () => {
    let seed = 1
    expect(detectPitch(buffer(() => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5))).toBeNull()
  })
  it('reads names', () => {
    expect(['cello-C#3.wav', 'piano_60.mp3', 'Bb2 soft.wav', 'kick.wav', 'take 2.wav', 'Fs4.flac'].map(pitchInName)).toEqual([49, 60, 46, null, null, 66])
  })
})
it('ends a loop where the wave continues', () => {
  const hz = 220
  const [start, end] = smoothLoop(buffer(harmonics(hz)), [0.4, 1.0031])
  const cycles = (end - start) * hz
  expect(Math.abs(cycles - Math.round(cycles))).toBeLessThan(0.02)
  expect(Math.abs(end - 1.0031)).toBeLessThan(0.026)
})

describe('files', () => {
  const tone = () => [0, 1].map(() => Float32Array.from({ length: RATE * 2 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / RATE)))
  it('writes MP3 frames after a tag', async () => {
    const bytes = new Uint8Array(await (await encodeAudio(tone(), { format: 'mp3', bitrate: 192, title: 'Tést', bpm: 90 })).arrayBuffer())
    expect(String.fromCharCode(...bytes.slice(0, 3))).toBe('ID3')
    const at = 10 + ((bytes[6]! << 21) | (bytes[7]! << 14) | (bytes[8]! << 7) | bytes[9]!)
    // MPEG-1 layer III, 192 kbit/s at 48 kHz.
    expect([bytes[at], bytes[at + 1]! & 0xfe, bytes[at + 2]! & 0xfc]).toEqual([0xff, 0xfa, 0xb4])
    expect(bytes.length).toBeGreaterThan(192000 / 8 * 1.9)
  })
  it('writes Ogg Vorbis', async () => {
    const bytes = new Uint8Array(await (await encodeAudio(tone(), { format: 'ogg' })).arrayBuffer())
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('OggS')
    expect(String.fromCharCode(...bytes.slice(29, 35))).toBe('vorbis')
  })
  it('sizes its tag in seven-bit bytes', () => {
    const tag = id3({ TIT2: 'x'.repeat(100) })
    expect(tag.length).toBe(10 + ((tag[8]! << 7) | tag[9]!))
  })
  it('raises a quiet mix only as far as its peaks allow', () => {
    expect(gainFor({ integrated: -24, truePeak: -20 }, -14)).toBe(10)
    expect(gainFor({ integrated: -24, truePeak: -5 }, -14)).toBe(4)
    expect(gainFor({ integrated: -9, truePeak: 0 }, -14)).toBe(-5)
    expect(gainFor({ integrated: -Infinity, truePeak: -Infinity }, -14)).toBe(0)
    const data = [Float32Array.of(0.1)]
    applyGain(data, 20)
    expect(data[0]![0]).toBeCloseTo(1, 5)
  })
})
