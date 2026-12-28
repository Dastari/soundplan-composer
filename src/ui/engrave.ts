// Draws the written score with VexFlow, one line of music at a time. Colours come from CSS, through currentColor.
import {
  Accidental, Articulation, BarlineType, Beam, Bend, Dot, Formatter, GhostNote, GraceNote, GraceNoteGroup, Renderer, Stave, StaveConnector, StaveNote, StaveTie,
  Stem, TabNote, TabSlide, TabStave, TabTie, Tremolo, Tuplet, Vibrato, Voice, type Note, type StemmableNote,
} from 'vexflow/bravura'
import { barTicks, Q, signatureAt, type BarInfo, type Clef, type Head, type NoteEvent, type PartScore, type Signatures, type Stave as WrittenStave, type VoiceBar } from '~/model/notation'

export interface ScorePart extends PartScore {
  name: string
  colour: string
  dynamics: ReadonlyMap<number, string>
  /** Detached notes, as a string section plays them. */
  short: boolean
}
interface Row {
  part: number
  stave: number | 'tab'
  /** The top line, and the space the row takes. */
  line: number
  top: number
  height: number
}
export interface Line {
  first: number
  /** The bar after the last one. */
  end: number
  widths: number[]
  left: number
  height: number
  rows: Row[]
}

/** Load the music fonts before anything is measured. */
let fonts: Promise<unknown> | undefined
export const loadFonts = () => (fonts ??= Promise.all([document.fonts.load('30pt Bravura', '\uE050'), document.fonts.load('12px Academico', 'a'), document.fonts.load('bold 12px Academico', 'a')]))

const LETTERS = 'CDEFGAB'
/** Place of the top stave line, counted in letters from C0. */
const TOP: Record<Clef, number> = { treble: 38, bass: 26, alto: 32, tenor: 30, percussion: 38 }
const placeOf = (h: Head, stave: WrittenStave) => (h.octave + stave.octave) * 7 + LETTERS.indexOf(h.letter)
const SPACE = 10
const TAB_SPACE = 13

/** How much room a bar wants, from its attacks. */
function barWidth(parts: readonly ScorePart[], bar: number, info: BarInfo): number {
  const attacks = new Map<number, number>()
  for (const part of parts)
    for (const stave of part.bars[bar] ?? [])
      for (const voice of stave.voices)
        for (const e of voice.events) {
          const extra = (e.heads.some((h) => h.sign) ? 9 : 0) + e.grace.length * 11 + (e.dots ? 4 : 0) + (part.tab !== 'off' && e.heads.some((h) => (h.fret?.fret ?? 0) > 9) ? 5 : 0)
          const at = Math.round(e.at)
          attacks.set(at, Math.max(attacks.get(at) ?? 0, extra))
        }
  const times = [...attacks.keys()].sort((a, b) => a - b)
  const total = barTicks(info.metre)
  const notes = times.reduce((sum, t, i) => sum + 15 + 17 * Math.sqrt(((times[i + 1] ?? total) - t) / (Q / 2)) + attacks.get(t)!, 0)
  return Math.max(72, notes + 22)
}
const openingWidth = (signature: number, first: boolean) => 44 + Math.abs(signature) * 9 + (first ? 28 : 0)

