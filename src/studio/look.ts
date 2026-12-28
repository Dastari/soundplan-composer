// How the studio is drawn: flat, or like the front of a mixing desk. It lies over the glass-ux appearance, so
// palettes, light and dark mode and the interface size work the same in both.
import { create } from 'zustand'

export const LOOKS = { flat: 'Flat', hardware: 'Hardware' } as const
export type Look = keyof typeof LOOKS
const key = 'soundplan-composer.look.v1'

/** Runs before the first paint, so the page never shows the other look first. */
export const lookBootScript = `try{if(localStorage.getItem('${key}')==='hardware')document.documentElement.dataset.look='hardware'}catch{}`

export const useLook = create<{ look: Look }>(() => ({
  look: typeof document !== 'undefined' && document.documentElement.dataset.look === 'hardware' ? 'hardware' : 'flat',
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
