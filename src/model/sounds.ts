// The sounds a channel can play, in the order people look for them.
import type { InstrumentMap, SongChannel } from 'soundplan'
import { bankInstruments } from './files'
import { DRUM_KIT } from './kit'

export const PATCH_NAMES: readonly SongChannel['patch'][] = ['subtractive', 'wavetable', 'fm', 'pluck', 'strings', 'flute']
const GROUPS: [string, RegExp][] = [
  ['Station note extracts', /^station-/],
  ['Drums and percussion', /^(drumKit|Foundry Kit|kick|snare|crash|hat|lowtom|hightom|timpani|floor|knell|drum)$/i],
  ['Bass', /^Foundry Bass/],
  ['Keys', /^(grand|upright|keyOff)$/],
  ['Strings', /cell|viol|bass|spicc|bow|stringLift/i],
  ['Guitar', /^Foundry |guitar|riff|picked|lead|clean|mute|distant|harmonic|nylon/i],
  ['Winds and harp', /flute|horn|harp$/i],
]
/** Instrument names by family. Groups without a member are left out. */
export function soundGroups(own: InstrumentMap): [label: string, names: string[]][] {
  const seen = new Set(Object.keys(own))
  // The kit leads its group. It is the one most people want.
  const bank = Object.keys(bankInstruments).sort((a, b) => Number(b === DRUM_KIT) - Number(a === DRUM_KIT))
  const take = (test: (name: string) => boolean) => bank.filter((n) => !seen.has(n) && test(n) && seen.add(n))
  const groups: [string, string[]][] = [
    ['This project', Object.keys(own)],
    ...GROUPS.map(([label, test]): [string, string[]] => [label, take((n) => test.test(n))]),
    ['Other', take(() => true)],
  ]
  return groups.filter(([, names]) => names.length)
}
