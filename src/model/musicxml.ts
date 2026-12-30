// The written score as MusicXML 4.0, for notation programs, and guitar parts as plain text tabs.
import { openNames } from './frets'
import { kitOf, padName } from './kit'
import { barsOf, barTicks, dynamicsOf, Q, signatureAt, type BarInfo, type Head, type NoteEvent, type PartScore, type Signatures, type StaffKind, type VoiceBar } from './notation'
import { channelLabel, lookOf, soundName, type Doc } from './song'

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const TYPES = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd', '64': '64th' } as const
const CLEFS = { treble: ['G', 2], bass: ['F', 4], alto: ['C', 3], tenor: ['C', 4], percussion: ['percussion', 0] } as const
const SIGNS: Record<string, string> = { '#': 'sharp', b: 'flat', n: 'natural', '##': 'double-sharp', bb: 'flat-flat' }
/** General MIDI programs, so a notation program plays something close. */
const PROGRAMS: [RegExp, number][] = [
  [/grand|upright/i, 1], [/nylon/i, 25], [/mute/i, 29], [/riff|lead|distant/i, 31], [/harmonic/i, 32], [/clean|picked|guitar/i, 28], [/spicc|short/i, 46],
  [/violin/i, 41], [/viola/i, 42], [/cell/i, 43], [/bass/i, 44], [/harp$/i, 47], [/timpani/i, 48], [/flute/i, 74], [/horn/i, 61],
]

const pitchOf = (h: Head) => `<pitch><step>${h.letter}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${h.octave}</octave></pitch>`
const HEADS = { x: 'x', circle: 'circle-x', diamond: 'diamond', triangle: 'triangle' } as const

interface VoiceOptions {
  voice: number
  staff: number
  part: PartScore
  partId: string
  onTab: boolean
}

function noteXml(event: NoteEvent, head: Head | null, order: number, grace: boolean, options: VoiceOptions & { tuplet?: 'start' | 'stop' | undefined }) {
  const { voice, staff, part, onTab, tuplet } = options
  const drum = part.kind === 'drums'
  const out: string[] = ['<note>']
  if (grace) out.push('<grace slash="yes"/>')
  if (order > 0) out.push('<chord/>')
  if (!head) out.push(event.whole ? '<rest measure="yes"/>' : '<rest/>')
  else if (drum) out.push(`<unpitched><display-step>${head.letter}</display-step><display-octave>${head.octave}</display-octave></unpitched>`)
  else out.push(pitchOf(head))
  if (!grace) out.push(`<duration>${Math.round(event.ticks)}</duration>`)
  if (head?.from && !grace) out.push('<tie type="stop"/>')
  if (head?.to && !grace) out.push('<tie type="start"/>')
  if (head?.pad !== undefined) out.push(`<instrument id="${options.partId}-D${head.pad}"/>`)
  out.push(`<voice>${voice}</voice>`)
  if (!event.whole) out.push(`<type>${grace ? 'eighth' : TYPES[event.value]}</type>`)
  if (event.dots && !grace) out.push('<dot/>')
  if (head?.sign && !onTab) out.push(`<accidental>${SIGNS[head.sign]}</accidental>`)
  if (event.tuplet !== undefined && !grace) out.push('<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>')
  if (head?.shape) out.push(`<notehead>${HEADS[head.shape]}</notehead>`)
  out.push(`<staff>${staff}</staff>`)
  const marks: string[] = []
  if (head?.from && !grace) marks.push('<tied type="stop"/>')
  if (head?.to && !grace) marks.push('<tied type="start"/>')
  if (tuplet && order === 0) marks.push(`<tuplet type="${tuplet}"/>`)
  if (onTab && head?.fret) marks.push(`<technical><string>${head.fret.string}</string><fret>${head.fret.fret + part.capo}</fret></technical>`)
  if (marks.length) out.push(`<notations>${marks.join('')}</notations>`)
  out.push('</note>')
  return out.join('')
}
function voiceXml(voice: VoiceBar, options: VoiceOptions) {
  return voice.events
    .map((event, i) => {
      const heads = options.onTab ? event.heads.filter((h) => h.fret) : event.heads
      const same = (e: NoteEvent | undefined) => e?.tuplet !== undefined && e.tuplet === event.tuplet
      const tuplet = event.tuplet === undefined ? undefined : !same(voice.events[i - 1]) ? 'start' : !same(voice.events[i + 1]) ? 'stop' : undefined
      const grace = event.grace.map((h) => noteXml(event, h, 0, true, options)).join('')
      return grace + (heads.length ? heads.map((h, order) => noteXml(event, h, order, false, { ...options, tuplet })).join('') : noteXml(event, null, 0, false, { ...options, tuplet }))
    })
    .join('')
}

/** The score screen abbreviates tempo changes. Export the actual tempo map once,
 * on the first part, using offsets so a change inside a bar never moves a voice. */
