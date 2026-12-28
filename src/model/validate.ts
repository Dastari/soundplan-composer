// Everything that would stop a score, or make it sound wrong, in a game.
import Ajv, { type ValidateFunction } from 'ajv'
import { durationWarnings, SampleBank } from 'soundplan'
import type { InstrumentMap } from 'soundplan'
import schema from 'soundplan/song.schema.json'
import { bankInstruments, secondsOf } from './files'
import { barAt, channelLabel, compile, plainSong, safeMidi, timingOf, usesOf, type Doc } from './song'

export interface Problem {
  id: string
  tone: 'danger' | 'warning' | 'info'
  title: string
  detail?: string
  channel?: number
  step?: number
  layer?: number
}
let check: ValidateFunction | undefined
const words = (path: string) => path.split('/').filter(Boolean).join(' › ')

export function findProblems(doc: Doc, options: { durations: boolean } = { durations: true }): Problem[] {
  const { song } = doc
  const problems: Problem[] = []
  const add = (problem: Omit<Problem, 'id'>) => {
    problems.push({ id: `${problems.length}-${problem.title}`, ...problem })
  }
  check ??= new Ajv({ strict: false, allErrors: true, verbose: false }).compile(schema)
  if (!check(plainSong(song))) {
    const seen = new Set<string>()
    for (const e of check.errors ?? []) {
      // A failed union reports every branch. The deepest path says what is wrong.
      const title = `${words(e.instancePath) || 'Song'}: ${e.message ?? 'is not valid'}`
      if (e.keyword === 'anyOf' || e.keyword === 'const' || seen.has(title) || seen.size > 30) continue
      seen.add(title)
      add({ tone: 'danger', title })
    }
  }
  const { song: compiled, error } = compile(song, doc.conditions)
  if (!compiled) add({ tone: 'danger', title: error })

  const map: InstrumentMap = { ...bankInstruments, ...doc.instruments }
  const known = (name: string) => {
    const entry = map[name]
    return (entry?.alias ? map[entry.alias] : entry)?.zones?.length
  }
  const timing = timingOf(song)
  song.channels.forEach((channel, i) => {
    if (channel.sample && !known(channel.sample)) add({ tone: 'danger', title: `There is no instrument named ${channel.sample}`, detail: channelLabel(channel, i), channel: i })
    if (channel.bus && !song.buses?.[channel.bus]) add({ tone: 'warning', title: `There is no bus named ${channel.bus}`, detail: channelLabel(channel, i), channel: i })
    if (channel.patterns.length) {
      const steps = channel.patterns.reduce((sum, p) => sum + (song.patterns[typeof p === 'string' ? p : p.name]?.steps ?? 0), 0)
      if (steps > timing.lengthSteps) add({ tone: 'info', title: 'Patterns run past the end of the song', detail: `${channelLabel(channel, i)}, ${steps - timing.lengthSteps} steps are never heard`, channel: i })
    }
  })
  const unused = Object.keys(song.patterns).filter((name) => !usesOf(song, name))
  if (unused.length) add({ tone: 'info', title: `${unused.length} unused ${unused.length === 1 ? 'pattern' : 'patterns'}`, detail: unused.slice(0, 6).join(', ') })
  for (const [i, layer] of (song.recording ?? []).entries())
    for (const clip of layer.clips) {
      const seconds = secondsOf(clip.file)
      if (seconds === undefined) add({ tone: 'warning', title: `${clip.file} is not in this browser`, detail: layer.name, layer: i, step: clip.step })
      else if ((clip.offset ?? 0) + clip.frames / 48000 > seconds + 0.05)
        add({ tone: 'warning', title: `${clip.file} is shorter than its clip`, detail: layer.name, layer: i, step: clip.step })
      if ((clip.join ?? 0) > (clip.offset ?? 0) + 1e-9) add({ tone: 'danger', title: 'A join needs at least as much lead-in audio', detail: `${layer.name}, ${clip.file}`, layer: i, step: clip.step })
      if (clip.step >= timing.lengthSteps) add({ tone: 'warning', title: 'A clip starts after the end of the song', detail: layer.name, layer: i })
    }

  if (compiled) {
    const bank = new SampleBank(map)
    const shifted = new Map<number, { step: number; count: number; most: number }>()
    for (const note of compiled.notes) {
      const name = note.effects?.sample ?? compiled.channels[note.channel]!.sample
      if (!name) continue
      if (!known(name)) {
        if (note.effects?.sample) add({ tone: 'danger', title: `There is no instrument named ${name}`, detail: `Bar ${barAt(timing, note.step) + 1}`, channel: note.channel, step: note.step })
        continue
      }
      try {
        const zone = bank.zone(name, note.midi, note.velocity, note.take)
        const shift = Math.abs(note.midi - zone.root)
        if (shift <= 4) continue
        const seen = shifted.get(note.channel) ?? { step: note.step, count: 0, most: 0 }
        shifted.set(note.channel, { ...seen, count: seen.count + 1, most: Math.max(seen.most, shift) })
      } catch (e) {
        add({ tone: 'danger', title: e instanceof Error ? e.message : String(e), channel: note.channel, step: note.step })
      }
    }
    for (const [channel, { step, count, most }] of shifted)
      add({
        ...{ tone: 'warning', channel, step },
        title: `${count} ${count === 1 ? 'note is' : 'notes are'} far from a recorded pitch`,
        detail: `${channelLabel(song.channels[channel], channel)}, up to ${most} semitones`,
      })
    if (options.durations) {
      const all = compiled.notes.filter((n) => {
        const name = n.effects?.sample ?? compiled.channels[n.channel]!.sample
        return name && known(name)
      })
      const files = new Map<string, number | undefined>()
      const measured = all.filter((n) => {
        const { file } = bank.zone(n.effects?.sample ?? compiled.channels[n.channel]!.sample!, n.midi, n.velocity, n.take)
        if (!files.has(file)) files.set(file, secondsOf(file))
        return files.get(file) !== undefined
      })
      const short = new Map<number, { step: number; count: number; most: number }>()
      try {
        for (const w of durationWarnings({ ...compiled, notes: measured }, map, (f) => files.get(f)!)) {
          if (w.shortfall < 0.05) continue
          const seen = short.get(w.channel) ?? { step: w.step, count: 0, most: 0 }
          short.set(w.channel, { ...seen, count: seen.count + 1, most: Math.max(seen.most, w.shortfall) })
        }
      } catch {
        // The zone errors above already name the cause.
      }
      for (const [channel, { step, count, most }] of short)
        add({
          ...{ tone: 'warning', channel, step },
          title: `${count} ${count === 1 ? 'note outlasts its sample' : 'notes outlast their samples'}`,
          detail: `${channelLabel(song.channels[channel], channel)}, by up to ${most.toFixed(1)} s`,
        })
    }
  }
  for (const [name, pattern] of Object.entries(song.patterns))
    if (pattern.notes.some((n) => Number.isNaN(safeMidi(n[1])))) add({ tone: 'danger', title: `Pattern ${name} has a note that is not a pitch` })
  const rank = { danger: 0, warning: 1, info: 2 }
  return problems.sort((a, b) => rank[a.tone] - rank[b.tone])
}
