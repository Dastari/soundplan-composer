// What the song plays, written down as a musician would read it.
import { readdirSync, readFileSync } from 'node:fs'
import type { SongSource } from 'soundplan'
import { describe, expect, it } from 'vitest'
import { fingering, tuningOf } from '../src/model/frets'
import { writeMusicXml, writeTextTab } from '../src/model/musicxml'
import { barsOf, barTicks, guessSignature, partScore, signatureAt, signatureOf, signaturesOf, spell, type StaffChoice, type VoiceBar } from '../src/model/notation'
import { blankSong, placedNotes } from '../src/model/song'

type Row = [step: number, note: string, length: number, velocity?: number, fx?: object]
/** Twelve steps to a beat unless told otherwise. */
const song = (rows: Row[], options: { bars?: number; per?: number; more?: object; sample?: string } = {}) => {
  const { bars = 1, per = 12, more = {}, sample = 'flute' } = options
  const beats = (more as { beatsPerBar?: number }).beatsPerBar ?? 4
  return {
    ...blankSong(),
    ...{ stepsPerBeat: per, loopBars: bars, ...more },
    patterns: { a: { steps: bars * beats * per, notes: rows } },
    channels: [{ sample, patch: 'flute', vol: 1, pan: 0, patterns: ['a'] }],
  } as unknown as SongSource
}
const score = (s: SongSource, choice: StaffChoice = {}, signature = 0) => partScore({ song: s, instruments: {} }, 0, { signature, choice })
const show = (voice: VoiceBar) =>
  voice.events
    .map((e) => (e.whole ? 'bar rest' : `${e.value}${'.'.repeat(e.dots)}${e.tuplet === undefined ? '' : '³'}${e.heads.length ? ' ' + e.heads.map((h) => `${h.from ? '~' : ''}${h.letter}${h.sign ?? ''}${h.octave}`).join('+') : ' r'}`))
    .join(', ')
const line = (rows: Row[], options?: Parameters<typeof song>[1], choice?: StaffChoice, bar = 0) => score(song(rows, options), choice).bars[bar]![0]!.voices.map(show)

