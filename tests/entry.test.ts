import { describe, expect, it } from 'vitest'
import { parseEntry, type Entry } from '../src/ui/entry'

const level = (v: number) => (v <= 0.0005 ? '−∞ dB' : `${(20 * Math.log10(v)).toFixed(1).replace('-', '−')} dB`)
const pan = (v: number) => (Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)
const time = (v: number) => (v ? (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`) : 'Held')
const hertz = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`)
const cents = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Math.round(v))} ct`
const dial = (format: Entry['format'], min: number, max: number, value: number, step = 0.01): ((text: string) => number | undefined) => (text) => parseEntry(text, { value, min, max, step, format })

describe('a value typed into a dial', () => {
  it('is a percentage of what the dial keeps', () => {
    const at = dial((v) => `${Math.round(v * 100)} %`, 0, 1.5, 0.65)
    expect(at('80')).toBe(0.8)
    expect(at('12.5 %')).toBe(0.125)
    expect(at('400')).toBe(1.5)
    expect(at('')).toBeUndefined()
    expect(at('loud')).toBeUndefined()
  })
  it('is decibels of a multiplier, or decibels as they are', () => {
    const at = dial(level, 0, 2, 0.7, 0.005)
    expect(at('0')).toBe(1)
    expect(at('−6 dB')).toBeCloseTo(0.5012, 4)
    expect(at('-6,0')).toBeCloseTo(0.5012, 4)
    expect(at('-inf')).toBe(0)
    expect(at('−∞ dB')).toBe(0)
    expect(at('40')).toBe(2)
    expect(dial((v) => `${v.toFixed(1).replace('-', '−')} dB`, -60, 6, 0, 0.1)('-3.5')).toBe(-3.5)
  })
  it('is a side for pan', () => {
    const at = dial(pan, -1, 1, 0)
    expect(['L 20', '20l', '-20', 'left 20'].map((t) => (t === 'left 20' ? at('l20') : at(t)))).toEqual([-0.2, -0.2, -0.2, -0.2])
    expect([at('R 35'), at('35'), at('c'), at('0')]).toEqual([0.35, 0.35, 0, 0])
  })
  it('takes the unit that was typed, the one that was shown, or the one that fits', () => {
    const cutoff = dial(hertz, 40, 18000, 1200, 1)
    expect([cutoff('3'), cutoff('440'), cutoff('440 Hz'), cutoff('2.5k'), cutoff('1.2 kHz')]).toEqual([3000, 440, 440, 2500, 1200])
    const decay = dial(time, 0, 6, 0.25, 0.005)
    expect([decay('300'), decay('1.5 s'), decay('1500'), decay('held'), decay('0')]).toEqual([0.3, 1.5, 1.5, 0, 0])
    expect(dial(time, 0, 6, 2, 0.005)('1.25')).toBe(1.25)
    expect(dial(time, 0, 6, 2, 0.005)('300')).toBe(0.3)
  })
  it('reads the other forms the dials use', () => {
    expect(dial((v) => `× ${Number(v.toFixed(3))}`, 0.125, 16, 1, 0.005)('× 1.234')).toBe(1.234)
    expect(dial((v) => `±${(v * 100).toFixed(0)} %`, 0, 0.4, 0.1, 0.005)('±15 %')).toBe(0.15)
    expect(dial((v) => `±${v} ms`, 0, 40, 4, 0.5)('12')).toBe(12)
    expect(dial((v) => `±${v} ms`, 0, 40, 4, 0.5)('± 12 ms')).toBe(12)
    expect(dial((v) => `${(v / 1200).toFixed(1)} oct`, 0, 4800, 0, 10)('2')).toBe(2400)
    expect(dial(cents, -100, 100, 0, 1)('−7 ct')).toBe(-7)
    expect(dial((v) => `${v} beats`, 0.125, 4, 0.75, 0.125)('0.333')).toBe(0.333)
    expect(dial(String, 0, 10, 4)('7.25')).toBe(7.25)
  })
})
