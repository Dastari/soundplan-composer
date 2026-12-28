import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { redo, rewindTo, useStudio } from '~/studio/store'

export function HistoryDialog() {
  const { past, future } = useStudio()
  const forward = (count: number) => {
    for (let i = 0; i < count; i++) redo()
  }
  return (
    <Dialog.Popup size="sm">
      <Dialog.Header title="History" />
      <Dialog.Body>
        <ol className="history">
          {future.toReversed().map((entry, i) => (
            <li key={`f${i}`} data-undone>
              <button type="button" onClick={() => forward(future.length - i)}>
                {entry.label}
              </button>
            </li>
          ))}
          {past.toReversed().map((entry, i) => (
            <li key={`p${past.length - i}`}>
              <button type="button" {...(i ? {} : { 'aria-current': 'step' as const })} onClick={() => rewindTo(past.length - i)}>
                {entry.label}
              </button>
            </li>
          ))}
          <li>
            <button type="button" {...(past.length ? {} : { 'aria-current': 'step' as const })} onClick={() => rewindTo(0)}>
              As opened
            </button>
          </li>
        </ol>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Close render={<Button>Close</Button>} />
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