describe('rhythm', () => {
  it.each<[string, Row[], string]>([
    ['plain values', [[0, 'C5', 12], [12, 'D5', 6], [18, 'E5', 6], [24, 'F5', 24]], 'q C5, 8 D5, 8 E5, h F5'],
    ['dots and sixteenths', [[0, 'C5', 9], [9, 'D5', 3], [12, 'E5', 36]], '8. C5, 16 D5, h. E5'],
    ['a syncopation inside half a bar', [[0, 'C5', 6], [6, 'D5', 12], [18, 'E5', 6]], '8 C5, q D5, 8 E5, h r'],
    ['a tie across the middle of the bar', [[0, 'C5', 18], [18, 'D5', 12], [30, 'E5', 18]], 'q. C5, 8 D5, 8 ~D5, q. E5'],
    ['triplets', [[0, 'C5', 4], [4, 'D5', 4], [8, 'E5', 4], [12, 'F5', 36]], '8³ C5, 8³ D5, 8³ E5, h. F5'],
    ['a long and a short triplet', [[0, 'C5', 8], [8, 'D5', 4], [12, 'E5', 36]], 'q³ C5, 8³ D5, h. E5'],
    ['quarter triplets', [[0, 'C5', 8], [8, 'D5', 8], [16, 'E5', 8], [24, 'F5', 24]], 'q³ C5, q³ D5, q³ E5, h F5'],
    ['rests on the beat', [[12, 'C5', 12]], 'q r, q C5, h r'],
    ['short gaps as phrasing', [[0, 'C5', 10], [12, 'D5', 11], [24, 'E5', 22]], 'q C5, q D5, h E5'],
    ['a chord', [[0, 'C5', 48], [0, 'E5', 48], [0, 'G5', 48]], 'w G5+E5+C5'],
    ['nothing', [], 'bar rest'],
  ])('%s', (_, rows, want) => expect(line(rows)).toEqual([want]))

  it('reads a loose performance on the nearest beat', () => {
    const rows: Row[] = [[1, 'C5', 40], [50, 'D5', 40], [97, 'E5', 20], [119, 'F5', 22], [146, 'G5', 44]]
    expect(line(rows, { per: 48 })).toEqual(['q C5, q D5, 8 E5, 8 F5, q G5'])
  })
  it('keeps repeated strokes across a beat or bar line when choosing the grid automatically', () => {
    const s = song([[87, 'E2', 5], [97, 'E2', 11], [375, 'E2', 5], [385, 'E2', 11]], { per: 96, bars: 2, sample: 'riff' })
    const part = score(s)
    expect(writeTextTab({ title: 'Fast', song: s }, part).match(/0/g)).toHaveLength(4)
    for (const bar of part.bars) for (const voice of bar[0]!.voices)
      expect(voice.events.reduce((n, e) => n + e.ticks, 0)).toBe(192)
    const coarse = partScore({ song: s, instruments: {} }, 0, { signature: 0, choice: {}, finest: 16 })
    expect(writeTextTab({ title: 'Fast', song: s }, coarse).match(/0/g)).toHaveLength(2)
  })
  it('still groups a loose chord of different pitches', () => {
    const part = score(song([[87, 'E2', 24], [97, 'B2', 24]], { per: 96 }))
    expect(part.bars[0]![0]!.voices[0]!.events.find((e) => e.heads.length)?.heads).toHaveLength(2)
  })
  it('groups 6/8 in threes', () => {
    const rows: Row[] = [[0, 'C5', 6], [6, 'D5', 6], [12, 'E5', 6], [18, 'F5', 18]]
    expect(line(rows, { more: { meter: [[0, 6, 8]] } })).toEqual(['8 C5, 8 D5, 8 E5, q. F5'])
  })
  it('ties a note over the bar line', () => {
    const s = song([[36, 'C5', 24]], { bars: 2 })
    const part = score(s)
    expect(part.bars.map((b) => show(b[0]!.voices[0]!))).toEqual(['h r, q r, q C5', 'q ~C5, q r, h r'])
    expect(part.bars[0]![0]!.voices[0]!.events.at(-1)!.heads[0]!.to).toBe(true)
  })
  it('does not open a tie when the downbeat takes the place of a short overlap', () => {
    const s = song([[36, 'E3', 15], [48, 'G3', 3], [51, 'A3', 9]], { bars: 2, sample: 'riff' })
    const part = score(s)
    const xml = writeMusicXml({ title: 'Overlapping strokes', song: s }, [part], 0)
    expect(xml).not.toContain('<tie')
    expect(writeTextTab({ title: 'Riff', song: s }, part).match(/\d+/g)).toHaveLength(3)
  })
  it('does not revive an earlier note clipped by another attack before the bar line', () => {
    const part = score(song([[72, 'E4', 30], [93, 'F4', 3], [102, 'G4', 6]], { bars: 2, per: 24 }))
    expect(part.bars[1]![0]!.voices.flatMap((voice) => voice.events.flatMap((e) => e.heads.map((h) => h.letter)))).toEqual(['G'])
  })
  it('keeps a piano tie on its first stave even if the next chord moves the hand split', () => {
    const part = score(song([[36, 'B3', 24], [36, 'C4', 12], [60, 'G5', 12]], { sample: 'grand', bars: 2 }), { staff: 'grand' })
    const held = (bar: number) => part.bars[bar]!.map((staff) =>
      staff.voices.flatMap((v) => v.events).flatMap((e) => e.heads).filter((h) => h.letter === 'B').map((h) => [h.from, h.to]))
    expect(held(0)).toEqual([[[false, true]], []])
    expect(held(1)).toEqual([[[true, false]], []])
  })
  it('puts grace notes in front of the note they lean on', () => {
    const part = score(song([[10, 'B4', 2, 0.6, { grace: 1 }], [12, 'C5', 12]]))
    expect(part.bars[0]![0]!.voices[0]!.events[1]!.grace.map((h) => h.letter)).toEqual(['B'])
  })
})