/** The naturals that a change of key prints first: those of the old signs that the new key does not keep. */
const naturalsAt = (from: number, to: number) => (from * to < 0 ? Math.abs(from) : Math.max(0, Math.abs(from) - Math.abs(to)))
/** Room for a change of key at a bar. */
const changeWidth = (signature: Signatures, bar: number) => {
  const [from, to] = [signatureAt(signature, Math.max(0, bar - 1)), signatureAt(signature, bar)]
  return from === to ? 0 : 14 + (naturalsAt(from, to) + Math.abs(to)) * 9
}
/** Break the score into lines that fill a width. */
export function layLines(parts: readonly ScorePart[], bars: readonly BarInfo[], signature: Signatures, width: number): Line[] {
  const wants = bars.map((bar, b) => barWidth(parts, b, bar) + (b > 0 && bar.newMetre ? 30 : 0) + changeWidth(signature, b))
  const lines: Line[] = []
  const named = width > 560
  let at = 0
  while (at < bars.length) {
    const left = at === 0 && named ? 96 : 26
    const opening = openingWidth(signatureAt(signature, at), at === 0)
    const room = width - left - 4 - opening
    let [end, used] = [at, 0]
    while (end < bars.length && (end === at || used + wants[end]! <= room)) used += wants[end++]!
    // A last line of a bar or two keeps its natural width.
    // A new key on the next line is announced at the end of this one.
    const warning = end < bars.length ? changeWidth(signature, end) : 0
    const stretch = end === bars.length && used < room * 0.7 ? 1.12 : (room - warning) / used
    const widths = wants.slice(at, end).map((w, i, all) => w * stretch + (i === 0 ? opening : 0) + (i === all.length - 1 ? warning : 0))
    lines.push({ first: at, end, widths, left, ...rowsOf(parts, bars, at, end) })
    at = end
  }
  return lines
}
function rowsOf(parts: readonly ScorePart[], bars: readonly BarInfo[], from: number, to: number) {
  const rows: Row[] = []
  // Bar numbers, section names and tempos stand over the first row.
  const marked = bars.slice(from, to).some((b) => b.section || b.bpm)
  let y = marked ? 34 : 14
  parts.forEach((part, p) => {
    if (part.tab !== 'only')
      part.staves.forEach((stave, s) => {
        let [low, high] = [Infinity, -Infinity]
        for (let b = from; b < to; b++)
          for (const voice of part.bars[b]?.[s]?.voices ?? [])
            for (const e of voice.events)
              for (const h of [...e.heads, ...e.grace]) {
                const place = placeOf(h, stave)
                low = Math.min(low, place)
                high = Math.max(high, place)
              }
        const top = TOP[stave.clef]
        const above = Math.max(26, (high - top) * 5 + 24)
        const below = Math.max(26, (top - 8 - low) * 5 + 24) + (s === part.staves.length - 1 && part.dynamics.size ? 16 : 0)
        rows.push({ part: p, stave: s, top: y, line: y + above, height: above + 4 * SPACE + below })
        y += above + 4 * SPACE + below
      })
    if (part.tuning) {
      const above = 26
      const tall = (part.tuning.strings.length - 1) * TAB_SPACE
      const below = part.tab === 'only' ? 40 : 18
      rows.push({ part: p, stave: 'tab', top: y, line: y + above, height: above + tall + below })
      y += above + tall + below
    }
    y += 10
  })
  return { rows, height: y }
}

export interface Drawn {
  /** Steps and where they stand on the line, for the playhead. */
  places: { step: number; x: number }[]
  notes: { from: number; to: number; elements: Element[] }[]
}

const headCode = (h: Head, value: string) => {
  if (!h.shape) return ''
  const open = value === 'h' || value === 'w'
  return { x: '/X2', circle: '/CX', diamond: open ? '/D1' : '/D2', triangle: open ? '/T1' : '/T2' }[h.shape]
}
const keyName = (h: Head, stave: WrittenStave, value: string) => `${h.letter.toLowerCase()}${{ [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' }[h.alter] ?? ''}/${h.octave + stave.octave}${headCode(h, value)}`
/** The middle line, or clear of the other voice when there is one. Rests sit on lines, so they move by two. */
const restKey = (clef: Clef, voices: number, other: number) => {
  let place = TOP[clef] - 4
  if (voices > 1) {
    place += 2
    while (place < other + 4 && place < TOP[clef] + 8) place += 2
  }
  return `${LETTERS[place % 7]!.toLowerCase()}/${Math.floor(place / 7)}`
}
interface Bound {
  event: NoteEvent
  heads: Head[]
  note: Note
}
type Loose = { note: Note; index: number; bar: number }

const bendOf = (h: Head): { cents: number; release: boolean; fret: number } | null => {
  if (!h.fret) return null
  const start = h.fx?.bendCents ?? 0
  // Reached from below: stop the string lower and bend up to the pitch.
  if (start <= -40 && start >= -350 && h.fret.fret + Math.round(start / 100) >= 0) return { cents: -start, release: false, fret: h.fret.fret + Math.round(start / 100) }
  const curve = h.fx?.pitchCurve
  const top = Math.max(0, ...(curve ?? []).map(([, cents]) => cents))
  return curve && top >= 40 && top <= 400 ? { cents: top, release: Math.abs(curve.at(-1)![1]) < 25, fret: h.fret.fret } : null
}
const bendLabel = (cents: number) => ({ 1: '½', 2: 'full', 3: '1½', 4: '2' })[Math.round(cents / 100)] ?? '¼'

