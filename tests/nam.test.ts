import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { captureRate, reamp } from '~/audio/nam-dsp'

// Run the exact Soundplan WASM shipped with Composer, including the final short block.
const wasm = new WebAssembly.Module(Uint8Array.from(readFileSync(new URL('../node_modules/soundplan/dist/soundplan_dsp.wasm', import.meta.url))))
const bytes = (s: string) => new TextEncoder().encode(s)
const model = bytes(JSON.stringify({
  version: '0.5.4', sample_rate: 48000, architecture: 'Linear',
  config: { receptive_field: 3, bias: false }, weights: [0.25, 0, -0.5],
  metadata: { loudness: -35 },
}))
const take = { model, rate: 48000, trim: 0 }

test('respects model rate and preserves channel history without hidden loudness gain', () => {
  expect(captureRate(model)).toBe(48000)
  expect(captureRate(bytes('{"sample_rate":44100}'))).toBe(44100)
  expect(captureRate(bytes('{}'))).toBe(48000)
  const left = new Float32Array(513)
  const right = new Float32Array(513)
  left[510] = 1
  right[511] = -0.5
  expect(reamp(wasm, { ...take, channels: [left, right] }, () => {})).toBe(0.5)
  expect([...left.slice(510)]).toEqual([0.25, 0, -0.5])
  expect([...right.slice(510)]).toEqual([0, -0.125, 0])
})

test('uses trim only on the output and refuses clipping', () => {
  const render = (trim: number) => reamp(wasm, { ...take, trim, channels: [Float32Array.of(1, 0, 0)] }, () => {})
  expect(render(-6)).toBeCloseTo(0.5 * 10 ** (-6 / 20))
  expect(() => render(10)).toThrow(/clip/)
})

test('rejects malformed models, rate mismatches and invalid channels', () => {
  expect(() => captureRate(bytes('bad'))).toThrow(/model/)
  expect(() => captureRate(bytes('{"sample_rate":-1}'))).toThrow(/rate/)
  const channels = [Float32Array.of(1)]
  expect(() => reamp(wasm, { ...take, rate: 44100, channels }, () => {})).toThrow()
  expect(() => reamp(wasm, { ...take, model: bytes('{}'), channels }, () => {})).toThrow()
  expect(() => reamp(wasm, { ...take, channels: [] }, () => {})).toThrow(/mono or stereo/)
})
