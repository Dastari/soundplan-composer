// The written score of the open project, and the ways it leaves the studio.
import { toast } from 'glass-ux/toast'
import { create } from 'zustand'
import { openNames } from '~/model/frets'
import { save } from '~/model/files'
import { singleDrum, barsOf, dynamicsOf, partScore, signaturesOf, type StaffChoice } from '~/model/notation'
import { channelLabel, hueOf, lookOf, slug, soundName, type Doc } from '~/model/song'
import type { Line, ScorePart } from '~/ui/engrave'
import { partVar } from '~/ui/theme'
import { edit, studio } from './store'

interface ScoreView {
  /** One part on its own, or the parts of the full score. */
  view: 'part' | 'full'
  /** Channels left out of the full score. */
  hidden: number[]
  /** Pixels to a unit. A stave is 40 units high. */
  scale: number
  dynamics: boolean
}
export const useScore = create<ScoreView>(() => ({ view: 'full', hidden: [], scale: 0.9, dynamics: true }))

/** The key signatures of the open score. One that was picked by hand is the one it opens with. */
export const signatureNow = (doc: Doc) => signaturesOf(doc.song, doc.notation?.signature)
const NO_MARKS: ReadonlyMap<number, string> = new Map()
export function scorePart(doc: Doc, channel: number, dynamics: boolean, override?: StaffChoice): ScorePart {
  const { song } = doc
  const source = song.channels[channel]!
  const score = partScore(doc, channel, { signature: signatureNow(doc), finest: doc.notation?.finest, choice: { ...doc.notation?.staves?.[channel], ...override } })
  const sample = source.sample ?? source.patch
  // The same sound twice needs its number to tell them apart.
  const twin = song.channels.filter((c) => (c.sample ?? c.patch) === sample).length > 1
  return {
    ...score,
    name: twin || lookOf(source).label ? channelLabel(source, channel) : soundName(sample),
    colour: partVar(hueOf(song, channel)),
    dynamics: dynamics ? dynamicsOf(song, channel) : NO_MARKS,
    short: source.articulation === 'short' && !singleDrum(source.sample),
  }
}
export function scoreParts(doc: Doc, { view, hidden, dynamics }: ScoreView, channel: number): ScorePart[] {
  const { channels } = doc.song
  if (!channels.length) return []
  if (view === 'part') return [scorePart(doc, Math.min(channel, channels.length - 1), dynamics)]
  const shown = channels.map((_, i) => i).filter((i) => !hidden.includes(i) && channels[i]!.patterns.length)
  return (shown.length ? shown : [channel]).map((i) => scorePart(doc, i, dynamics))
}
export function changeStaff(channel: number, change: Partial<StaffChoice>) {
  edit(
    'Change staff',
    (doc) => {
      doc.notation ??= {}
      const staves = (doc.notation.staves ??= [])
      while (staves.length < doc.song.channels.length) staves.push(null)
      const next = { ...staves[channel], ...change } as Record<string, unknown>
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      staves[channel] = Object.keys(next).length ? (next as StaffChoice) : null
    },
    `staff-${channel}`,
  )
}

export async function saveMusicXml() {
  const { doc, channel } = studio()
  const { writeMusicXml } = await import('~/model/musicxml')
  const parts = scoreParts(doc, useScore.getState(), channel)
  if (!parts.length) return
  save(`${slug(doc.title)}.musicxml`, new Blob([writeMusicXml(doc, parts, signatureNow(doc))], { type: 'application/vnd.recordare.musicxml+xml' }))
}
export async function saveTextTab() {
  const { doc, channel } = studio()
  if (!doc.song.channels[channel]) return
  const { canTab, writeTextTab } = await import('~/model/musicxml')
  const part = scorePart(doc, channel, false)
  if (!canTab(part.kind)) return void toast.warning('Drums have no tab.')
  const tabbed = part.tuning ? part : scorePart(doc, channel, false, { tab: 'only' })
  save(`${slug(doc.title)}-${slug(part.name)}-tab.txt`, new Blob([writeTextTab(doc, tabbed)], { type: 'text/plain' }))
}

/** An A4 page is 186 mm wide inside its margins, and a stave on paper is about 6.5 mm high. */
const PAPER = { width: 703, scale: 0.614 }
/** Set the score for paper, and hand it to the browser, which can also save it as a PDF. */
export async function printScore() {
  const { doc, channel } = studio()
  const view = useScore.getState()
  const parts = scoreParts(doc, view, channel)
  if (!parts.length) return
  const { drawLine, layLines, loadFonts } = await import('~/ui/engrave')
  await loadFonts()
  document.querySelector('.score-paper')?.remove()
  const paper = document.createElement('div')
  paper.className = 'score-paper'
  const head = document.createElement('header')
  const [title, by] = [document.createElement('h1'), document.createElement('p')]
  title.textContent = doc.title
  const [first] = parts
  const strings = first!.tuning ? [`Tuning: ${openNames(first!.tuning).reverse().join(' ')}`, ...(first!.capo ? [`Capo: ${first!.capo}`] : [])] : []
  by.textContent = parts.length === 1 ? [first!.name, ...strings].join('  ·  ') : 'Full score'
  head.append(title, by)
  paper.append(head)
  document.body.append(paper)
  const bars = barsOf(doc.song)
  const signature = signatureNow(doc)
  // A tall score shrinks until one line of it fits the page.
  const tallest = (lines: Line[]) => Math.max(...lines.map((l) => l.height))
  let { scale } = PAPER
  let lines = layLines(parts, bars, signature, PAPER.width / scale)
  for (let i = 0; i < 6 && tallest(lines) * scale > 930; i++) {
    scale = (930 / tallest(lines)) * scale * 0.995
    lines = layLines(parts, bars, signature, PAPER.width / scale)
  }
  for (const [i, line] of lines.entries()) {
    const box = document.createElement('div')
    box.className = 'score-line'
    paper.append(box)
    drawLine(box, { parts, bars, signature }, line, scale, doc.song.stepsPerBeat)
    if (i % 8 === 7) await new Promise((next) => setTimeout(next))
  }
  addEventListener('afterprint', () => paper.remove(), { once: true })
  print()
}