describe('voices', () => {
  it('keeps a bass note under a moving tune', () => {
    expect(line([[0, 'C5', 12], [12, 'D5', 12], [24, 'E5', 12], [36, 'F5', 12], [0, 'C4', 48]])).toEqual(['q C5, q D5, q E5, q F5', 'w C4'])
  })
  it('writes a ringing arpeggio in one voice', () => {
    const rows: Row[] = [[0, 'C5', 48], [6, 'E5', 42], [12, 'G5', 36], [18, 'C6', 30]]
    expect(line(rows)[0]).toContain('E5')
    expect(line(rows).length).toBeLessThanOrEqual(2)
  })
  it('divides a piano between two staves', () => {
    const part = score(song([[0, 'C5', 48], [0, 'E5', 48], [0, 'C3', 48], [0, 'G3', 48]], { sample: 'grand' }))
    expect(part.staves.map((s) => s.clef)).toEqual(['treble', 'bass'])
    expect(part.bars[0]!.map((s) => show(s.voices[0]!))).toEqual(['w E5+C5', 'w G3+C3'])
  })
  it('gives the feet of a drum kit their own voice', () => {
    const rows: Row[] = [0, 6, 12, 18, 24, 30, 36, 42].map((step) => [step, 'F#2', 3])
    rows.push([0, 'C2', 3], [24, 'C2', 3], [12, 'D2', 3], [36, 'D2', 3])
    const part = partScore({ song: song(rows, { sample: 'drumKit' }), instruments: {} }, 0, { signature: 0, choice: {} })
    expect(part.kind).toBe('drums')
    expect(part.bars[0]![0]!.voices).toHaveLength(2)
    expect(part.bars[0]![0]!.voices[1]!.events.filter((e) => e.heads.length)).toHaveLength(2)
  })
})

describe('spelling', () => {
  it.each([
    [68, signatureOf(9, true), 'G1'], [68, signatureOf(3, false), 'A-1'], [70, signatureOf(5, false), 'B-1'], [66, signatureOf(7, false), 'F1'],
    [61, signatureOf(2, true), 'C1'], [60, 0, 'C0'], [71, 0, 'B0'], [59, -6, 'C-1'],
  ])('%i in %i sharps is %s', (midi, signature, want) => {
    const { letter, alter } = spell(midi, signature)
    expect(letter + alter).toBe(want)
  })
  it('keeps the octave of a C flat', () => expect(spell(59, -6).octave).toBe(4))
  it('prints an accidental once in a bar, and takes it back', () => {
    expect(line([[0, 'F#5', 12], [12, 'F#5', 12], [24, 'F5', 12], [36, 'F5', 12]])).toEqual(['q F#5, q F5, q Fn5, q F5'])
  })
  it('finds the key of a tune', () => {
    const scale = ['D4', 'E4', 'F#4', 'G4', 'A4', 'B4', 'C#5', 'D5']
    expect(guessSignature(song(scale.map((n, i) => [i * 6, n, 6])))).toBe(2)
  })
})

describe('frets', () => {
  const place = (rows: Row[], tuning = 'standard', capo = 0) => {
    const notes = placedNotes(song(rows), 0)
    const map = fingering(notes, tuningOf(tuning), capo, 12)
    return notes.map((n) => map.get(n)).map((f) => (f ? `${f.string}:${f.fret}` : '-'))
  }
  it('holds an open E chord', () => {
    const chord: Row[] = ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'].map((n) => [0, n, 48])
    expect(place(chord)).toEqual(['1:0', '2:0', '3:1', '4:2', '5:2', '6:0'])
  })
  it('holds a barre chord in one position', () => {
    const chord: Row[] = ['G2', 'D3', 'G3', 'B3', 'D4', 'G4'].map((n) => [0, n, 48])
    expect(place(chord)).toEqual(['1:3', '2:3', '3:4', '4:5', '5:5', '6:3'])
  })
  it('counts from the capo', () => expect(place([[0, 'F#2', 12]], 'standard', 2)).toEqual(['6:0']))
  it('leaves out what is below the lowest string', () => {
    expect(place([[0, 'C2', 12]])).toEqual(['-'])
    expect(place([[0, 'C2', 12]], 'dropC')).toEqual(['6:0'])
  })
  it('plays a riff the same way each time round, within reach of one hand', () => {
    const riff = ['G#4', 'B4', 'C#5', 'B4', 'G#4', 'F#4']
    const run = place([0, 1, 2].flatMap((round) => riff.map((n, i): Row => [(round * 6 + i) * 2, n, 2])))
    expect(new Set([0, 1, 2].map((round) => run.slice(round * 6, round * 6 + 6).join())).size).toBe(1)
    const frets = run.map((p) => Number(p.split(':')[1])).filter(Boolean)
    expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(5)
  })
})

