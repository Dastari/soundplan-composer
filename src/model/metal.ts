// Write a performance as ordinary tracker rows. Dry takes stay separate from
// channel inserts so the player can change pitches, gates and the rig later.
import { castDraft, type Draft } from 'immer'
import { bassString, guitarRig, guitarString, guitarStroke, kickStrike, noteMidi, pickedString, type SongNote, type Zone } from 'soundplan'
import { tuningOf } from './frets'
import {
  barAt, barStart, blockAt, ensureBlock, freshPattern, makeUnique, midiName, placedNotes, putNote, timingOf, usesOf, type Doc,
} from './song'

export interface Performance {
  sound: 'guitar' | 'lead' | 'bass' | 'kick'
  length: number
  velocity: number
  variation: number
  root: number
  tuning: string
  frets: string
  direction: 'up' | 'down'
  rake: number
  mute: number
  contact: number
  harmonic: number
  rise: number
  rattle: number
  fundamental: number
  rig: 'dry' | 'left' | 'right' | 'lead'
}

export function defaults(sound: Performance['sound'], beat: number): Performance {
  return {
    sound, length: sound === 'lead' ? 4 * beat : beat, velocity: 0.85, variation: 1, root: sound === 'bass' ? 28 : 69,
    tuning: 'dropD', frets: '2 2 2', direction: 'down', rake: Math.round(beat / 96), mute: 0.15, contact: 0.45,
    harmonic: 2, rise: 0.5, rattle: 0.1, fundamental: 58, rig: sound === 'lead' ? 'lead' : 'left',
  }
}

export function performanceRows(p: Performance): SongNote[] {
  if (!Number.isInteger(p.length) || p.length < 1) throw Error('Give the note a whole number of steps.')
  if (p.sound !== 'guitar') return [[0, midiName(p.sound === 'kick' ? 36 : p.root), p.length, p.velocity]]
  const tuning = tuningOf(p.tuning)
  const frets = p.frets.trim().split(/\s+/).map((f) => {
    if (/^x$/i.test(f)) return null
    if (!/^\d+$/.test(f) || Number(f) > tuning.frets) throw Error('Use fret numbers 0–24 or x, separated by spaces.')
    return Number(f)
  })
  if (frets.length > tuning.strings.length || frets.every((f) => f === null)) throw Error('Give at least one string a fret, one entry per string.')
  if (p.rake * (frets.filter((f) => f !== null).length - 1) >= p.length) throw Error('Shorten the rake or lengthen the chord so every string can sound.')
  const rows = guitarStroke({
    tuning: [...tuning.strings].reverse().map(midiName), frets, step: 0, length: p.length,
    velocity: p.velocity, direction: p.direction, rake: p.rake, mute: p.mute,
  })
  if (new Set(rows.map(([at, pitch]) => at + pitch)).size !== rows.length)
    throw Error('Separate strings of the same pitch by at least one step.')
  return rows
}

export const TAKE_RATE = 48000
/** Velocity belongs to the note. Vary the dry excitation without applying the same gain a second time. */
export function dryTake(p: Performance, root: number, seconds: number) {
  const options = { rate: TAKE_RATE, root, seconds }
  switch (p.sound) {
    case 'kick': return kickStrike(TAKE_RATE, p.velocity, p.variation, p.fundamental)
    case 'bass': return bassString({ ...options, mute: p.mute, take: p.variation })
    case 'lead': return guitarString({ ...options, harmonic: p.harmonic, rise: p.rise, rattle: p.rattle })
    case 'guitar': return pickedString({ ...options, direction: p.direction, contact: p.contact, take: p.variation })
  }
}

/** A new channel can hold across a barline. On an existing channel never
 * overwrite a note, shorten a gate or change other uses of a pattern. */
export function preparePerformance(doc: Doc, p: Performance, at: number, current?: number) {
  const rows = performanceRows(p)
  const timing = timingOf(doc.song)
  const end = at + p.length
  if (at < 0 || !Number.isInteger(at) || end > timing.lengthSteps) throw Error('Move the cursor earlier or shorten the note to fit the song.')
  const seconds = Math.max(1.5, timing.secondsAt(end) - timing.secondsAt(at) + 0.25, p.sound === 'lead' ? p.rise : 0)
  if (p.sound !== 'kick' && seconds > 15) throw Error('Shorten the note to leave room for its release within 15 seconds.')
  const channel = current ?? doc.song.channels.length
  if (current !== undefined) {
    if (!doc.song.channels[current]?.sample || p.sound === 'kick') throw Error('Choose a sampled channel for the strings.')
    const block = blockAt(doc.song, current, at)
    const boundary = block ? block.start + block.steps : barStart(timing, barAt(timing, at) + 1)
    if (end > boundary) throw Error('Shorten the note to fit this pattern or use a new channel.')
    if (placedNotes(doc.song, current).some((n) => rows.some(([step, pitch]) => n.start === at + step && n.midi === noteMidi(pitch))))
      throw Error('That channel already has a note here. Move the cursor or use a new channel.')
  }
  const roots = [...new Set(rows.map((n) => noteMidi(n[1])))].sort((a, b) => a - b)
  function write(d: Draft<Doc>, name: string, zones: Zone[]) {
    const { song } = d
    const drum = p.sound === 'kick'
    const guitar = p.sound === 'guitar' || p.sound === 'lead'
    d.instruments[name] = { attack: 0.001, release: 0.09, zones: castDraft(zones), ...(drum && { oneShot: true, ring: true }) }
    if (current === undefined) {
      const from = barStart(timing, barAt(timing, at))
      const to = barStart(timing, barAt(timing, end - 1) + 1)
      const pattern = freshPattern(song, name)
      song.patterns[pattern] = { steps: to - from, notes: [] }
      const patterns = [pattern]
      if (from) {
        const rest = 'rest-' + from
        song.patterns[rest] ??= { steps: from, notes: [] }
        patterns.unshift(rest)
      }
      song.channels.push({
        sample: name, patch: 'pluck', patterns, vol: guitar && p.rig !== 'dry' ? 0.45 : 0.7, pan: 0,
        ...(drum && { articulation: 'oneShot' }), ...(guitar && p.rig !== 'dry' && { inserts: castDraft(guitarRig(p.rig)) }),
      })
      const staves = ((d.notation ??= {}).staves ??= [])
      while (staves.length < channel) staves.push(null)
      staves[channel] = drum ? { staff: 'drums' } : {
        staff: guitar ? 'guitar' : 'bassGuitar', tab: 'with',
        tuning: p.sound === 'guitar' ? p.tuning : guitar ? 'standard' : p.root < 28 ? 'bass5' : 'bass4',
      }
      if (drum) (d.kits ??= {})[name] = { 36: 'Kick' }
    } else {
      const block = ensureBlock(song, channel, at)
      if (!block || block.start + block.steps < end) throw Error('Shorten the note to fit this pattern or use a new channel.')
      if (usesOf(song, block.name) > 1) makeUnique(song, channel, block.order)
    }
    return rows.map(([step, pitch, length, velocity, fx]) => {
      const key = putNote(song, channel, {
        step: at + step, midi: noteMidi(pitch), length, velocity, fx: current === undefined ? fx : { ...fx, sample: name },
      })
      if (!key) throw Error('That pitch does not fit the transposed pattern.')
      return key
    })
  }
  return { rows, roots, channel, seconds, write }
}