/** Draw one line of music into an element. `scale` is the size of a unit in pixels. */
export function drawLine(host: HTMLDivElement, score: { parts: readonly ScorePart[]; bars: readonly BarInfo[]; signature: Signatures }, line: Line, scale: number, stepsPerBeat: number): Drawn {
  const { parts, bars, signature } = score
  host.replaceChildren()
  const width = line.left + line.widths.reduce((a, b) => a + b, 0) + 4
  const renderer = new Renderer(host, Renderer.Backends.SVG)
  renderer.resize(width * scale, line.height * scale)
  const ctx = renderer.getContext()
  ctx.scale(scale, scale)
  ctx.setFillStyle('currentColor')
  ctx.setStrokeStyle('currentColor')
  const drawn: Drawn = { places: [], notes: [] }
  const ties: StaveTie[] = []
  /** Notes still waiting for the other end of their tie, by row and pitch. */
  const waiting = line.rows.map(() => new Map<string, Loose>())
  const lastTab = line.rows.map(() => new Map<number, { note: Note; index: number; head: Head }>())

  let x = line.left
  for (let b = line.first; b < line.end; b++) {
    const info = bars[b]!
    const barLength = line.widths[b - line.first]!
    const opening = b === line.first
    const key = signatureAt(signature, b)
    const before = signatureAt(signature, Math.max(0, b - 1))
    const after = b === line.end - 1 && b + 1 < bars.length ? signatureAt(signature, b + 1) : key
    const staves = line.rows.map((row) => {
      const part = parts[row.part]!
      const tab = row.stave === 'tab'
      const stave = tab
        ? new TabStave(x, row.line - 4 * TAB_SPACE, barLength, { numLines: part.tuning!.strings.length })
        : new Stave(x, row.line - 4 * SPACE, barLength)
      if (opening) {
        if (tab) stave.addClef('tab')
        else {
          const { clef, octave } = part.staves[row.stave as number]!
          stave.addClef(clef, 'default', octave ? '8vb' : undefined)
          if (clef !== 'percussion' && key) stave.addKeySignature(keyOf(key))
        }
      }
      const pitched = !tab && part.staves[row.stave as number]!.clef !== 'percussion'
      if (pitched && !opening && key !== before) stave.addKeySignature(keyOf(key), keyOf(before))
      if (pitched && after !== key) stave.setEndKeySignature(keyOf(after), keyOf(key))
      if (info.newMetre && !tab) stave.addTimeSignature(`${info.metre.beats}/${info.metre.unit}`)
      stave.setBegBarType(BarlineType.NONE)
      stave.setEndBarType(b === bars.length - 1 ? BarlineType.END : BarlineType.SINGLE)
      return stave
    })
    const start = Math.max(...staves.map((s) => s.getNoteStartX()))
    for (const stave of staves) stave.setNoteStartX(start)

    // Notes, row by row.
    const beams: Beam[] = []
    const tuplets: [Tuplet, side: 1 | -1 | null][] = []
    const voices: Voice[] = []
    const groups: Voice[][] = []
    const bound: { row: number; list: Bound[] }[] = []
    line.rows.forEach((row, r) => {
      const part = parts[row.part]!
      const written = row.stave === 'tab' ? part.bars[b]!.flatMap((s) => s.voices) : part.bars[b]![row.stave]!.voices
      const mine = written.map((voice, v) => {
        const made = row.stave === 'tab' ? tabVoice(voice, part, v) : staveVoice(voice, part, part.staves[row.stave as number]!, v, written)
        const total = barTicks(info.metre)
        const vex = new Voice({ numBeats: total, beatValue: 4 * Q }).setMode(Voice.Mode.SOFT)
        for (const [index, t] of voice.tuplets.entries()) {
          const notes = made.filter((m) => m.event.tuplet === index).map((m) => m.note)
          if (made.some((m) => m.event.tuplet === index && m.heads.length)) {
            const tuplet = new Tuplet(notes, { numNotes: 3, notesOccupied: 2, bracketed: t.ticks > Q || made.some((m) => m.event.tuplet === index && !m.heads.length), ratioed: false, location: v === 1 ? -1 : 1 })
            if (row.stave !== 'tab') tuplets.push([tuplet, written.length > 1 ? (v === 1 ? -1 : 1) : null])
          }
        }
        vex.addTickables(made.map((m) => m.note))
        const stems = made.map((m) => m.note).filter((n): n is StemmableNote => n instanceof StaveNote || (n instanceof TabNote && part.tab === 'only'))
        if (stems.length)
          beams.push(
            ...Beam.generateBeams(stems, {
              groups: Beam.getDefaultBeamGroups(`${info.metre.beats}/${info.metre.unit}`),
              ...(row.stave === 'tab' ? { stemDirection: Stem.DOWN } : written.length > 1 ? { stemDirection: v === 0 ? Stem.UP : Stem.DOWN } : {}),
            }),
          )
        vex.setStave(staves[r]!)
        bound.push({ row: r, list: made })
        return vex
      })
      voices.push(...mine)
      groups.push(mine)
    })
    const formatter = new Formatter()
    for (const group of groups) formatter.joinVoices(group)
    const until = Math.min(...staves.map((s) => s.getNoteEndX()))
    formatter.format(voices, Math.max(20, until - start - 14))

    for (const stave of staves) stave.setContext(ctx).draw()
    let cursor = 0
    for (const group of groups) {
      for (const vex of group) vex.draw(ctx, staves[cursor]!)
      cursor++
    }
    for (const beam of beams) beam.setContext(ctx).draw()
    for (const [tuplet, side] of tuplets) {
      // Beaming moves the brackets to the stems. With two voices each keeps to its own side.
      if (side) tuplet.setTupletLocation(side)
      tuplet.setContext(ctx).draw()
    }

    // Lines that run through the staves of one player.
    line.rows.forEach((row, r) => {
      const next = line.rows[r + 1]
      if (next?.part !== row.part) return
      new StaveConnector(staves[r]!, staves[r + 1]!).setType(b === bars.length - 1 ? 'boldDoubleRight' : 'singleRight').setContext(ctx).draw()
    })
    if (opening) openLine(ctx, line, staves, parts)
    if (opening && b > 0) label(host, scale, String(b + 1), x + 2, line.rows[0]!.line - 14, 'score-bar')
    if (info.section) label(host, scale, info.section, x + (opening ? 4 : 0), line.rows[0]!.line - 34, 'score-section')
    if (info.bpm) label(host, scale, `♩ = ${info.bpm}`, x + (info.section ? 12 + info.section.length * 8 : 4), line.rows[0]!.line - (info.section ? 34 : 30), 'score-tempo')

    // Ties, slides and slurs, and which element belongs to which note.
    const perStep = Q / stepsPerBeat
    for (const { row: r, list } of bound) {
      const row = line.rows[r]!
      const part = parts[row.part]!
      for (const { event, heads, note } of list) {
        if (!heads.length || note instanceof GhostNote) continue
        const element = note.getSVGElement()
        const from = info.start + event.at / perStep
        const pieces = row.stave === 'tab' ? [...(element?.querySelectorAll('text') ?? [])] : [...(element?.querySelectorAll('.vf-notehead') ?? [])]
        heads.forEach((head, index) => {
          const piece = pieces[index] as SVGElement | undefined
          if (piece) {
            piece.dataset.note = head.key
            piece.dataset.part = String(row.part)
            piece.dataset.step = String(from)
          }
          const id = `${head.key} ${head.midi}`
          const before = waiting[r]!.get(id)
          if (row.stave !== 'tab') {
            if (head.from) ties.push(new StaveTie({ firstNote: before?.note ?? null, lastNote: note, firstIndexes: [before?.index ?? index], lastIndexes: [index] }))
            waiting[r]!.delete(id)
            if (head.to) waiting[r]!.set(id, { note, index, bar: b })
          } else if (head.fret && !head.from) {
            const last = lastTab[r]!.get(head.fret.string)
            if (last?.head.fret && (head.fx?.legatoMs ?? 0) > 0 && last.head.fret.fret !== head.fret.fret) {
              const notes = { firstNote: last.note, lastNote: note, firstIndexes: [last.index], lastIndexes: [index] }
              ties.push(head.fret.fret > last.head.fret.fret ? TabTie.createHammeron(notes) : TabTie.createPulloff(notes))
            } else if (last?.head.fret && Math.abs(last.head.fx?.slideCents ?? 0) >= 80 && Math.sign(head.midi - last.head.midi) === Math.sign(last.head.fx!.slideCents!)) {
              const notes = { firstNote: last.note, lastNote: note, firstIndexes: [last.index], lastIndexes: [index] }
              ties.push(head.midi > last.head.midi ? TabSlide.createSlideUp(notes) : TabSlide.createSlideDown(notes))
            }
            lastTab[r]!.set(head.fret.string, { note, index, head })
          }
        })
        drawn.notes.push({ from, to: from + event.ticks / perStep, elements: element ? [element] : [] })
        drawn.places.push({ step: from, x: note.getAbsoluteX() * scale })
      }
      const mark = row.stave === part.staves.length - 1 || (part.tab === 'only' && row.stave === 'tab') ? part.dynamics.get(b) : undefined
      if (mark && list === bound.find((l) => l.row === r)!.list) label(host, scale, dynamicGlyphs(mark), start + 2, row.top + row.height - 6, 'score-dynamic')
    }
    drawn.places.push({ step: info.start, x: (opening ? start : x + 8) * scale })
    if (b === line.end - 1) drawn.places.push({ step: info.end, x: (x + barLength) * scale })
    x += barLength
  }
  // A tie that runs on to the next line.
  waiting.forEach((map) => map.forEach(({ note, index }) => ties.push(new StaveTie({ firstNote: note, lastNote: null, firstIndexes: [index], lastIndexes: [index] }))))
  for (const tie of ties) tie.setContext(ctx).draw()
  drawn.places.sort((a, b) => a.step - b.step || b.x - a.x)
  // One place to a step, and never a step back.
  drawn.places = drawn.places.filter((p, i, all) => i === 0 || p.step > all[i - 1]!.step + 1e-6)
  return drawn

  function staveVoice(voice: VoiceBar, part: ScorePart, stave: WrittenStave, index: number, voices: readonly VoiceBar[]): Bound[] {
    const count = voices.length
    const others = voices.filter((v) => v !== voice).flatMap((v) => v.events)
    return voice.events.map((event) => {
      if (!event.heads.length) {
        // A second voice only shows where it plays.
        if (index > 0) return { event, heads: [], note: new GhostNote({ duration: event.whole ? 'w' : event.value, dots: event.dots }) }
        const rest = new StaveNote({ keys: [restKey(stave.clef, count, Math.max(-Infinity, ...others.filter((o) => o.at < event.at + event.ticks && o.at + o.ticks > event.at).flatMap((o) => o.heads.map((h) => placeOf(h, stave)))))], duration: event.value + 'r', dots: event.dots, clef: stave.clef, ...(event.whole ? { alignCenter: true } : {}) })
        if (event.dots) Dot.buildAndAttach([rest], { all: true })
        return { event, heads: [], note: rest }
      }
      const heads = [...event.heads].sort((a, b) => placeOf(a, stave) - placeOf(b, stave) || a.alter - b.alter)
      const note = new StaveNote({
        ...{ keys: heads.map((h) => keyName(h, stave, event.value)), duration: event.value, dots: event.dots, clef: stave.clef },
        ...(count > 1 ? { stemDirection: index === 0 ? Stem.UP : Stem.DOWN } : { autoStem: true }),
      })
      heads.forEach((h, i) => h.sign && note.addModifier(new Accidental(h.sign), i))
      if (event.dots) Dot.buildAndAttach([note], { all: true })
      if (event.grace.length) {
        const little = event.grace.map((h) => {
          const g = new GraceNote({ keys: [keyName(h, stave, '8')], duration: event.grace.length > 1 ? '16' : '8', slash: event.grace.length === 1, clef: stave.clef })
          if (h.sign) g.addModifier(new Accidental(h.sign), 0)
          return g
        })
        const group = new GraceNoteGroup(little, true)
        if (little.length > 1) group.beamNotes()
        note.addModifier(group, 0)
      }
      const times = event.heads[0]!.fx?.retrigger ?? 1
      if (times > 1 && !event.heads[0]!.from) note.addModifier(new Tremolo(Math.min(3, Math.max(1, Math.round(Math.log2(times))))), 0)
      if (part.short && part.kind !== 'drums' && event.ticks <= Q && !event.heads[0]!.from && !event.heads[0]!.to) note.addModifier(new Articulation('a.').setPosition(note.getStemDirection() === Stem.UP ? 4 : 3), 0)
      return { event, heads, note }
    })
  }
  function tabVoice(voice: VoiceBar, part: ScorePart, _index: number): Bound[] {
    return voice.events.map((event) => {
      const duration = event.value
      // A held note is not played again, so its number only comes back in brackets at a new bar.
      const heads = event.heads.filter((h) => h.fret && (!h.from || event.at === 0)).sort((a, b) => b.fret!.string - a.fret!.string)
      if (!heads.length) return { event, heads: [], note: new GhostNote({ duration: event.whole ? 'w' : duration, dots: event.dots }) }
      const note = new TabNote(
        {
          positions: heads.map((h) => ({ str: h.fret!.string, fret: h.from ? `(${h.fret!.fret})` : (bendOf(h)?.fret ?? h.fret!.fret) })),
          ...{ duration, dots: event.dots, stemDirection: Stem.DOWN },
        },
        part.tab === 'only',
      )
      if (event.dots && part.tab === 'only') Dot.buildAndAttach([note], { all: true })
      heads.forEach((h, i) => {
        if (h.from) return
        const bend = bendOf(h)
        if (bend) note.addModifier(new Bend([{ type: Bend.UP, text: bendLabel(bend.cents) }, ...(bend.release ? [{ type: Bend.DOWN, text: '' }] : [])]), i)
        else if ((h.fx?.vibratoCents ?? 0) >= 12 && i === heads.length - 1) note.addModifier(new Vibrato(), i)
      })
      return { event, heads, note }
    })
  }
}