describe('every demo', () => {
  const ids = readdirSync('public/demos').filter((f) => f.endsWith('.json') && f !== 'index.json')
  const demos = ids.map((f) => [f, (JSON.parse(readFileSync('public/demos/' + f, 'utf8')) as { song: SongSource }).song] as const).filter(([, s]) => s)
  it('fills every bar of every voice exactly, with every note in it', () => {
    let slowest = 0
    for (const [file, s] of demos) {
      const bars = barsOf(s)
      const signature = guessSignature(s)
      s.channels.forEach((_, c) => {
        const from = performance.now()
        const part = partScore({ song: s, instruments: {} }, c, { signature, choice: {} })
        slowest = Math.max(slowest, performance.now() - from)
        const written = new Set<string>()
        const ties = new Set<string>()
        let barStart = 0
        const heads: [step: number, midi: number][] = []
        part.bars.forEach((staves, b) => {
          for (const [staff, stave] of staves.entries())
            for (const voice of stave.voices) {
              let at = 0
              for (const e of voice.events) {
                if (Math.abs(e.at - at) > 0.02) throw Error(`${file} channel ${c} bar ${b}: gap at ${at}`)
                at += e.ticks
                for (const h of [...e.heads, ...e.grace]) {
                  const id = `${staff} ${h.key} ${h.midi}`
                  if (h.from && !ties.delete(`${id} ${barStart + e.at}`)) throw Error(`${file} channel ${c} bar ${b} unmatched tie to ${id}`)
                  if (h.to) ties.add(`${id} ${barStart + at}`)
                  written.add(h.key)
                  heads.push([bars[b]!.start + (e.at / 48) * s.stepsPerBeat, h.midi])
                }
              }
              if (Math.abs(at - barTicks(bars[b]!.metre)) > 0.02) throw Error(`${file} channel ${c} bar ${b}: ${at} of ${barTicks(bars[b]!.metre)}`)
            }
          barStart += barTicks(bars[b]!.metre)
        })
        expect([...ties], `${file} channel ${c} open ties`).toEqual([])
        const missing = placedNotes(s, c).filter((n) => n.start < bars.at(-1)!.end && !written.has(n.key) && !heads.some(([step, midi]) => midi === n.midi && Math.abs(step - n.start) <= s.stepsPerBeat / 3))
        // Two notes of one pitch that land on one place of the grid are one note on paper.
        expect(missing.length, `${file} channel ${c}`).toBe(0)
      })
    }
    expect(slowest).toBeLessThan(4000)
  }, 60_000)
})

