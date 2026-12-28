// Space plays and pauses, wherever the last click was.
//
// A click leaves the focus on what it pressed, and the browser would press that again at the next Space.
// Only a control that was reached with the keyboard keeps Space for itself.
import { useEffect } from 'react'

/** Whether the last thing used was the keyboard, and whether it was what moved the focus. */
let keyed = true
let reached = true

/** Whether Space is the transport's to take. */
export function spaceIsFree() {
  const at = document.activeElement
  if (document.querySelector('[role="menu"]') || at?.closest('[role="listbox"]')) return false
  return !reached || !at?.matches('button,[role]:not([role="application"],[role="slider"])')
}

export function useSpaceBar() {
  useEffect(() => {
    let taken = false
    const press = (event: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) keyed = true
      if (event.key !== ' ' || !event.isTrusted || event.ctrlKey || event.metaKey || event.altKey) return
      const at = document.activeElement
      if (reached || !at?.matches('button,[role]:not([role="application"],[role="slider"],[role="textbox"],input)') || at.closest('[role="dialog"],[role="alertdialog"]') || !spaceIsFree()) return
      // Before the control hears it, hand it to the page, where the shortcuts listen.
      event.preventDefault()
      event.stopImmediatePropagation()
      taken = true
      const { key, code, shiftKey, repeat } = event
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, shiftKey, repeat, bubbles: true, cancelable: true }))
    }
    // Some browsers press a button when Space goes up, whatever became of it going down.
    const lift = (event: KeyboardEvent) => {
      if (event.key !== ' ' || !taken) return
      taken = false
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const point = () => void (keyed = reached = false)
    const focus = () => void (reached = keyed)
    addEventListener('keydown', press, true)
    addEventListener('keyup', lift, true)
    addEventListener('pointerdown', point, true)
    addEventListener('focusin', focus, true)
    return () => {
      removeEventListener('keydown', press, true)
      removeEventListener('keyup', lift, true)
      removeEventListener('pointerdown', point, true)
      removeEventListener('focusin', focus, true)
    }
  }, [])
}