function tempoDirections(song: Doc['song'], bars: readonly BarInfo[]) {
  const directions = bars.map((): string[] => [])
  let bar = 0
  const add = (step: number, bpm: number, visible: boolean) => {
    while (bar < bars.length && step >= bars[bar]!.end) bar++
    const measure = bars[bar]
    if (!measure) return
    const at = ((step - measure.start) * Q) / song.stepsPerBeat
    const offset = at ? `<offset sound="yes">${at}</offset>` : ''
    const mark = Math.round(bpm * 100) / 100
    directions[bar]!.push(visible
      ? `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${mark}</per-minute></metronome></direction-type>${offset}<staff>1</staff><sound tempo="${bpm}"/></direction>`
      : `<sound tempo="${bpm}">${offset}</sound>`)
  }
  let last = 0
  let before = song.bpm
  if (song.tempo?.[0]?.[0] !== 0) add(0, before, true)
  for (const [step, bpm, curve] of song.tempo ?? []) {
    // Like the MIDI writer, approximate ramps once per quarter note. Only
    // their authored endpoints need a visible metronome.
    if (curve === 'linear')
      for (let at = last + song.stepsPerBeat; at < step; at += song.stepsPerBeat)
        add(at, before + ((bpm - before) * (at - last)) / (step - last), false)
    add(step, bpm, true)
    last = step
    before = bpm
  }
  return directions
}

function partName(doc: Pick<Doc, 'song'>, part: PartScore) {
  const source = doc.song.channels[part.channel]!
  const sample = source.sample ?? source.patch
  const twin = doc.song.channels.some((c, n) => n !== part.channel && (c.sample ?? c.patch) === sample)
  return twin || lookOf(source).label ? channelLabel(source, part.channel) : soundName(sample)
}