type Context = ReturnType<Renderer['getContext']>
/** The bracket, brace and names at the start of a line. */
function openLine(ctx: Context, line: Line, staves: readonly Stave[], parts: readonly ScorePart[]) {
  const join = (a: number, b: number, type: 'singleLeft' | 'brace' | 'bracket') => new StaveConnector(staves[a]!, staves[b]!).setType(type).setContext(ctx).draw()
  if (staves.length > 1) join(0, staves.length - 1, 'singleLeft')
  parts.forEach((part, p) => {
    const mine = line.rows.flatMap((row, r) => (row.part === p ? [r] : []))
    if (!mine.length) return
    if (part.kind === 'grand' && part.tab !== 'only') join(mine[0]!, mine[1]!, 'brace')
    else if (mine.length > 1) join(mine[0]!, mine.at(-1)!, 'bracket')
    if (line.left < 60) return
    const top = staves[mine[0]!]!.getYForLine(0)
    const bottom = staves[mine.at(-1)!]!.getBottomLineY()
    const words = part.name.split(' ')
    const svg = (ctx as unknown as { svg: SVGSVGElement }).svg
    const two = part.name.length > 11 && words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [part.name]
    two.forEach((text, i) => write(svg, text, line.left - 14, (top + Math.min(bottom, top + 60)) / 2 + 4 + (i - (two.length - 1) / 2) * 13, 'score-name', part.colour))
  })
}
function write(svg: SVGSVGElement, text: string, x: number, y: number, className: string, colour?: string) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'text')
  node.setAttribute('x', String(x))
  node.setAttribute('y', String(y))
  node.setAttribute('class', className)
  if (colour) node.style.setProperty('--part', colour)
  node.textContent = text
  svg.append(node)
}
const label = (host: HTMLElement, _scale: number, text: string, x: number, y: number, className: string) => {
  const svg = host.querySelector('svg')
  if (svg) write(svg, text, x, Math.max(11, y), className)
}
/** Dynamics have letters of their own in the music font. */
const dynamicGlyphs = (mark: string) => [...mark].map((c) => ({ p: '\uE520', m: '\uE521', f: '\uE522' })[c] ?? c).join('')
const keyOf = (signature: number) => ({ [-7]: 'Cb', [-6]: 'Gb', [-5]: 'Db', [-4]: 'Ab', [-3]: 'Eb', [-2]: 'Bb', [-1]: 'F', 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#' })[signature] ?? 'C'
