// Insert chains on a channel, layer or bus. Automation names an insert by its place, so it moves along.
import type { Insert, Shape } from 'soundplan'
import { freshInsert, paramsOf, type InsertChoice } from './inserts'

export type PointDraft = [step: number, value: number, shape?: Shape]
export interface StripDraft {
  inserts?: Insert[] | undefined
  automation?: Record<string, PointDraft[]> | undefined
}
function remap(strip: StripDraft, change: (index: number) => number | null) {
  if (!strip.automation) return
  const next = Object.entries(strip.automation).flatMap(([key, points]) => {
    const split = /^(\d+)\.(.+)$/.exec(key)
    if (!split) return [[key, points] as const]
    const at = change(Number(split[1]))
    return at === null ? [] : [[`${at}.${split[2]}`, points] as const]
  })
  if (next.length) strip.automation = Object.fromEntries(next)
  else delete strip.automation
}
export function addInsert(strip: StripDraft, type: Insert['type']) {
  strip.inserts = [...(strip.inserts ?? []), freshInsert(type)]
}
export function removeInsert(strip: StripDraft, index: number) {
  strip.inserts = strip.inserts?.filter((_, i) => i !== index)
  if (!strip.inserts?.length) delete strip.inserts
  remap(strip, (i) => (i === index ? null : i > index ? i - 1 : i))
}
export function moveInsert(strip: StripDraft, from: number, to: number) {
  const list = strip.inserts
  if (!list || to < 0 || to >= list.length || from === to) return
  const [insert] = list.splice(from, 1)
  list.splice(to, 0, insert!)
  remap(strip, (i) => (i === from ? to : from < i && i <= to ? i - 1 : to <= i && i < from ? i + 1 : i))
}
/** Pick one of an insert's named options. The first one is not written. */
export function chooseInsert(strip: StripDraft, index: number, choice: InsertChoice, value: string) {
  const insert = strip.inserts?.[index] as Record<string, unknown> | undefined
  if (!insert) return
  if (value === choice.options[0]!.value) delete insert[choice.key]
  else insert[choice.key] = value
  // The other mode can have another range.
  for (const { key, min, max } of paramsOf(insert as unknown as Insert)) {
    const now = insert[key]
    if (typeof now === 'number') insert[key] = Math.min(max, Math.max(min, now))
  }
}
/** Setting an optional value back to undefined also removes its drawing, which would have nothing to move. */
export function setInsert(strip: StripDraft, index: number, key: string, value: number | undefined) {
  const insert = strip.inserts?.[index] as Record<string, unknown> | undefined
  if (!insert) return
  if (value === undefined) delete insert[key]
  else insert[key] = value
  if (strip.automation && value === undefined) {
    delete strip.automation[`${index}.${key}`]
    if (!Object.keys(strip.automation).length) delete strip.automation
  }
}

/** Amp controls share the normal insert chains. A bypassed effect lives in project
 * metadata so the song and the export renderer both get the same dry signal. */
export const isDrive = (x: Insert) => ['amp', 'highGain', 'cabinet', 'saturation'].includes(x.type)
export interface ParkedDrive {
  at: number
  insert: Insert
  lanes?: Record<string, PointDraft[]>
  parallel?: boolean
}
export interface AmpStrip extends StripDraft {
  parkedDrive?: ParkedDrive[]
  parallel?: StripDraft & { mix: number }
}

export function bypassDrive(channel: AmpStrip) {
  if (channel.parkedDrive?.length) return
  const parked: ParkedDrive[] = []
  for (const strip of [channel, channel.parallel]) {
    if (!strip?.inserts) continue
    for (let at = strip.inserts.length - 1; at >= 0; at--) {
      const insert = strip.inserts[at]!
      if (!isDrive(insert)) continue
      const lanes = Object.entries(strip.automation ?? {}).filter(([id]) => id.startsWith(at + '.'))
      parked.unshift({ at, insert, ...(strip === channel ? {} : { parallel: true }), ...(lanes.length ? { lanes: Object.fromEntries(lanes) } : {}) })
      removeInsert(strip, at)
    }
    if (strip !== channel) strip.inserts ??= []
  }
  if (parked.length) channel.parkedDrive = parked
}
export function restoreDrive(channel: AmpStrip) {
  for (const { at, insert, lanes, parallel } of channel.parkedDrive ?? []) {
    const strip = parallel && channel.parallel ? channel.parallel : channel
    const length = (strip.inserts ??= []).push(insert)
    const to = Math.min(at, length - 1)
    moveInsert(strip, length - 1, to)
    for (const [id, points] of Object.entries(lanes ?? {})) (strip.automation ??= {})[to + id.slice(id.indexOf('.'))] = points
  }
  delete channel.parkedDrive
}

export function addDrive(channel: AmpStrip, preset: 'stack' | 'distortion') {
  restoreDrive(channel)
  // A fully wet parallel chain replaces the main inserts in Soundplan.
  const strip = channel.parallel?.mix === 1 ? channel.parallel : channel
  const stages = (strip.inserts ??= [])
  if (preset === 'distortion') {
    stages.push({ type: 'saturation', drive: 5, tone: 5600 })
  } else {
    stages.push({ type: 'highGain', drive: 24, output: -9 }, { type: 'cabinet' })
  }
}
