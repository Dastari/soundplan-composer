// How the studio is drawn: like the front of a mixing desk, or flat. It lies over the glass-ux appearance, so
// palettes, light and dark mode and the interface size work the same in both.
import { create } from 'zustand'

export const LOOKS = { hardware: 'Hardware', flat: 'Flat' } as const
export type Look = keyof typeof LOOKS
const key = 'soundplan-composer.look.v1'

/** Runs before the first paint, so the page never shows the other look first. */
export const lookBootScript = `{let l;try{l=localStorage.getItem('${key}')}catch{}if(l!=='flat')document.documentElement.dataset.look='hardware'}`

export const useLook = create<{ look: Look }>(() => ({
  look: typeof document === 'undefined' || document.documentElement.dataset.look === 'hardware' ? 'hardware' : 'flat',
}))
export function setLook(look: Look) {
  if (look === 'flat') delete document.documentElement.dataset.look
  else document.documentElement.dataset.look = look
  useLook.setState({ look })
  try {
    localStorage.setItem(key, look)
  } catch {
    // Private browsing. The look lasts for this visit.
  }
}