describe('files', () => {
  const guitar = song([[0, 'E2', 12], [12, 'G2', 12], [24, 'A2', 24], [48, 'E2', 48], [48, 'B2', 48], [48, 'E3', 48]], { bars: 2, sample: 'riff' })
  const part = score(guitar, {}, 1)
  it('writes a small tempo change at bar 23 with full playback precision and a short mark', () => {
    const bpm = 98.46153846153847
    const s = song([], { bars: 24, per: 96, more: { bpm: 110, tempo: [[0, 100], [8448, bpm]] } })
    const xml = writeMusicXml({ title: 'Change', song: s }, [score(s)], 0)
    const measures = xml.match(/<measure .*?<\/measure>/g)!
    expect(xml.match(/<sound tempo=/g)).toHaveLength(2)
    expect(measures[0]).toContain('<sound tempo="100"/>')
    expect(measures[22]).toContain('<per-minute>98.46</per-minute>')
    expect(measures[22]).toContain(`<sound tempo="${bpm}"/>`)
    expect(measures[22]).not.toContain('<offset')
  })
  it('offsets mid-bar changes without advancing the voices or repeating them on every part', () => {
    const base = song([[0, 'C4', 96], [384, 'G4', 96]], { bars: 2, per: 96, more: { meter: [[0, 4, 4], [1, 6, 8]] } })
    const source = { ...base, channels: [base.channels[0]!, base.channels[0]!] }
    const exportSong = (s: SongSource) => writeMusicXml({ title: 'Offset', song: s },
      [score(s), partScore({ song: s, instruments: {} }, 1, { signature: 0, choice: {} })], 0)
    const xml = exportSong({ ...source, tempo: [[385, 101.25], [480, 102]] })
    expect(xml.match(/<sound tempo=/g)).toHaveLength(3)
    expect(xml).toContain('<sound tempo="100"/>')
    expect(xml).toContain('<offset sound="yes">0.5</offset><staff>1</staff><sound tempo="101.25"/>')
    expect(xml).toContain('<offset sound="yes">48</offset><staff>1</staff><sound tempo="102"/>')
    const withoutTempo = (score: string) => score.replace(/<direction placement="above">.*?<\/direction>/g, '')
    expect(withoutTempo(xml)).toBe(withoutTempo(exportSong(source)))
  })
  it('samples a tempo ramp for playback without printing its intermediate values', () => {
    const s = song([], { more: { tempo: [[24, 140, 'linear']] } })
    const xml = writeMusicXml({ title: 'Ramp', song: s }, [score(s)], 0)
    expect(xml.match(/<metronome>/g)).toHaveLength(2)
    expect(xml).toContain('<sound tempo="120"><offset sound="yes">48</offset></sound>')
    expect(xml).toContain('<offset sound="yes">96</offset><staff>1</staff><sound tempo="140"/>')
  })
  it('writes MusicXML with a stave, a tab and its tuning', () => {
    const xml = writeMusicXml({ title: 'Riff & <roll>', song: guitar }, [part], 1)
    expect(xml).toContain('<work-title>Riff &amp; &lt;roll&gt;</work-title>')
    expect(xml.match(/<measure /g)).toHaveLength(2)
    expect(xml).toContain('<sign>TAB</sign>')
    expect(xml.match(/<staff-tuning /g)).toHaveLength(6)
    expect(xml).toContain('<string>6</string><fret>3</fret>')
    // Every open tag is closed, in order.
    const open: string[] = []
    for (const [, close, tag, self] of xml.replace(/<[?!][^>]*>/g, '').matchAll(/<(\/?)([\w-]+)[^>]*?(\/?)>/g)) {
      if (self) continue
      if (close) expect(open.pop()).toBe(tag)
      else open.push(tag!)
    }
    expect(open).toEqual([])
  })
  it('retains the kit pad for every MusicXML drum stroke, including repeats', () => {
    const s = song([[0, 'C2', 3], [0, 'F#2', 3], [12, 'D2', 3], [375, 'C2', 4], [385, 'C2', 4]], { sample: 'drumKit', per: 96, bars: 2 })
    const xml = writeMusicXml({ title: 'Kit', song: s }, [score(s)], 0)
    expect(xml.match(/<midi-channel>10<\/midi-channel>/g)).toHaveLength(3)
    expect(xml.match(/<instrument id="P1-D36"\/>/g)).toHaveLength(3)
    for (const [key, label] of [[36, 'Kick'], [38, 'Snare'], [42, 'Closed hat']] as const) {
      expect(xml).toContain(`<score-instrument id="P1-D${key}"><instrument-name>${label}</instrument-name>`)
      expect(xml).toContain(`<midi-instrument id="P1-D${key}"><midi-channel>10</midi-channel><midi-unpitched>${key + 1}</midi-unpitched>`)
      expect(xml).toContain(`<instrument id="P1-D${key}"/>`)
    }
  })
  it('distinguishes a pitched kick from the same note in a custom kit', () => {
    const s = song([[0, 'C4', 12]], { sample: 'kick' })
    const xml = writeMusicXml({ title: 'Kick', song: s }, [score(s)], 0)
    expect(xml).toContain('<instrument id="P1-D36"/>')
    const doc = { title: 'Kit', song: s, kits: { kick: { 60: 'Pop & click' } }, instruments: { kick: { attack: 0, release: 0.1, zones: [] } } }
    const custom = writeMusicXml(doc, [partScore(doc, 0, { signature: 0, choice: {} })], 0)
    expect(custom).toContain('<score-instrument id="P1-D60"><instrument-name>Pop &amp; click</instrument-name>')
    expect(custom).toContain('<instrument id="P1-D60"/>')
  })
  it('distinguishes two parts of the same instrument in the score and tab', () => {
    const s = { ...guitar, channels: [guitar.channels[0]!, { ...guitar.channels[0]!, label: 'Lead & rhythm' }] }
    const second = partScore({ song: s, instruments: {} }, 1, { signature: 1, choice: {} })
    const doc = { title: 'Duet', song: s }
    const xml = writeMusicXml(doc, [part, second], 1)
    expect(xml).toContain('<part-name>Riff 1</part-name>')
    expect(xml).toContain('<part-name>Lead &amp; rhythm</part-name>')
    expect(writeTextTab(doc, second)).toContain('Lead & rhythm, Standard')
  })
  it('writes consecutive frets in attack order even when they snap to the same time', () => {
    const s = song([[87, 'E2', 6], [97, 'G2', 6]], { sample: 'riff', per: 96 })
    const part = score(s)
    expect(part.bars[0]![0]!.voices[0]!.events.find((e) => e.heads.length)?.heads).toHaveLength(2)
    expect(writeTextTab({ title: 'Quick', song: s }, part)).toContain('E|-0-3-')
  })
  it('places grace frets before the main stroke and skips tied continuations', () => {
    const s = song([[33, 'F#2', 2, 0.7, { grace: 1 }], [36, 'G2', 24]], { sample: 'riff', bars: 2 })
    const text = writeTextTab({ title: 'Pickup', song: s }, score(s))
    expect(text).toContain('E|-(2)-3-')
    expect(text.match(/\d+/g)).toEqual(['2', '3'])
  })
  it('writes a text tab', () => {
    expect(writeTextTab({ title: 'Riff', song: guitar }, part).split('\n').slice(0, 9)).toEqual([
      'Riff', 'Riff, Standard', '', 'E|--------------------|----------|', 'B|--------------------|----------|', 'G|--------------------|----------|',
      'D|--------------------|-2--------|', 'A|-----------0--------|-2--------|', 'E|-0----3-------------|-0--------|',
    ])
  })
})