export function writeMusicXml(doc: Pick<Doc, 'title' | 'song'> & Partial<Pick<Doc, 'instruments' | 'kits'>>, parts: readonly PartScore[], signature: Signatures): string {
  const bars = barsOf(doc.song)
  const tempos = tempoDirections(doc.song, bars)
  const list = parts.map((p, i) => {
    const id = `P${i + 1}`
    const source = doc.song.channels[p.channel]!
    const label = escape(partName(doc, p))
    const title = `<score-part id="${id}"><part-name>${label}</part-name>`
    if (p.kind === 'drums') {
      const pads = kitOf({ instruments: doc.instruments ?? {}, kits: doc.kits }, source.sample)
      const keys = new Set<number>()
      for (const bar of p.bars) for (const stave of bar) for (const voice of stave.voices)
        for (const event of voice.events) for (const head of [...event.heads, ...event.grace])
          if (head.pad !== undefined) keys.add(head.pad)
      const instruments = [...keys].map((key) => `<score-instrument id="${id}-D${key}"><instrument-name>${pads ? escape(padName(pads, key)) : label}</instrument-name></score-instrument>`)
      // MusicXML counts MIDI percussion keys from one, unlike the MIDI file.
      const midi = [...keys].map((key) => `<midi-instrument id="${id}-D${key}"><midi-channel>10</midi-channel><midi-unpitched>${key + 1}</midi-unpitched></midi-instrument>`)
      return title + instruments.join('') + midi.join('') + '</score-part>'
    }
    const program = p.kind === 'bassGuitar' ? 35 : (PROGRAMS.find(([test]) => test.test(source.sample ?? ''))?.[1] ?? 1)
    const channel = (i % 15) + 1 + Number(i % 15 >= 9)
    return title + `<score-instrument id="${id}-I1"><instrument-name>${label}</instrument-name></score-instrument><midi-instrument id="${id}-I1"><midi-channel>${channel}</midi-channel><midi-program>${program}</midi-program></midi-instrument></score-part>`
  })
  const body = parts.map((part, i) => {
    const notation = part.tab !== 'only'
    const staves = [...(notation ? part.staves : []), ...(part.tuning ? ['tab' as const] : [])]
    const marks = dynamicsOf(doc.song, part.channel)
    const measures = bars.map((bar, b) => {
      const out: string[] = [`<measure number="${b + 1}">`]
      const key = signatureAt(signature, b)
      const newKey = b === 0 || key !== signatureAt(signature, b - 1)
      if (newKey || bar.newMetre) {
        out.push('<attributes>')
        if (b === 0) out.push(`<divisions>${Q}</divisions>`)
        if (newKey) out.push(`<key><fifths>${key}</fifths></key>`)
        if (bar.newMetre) out.push(`<time><beats>${bar.metre.beats}</beats><beat-type>${bar.metre.unit}</beat-type></time>`)
        if (b === 0) {
          if (staves.length > 1) out.push(`<staves>${staves.length}</staves>`)
          staves.forEach((stave, s) => {
            if (stave === 'tab') out.push(`<clef number="${s + 1}"><sign>TAB</sign></clef>`)
            else {
              const [sign, line] = CLEFS[stave.clef]
              out.push(`<clef number="${s + 1}"><sign>${sign}</sign>${line ? `<line>${line}</line>` : ''}${stave.octave ? '<clef-octave-change>-1</clef-octave-change>' : ''}</clef>`)
            }
          })
          if (part.tuning) {
            const { strings } = part.tuning
            const lines = strings.map((_, n) => {
              // Lines count from the bottom.
              const midi = strings[strings.length - 1 - n]!
              const [, letter, sharp, octave] = /^([A-G])(#?)(-?\d+)$/.exec(NAMES[midi % 12]! + (Math.floor(midi / 12) - 1))!
              return `<staff-tuning line="${n + 1}"><tuning-step>${letter}</tuning-step>${sharp ? '<tuning-alter>1</tuning-alter>' : ''}<tuning-octave>${octave}</tuning-octave></staff-tuning>`
            })
            out.push(`<staff-details number="${staves.length}"><staff-lines>${strings.length}</staff-lines>${lines.join('')}${part.capo ? `<capo>${part.capo}</capo>` : ''}</staff-details>`)
          }
        }
        out.push('</attributes>')
      }
      if (i === 0 && bar.section) out.push(`<direction placement="above"><direction-type><rehearsal>${escape(bar.section)}</rehearsal></direction-type><staff>1</staff></direction>`)
      if (i === 0) out.push(...tempos[b]!)
      const mark = marks.get(b)
      if (mark) out.push(`<direction placement="below"><direction-type><dynamics><${mark}/></dynamics></direction-type><staff>1</staff></direction>`)
      const back = `<backup><duration>${barTicks(bar.metre)}</duration></backup>`
      const voices: string[] = []
      if (notation) part.bars[b]!.forEach((stave, s) => stave.voices.forEach((voice, v) => voices.push(voiceXml(voice, { partId: `P${i + 1}`, voice: s * 4 + v + 1, staff: s + 1, part, onTab: false }))))
      if (part.tuning) part.bars[b]!.forEach((stave, s) => stave.voices.forEach((voice, v) => voices.push(voiceXml(voice, { partId: `P${i + 1}`, voice: 20 + s * 4 + v + 1, staff: staves.length, part, onTab: true }))))
      out.push(voices.join(back), '</measure>')
      return out.join('')
    })
    return `<part id="P${i + 1}">\n${measures.join('\n')}\n</part>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
<work><work-title>${escape(doc.title)}</work-title></work>
<identification><encoding><software>Soundplan Composer</software></encoding></identification>
<part-list>${list.join('')}</part-list>
${body.join('\n')}
</score-partwise>
`
}
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
/** Whether a kind of stave can carry a tab. */
export const canTab = (kind: StaffKind) => kind !== 'drums'

/** A part as the text tab people paste into messages. Columns are not to scale, but every attack is in order. */
export function writeTextTab(doc: Pick<Doc, 'title' | 'song'>, part: PartScore, width = 76): string {
  if (!part.tuning) throw Error('This part has no tab')
  const names = openNames(part.tuning)
  const pad = Math.max(...names.map((n) => n.length))
  const rows = names.length
  const bars = barsOf(doc.song)
  const blocks = part.bars.map((staves, b) => {
    const attacks = staves.flatMap((s) => s.voices).flatMap((v) => v.events).flatMap((e) => [
      ...e.grace.map((head) => ({ at: e.at, grace: true, head })),
      ...e.heads.map((head) => ({ at: e.at, grace: false, head })),
    ])
    attacks.sort((a, b) => a.at - b.at || Number(b.grace) - Number(a.grace) || a.head.start - b.head.start)
    const columns: { at: number; grace: boolean; cells: string[] }[] = []
    for (const { at, grace, head } of attacks) {
      if (head.from || !head.fret) continue
      // A chord shares a column. A grace note or a second attack on the
      // same string needs its own, even when both snap to the same tick.
      const row = head.fret.string - 1
      let column = columns.at(-1)
      if (!column || column.at !== at || grace || column.grace || column.cells[row]) {
        column = { at, grace, cells: Array.from({ length: rows }, () => '') }
        columns.push(column)
      }
      column.cells[row] = grace ? `(${head.fret.fret})` : String(head.fret.fret)
    }
    const lines = Array.from({ length: rows }, () => '-')
    columns.forEach(({ at, cells }, i) => {
      const wide = Math.max(...cells.map((c) => c.length))
      // Longer notes leave more room, a dash to a sixteenth.
      const next = columns[i + 1]?.at ?? barTicks(bars[b]!.metre)
      const gap = Math.max(1, Math.min(8, Math.round(((next - at) * 4) / Q)))
      lines.forEach((_, r) => (lines[r] += cells[r]!.padEnd(wide, '-') + '-'.repeat(gap)))
    })
    if (!columns.length) lines.forEach((_, r) => (lines[r] += '-----'))
    return lines
  })
  const out = [doc.title, `${partName(doc, part)}, ${part.tuning.label}${part.capo ? `, capo ${part.capo}` : ''}`, '']
  let lines: string[] = []
  const flush = () => {
    if (lines.length) out.push(...lines.map((l, r) => names[r]!.padEnd(pad) + '|' + l), '')
    lines = []
  }
  for (const block of blocks) {
    if (lines.length && lines[0]!.length + block[0]!.length > width) flush()
    lines = block.map((l, r) => (lines[r] ?? '') + l + '|')
  }
  flush()
  return out.join('\n')
}
