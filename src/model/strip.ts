// Insert chains on a channel, layer or bus. Automation names an insert by its place, so it moves along.
import type { Insert } from 'soundplan'
import { freshInsert } from './inserts'

export interface StripDraft {
  inserts?: Insert[] | undefined
  automation?: Record<string, [number, number][]> | undefined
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