describe('a change of key', () => {
  // The same G sharp in D major, then as A flat in B flat major, then in a key that has it.
  const moved = song([[0, 'G#4', 48], [48, 'G#4', 48], [96, 'G#4', 48]], { bars: 3, more: { markers: { tonic: 2, minor: false, entryBar: 0, phraseBars: 1, exit: 'calm' }, keys: [[1, 10, false], [2, 9, false]] } })
  it('gives each bar its own signature, and spells the notes by it', () => {
    const signatures = signaturesOf(moved)
    expect(signatures).toEqual([2, -2, 3])
    expect(signaturesOf(moved)).toBe(signatures)
    expect(partScore({ song: moved, instruments: {} }, 0, { signature: signatures, choice: {} }).bars.map(([s]) => show(s!.voices[0]!))).toEqual(['w G#4', 'w Ab4', 'w G4'])
  })
  it('keeps a signature that was picked by hand until the key changes', () => {
    expect(signaturesOf(moved, 0)).toEqual([0, -2, 3])
    expect(signaturesOf(song([[0, 'C5', 12]]), 4)).toBe(4)
    expect(signatureAt(4, 9)).toBe(4)
  })
  it('hears the opening key only from the notes before the first change', () => {
    const rows: Row[] = [...[0, 2, 4, 5, 7, 9, 11, 0].map((n, i): Row => [i * 6, `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][n]!}4`, 6]), [48, 'F#4', 48], [96, 'C#4', 48]]
    expect(guessSignature(song(rows, { bars: 3, more: { keys: [[1, 6, false]] } }))).toBe(0)
  })
  it('is written into MusicXML once, where it happens', () => {
    const doc = { title: 'Keys', song: moved, instruments: {} }
    const signature = signaturesOf(moved)
    const xml = writeMusicXml(doc, [partScore(doc, 0, { signature, choice: {} })], signature)
    expect([...xml.matchAll(/<fifths>(-?\d)<\/fifths>/g)].map((m) => m[1])).toEqual(['2', '-2', '3'])
    expect([...xml.matchAll(/<time>/g)]).toHaveLength(1)
  })
})
