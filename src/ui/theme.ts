// The glass-ux tokens as colours a canvas can use. Follows the palette, light or dark mode and the UI scale.
import { useSyncExternalStore } from 'react'

export interface Theme {
  canvas: string
  surface: string
  raised: string
  text: string
  muted: string
  faint: string
  line: string
  lineStrong: string
  hover: string
  /** Where notes and curves are drawn, and its faintest rule. */
  well: string
  wellLine: string
  display: string
  accent: string
  accentSoft: string
  accentText: string
  onAccent: string
  /** Text on a part's own colour. */
  onPart: string
  /** Piano keys, and lettering on the white ones. */
  keyWhite: string
  keyBlack: string
  keyInk: string
  success: string
  warning: string
  danger: string
  /** One hue per part. Repeats after twelve. */
  parts: readonly string[]
  partsSoft: readonly string[]
  partsText: readonly string[]
  /** Pixels per rem, which carries the UI scale. */
  rem: number
  mono: string
  sans: string
  /** The hardware look: things have an edge that catches the light. */
  relief: boolean
  /** Its lit scales. */
  led: string
}
const PARTS = 12
const EMPTY: Theme = {
  ...{ canvas: '', surface: '', raised: '', text: '', muted: '', faint: '', line: '', lineStrong: '', hover: '', well: '', wellLine: '', display: '' },
  ...{ accent: '', accentSoft: '', accentText: '', onAccent: '', onPart: '', keyWhite: '', keyBlack: '', keyInk: '', success: '', warning: '', danger: '' },
  ...{ parts: [''], partsSoft: [''], partsText: [''], rem: 16, mono: 'monospace', sans: 'sans-serif', relief: false, led: '' },
}

let current: Theme | undefined
const listeners = new Set<() => void>()

function measure(): Theme {
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;transition:none'
  document.body.append(probe)
  // A canvas cannot read var(). The computed colour is always concrete.
  const colour = (value: string) => {
    probe.style.color = value
    return getComputedStyle(probe).color
  }
  const family = (name: string) => {
    probe.style.fontFamily = `var(${name})`
    return getComputedStyle(probe).fontFamily
  }
  const parts = Array.from({ length: PARTS }, (_, i) => partVar(i))
  const theme: Theme = {
    canvas: colour('var(--canvas-solid)'),
    surface: colour('var(--surface-flat-1)'),
    raised: colour('var(--surface-flat-2)'),
    text: colour('var(--fg)'),
    muted: colour('var(--fg-muted)'),
    faint: colour('var(--fg-subtle)'),
    line: colour('var(--line)'),
    lineStrong: colour('var(--line-strong)'),
    hover: colour('var(--fill-hover)'),
    well: colour('var(--well)'),
    wellLine: colour('var(--well-line)'),
    display: colour('var(--display)'),
    accent: colour('var(--accent)'),
    accentSoft: colour('var(--accent-soft)'),
    accentText: colour('var(--accent-text)'),
    onAccent: colour('var(--accent-fg)'),
    onPart: colour('var(--part-ink)'),
    keyWhite: colour('var(--key-white)'),
    keyBlack: colour('var(--key-black)'),
    keyInk: colour('var(--key-ink)'),
    success: colour('var(--success)'),
    warning: colour('var(--warning)'),
    danger: colour('var(--danger)'),
    parts: parts.map(colour),
    partsSoft: parts.map((c) => colour(`color-mix(in oklab, ${c} 24%, transparent)`)),
    partsText: parts.map((c) => colour(`oklch(from ${c} min(l, var(--part-text-l)) c h)`)),
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize) || 16,
    mono: family('--font-mono'),
    sans: family('--font-sans'),
    relief: document.documentElement.dataset.look === 'hardware',
    led: colour('var(--ring, var(--accent))'),
  }
  probe.remove()
  return theme
}

function subscribe(listener: () => void) {
  if (!listeners.size) watch()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) unwatch?.()
  }
}
let unwatch: (() => void) | undefined
function watch() {
  const refresh = () => {
    const next = measure()
    if (JSON.stringify(next) === JSON.stringify(current)) return
    current = next
    for (const listener of listeners) listener()
  }
  // Appearance writes attributes on the root. Measure after its styles apply.
  const later = () => requestAnimationFrame(refresh)
  const observer = new MutationObserver(later)
  observer.observe(document.documentElement, { attributes: true })
  const dark = matchMedia('(prefers-color-scheme: dark)')
  dark.addEventListener('change', later)
  void document.fonts.ready.then(() => {
    current = current && { ...current }
    for (const listener of listeners) listener()
  })
  later()
  unwatch = () => {
    observer.disconnect()
    dark.removeEventListener('change', later)
  }
}
export const useTheme = () =>
  useSyncExternalStore(
    subscribe,
    () => (current ??= measure()),
    () => EMPTY,
  )
export const partColour = (theme: Theme, index: number) => theme.parts[index % theme.parts.length]!
/** The part's colour as lettering, dark enough to read in light mode. */
export const partText = (theme: Theme, index: number) => theme.partsText[index % theme.partsText.length]!
export const partSoft = (theme: Theme, index: number) => theme.partsSoft[index % theme.partsSoft.length]!
/** The same hue for markup. */
export const partVar = (index: number) => `var(--part-${(index % PARTS) + 1})`
