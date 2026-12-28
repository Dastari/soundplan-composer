import { expect, it } from 'vitest'
import { encodeWav, measure } from '../src/audio/render'

const tone = (db: number, hz = 997, seconds = 5) =>
  Float32Array.from({ length: 48000 * seconds }, (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * hz * i) / 48000))
it('measures the BS.1770 reference tone', () => {
  // A 997 Hz sine at −20 dBFS in both channels reads −20 LUFS by definition of the scale.
  const { integrated, truePeak } = measure([tone(-20), tone(-20)])
  expect(integrated).toBeCloseTo(-20, 1)
  expect(truePeak).toBeCloseTo(-20, 1)
})
it('finds a peak between two samples', () => {
  // A quarter-rate sine sampled 45° off its crest has samples 3 dB under its peak.
  const data = Float32Array.from({ length: 48000 }, (_, i) => Math.sin((Math.PI / 2) * i + Math.PI / 4))
  expect(measure([data]).truePeak).toBeCloseTo(0, 0)
})
it('writes 24-bit samples', async () => {
  const wav = new DataView(await encodeWav([Float32Array.of(0, 0.5, -1), Float32Array.of(1, 0, 0)]).arrayBuffer())
  expect(wav.byteLength).toBe(44 + 18)
  const at = (n: number) => (wav.getInt8(44 + n * 3 + 2) << 16) | wav.getUint16(44 + n * 3, true)
  expect([at(0), at(1), at(2), at(4)]).toEqual([0, 8388607, 4194304, -8388607])
})
