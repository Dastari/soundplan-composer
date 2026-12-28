import { ContextMenu } from 'glass-ux/context-menu'
import { ACTIONS, keysOf } from './actions'
import { canPaste } from './commands'
import { useStudio } from './store'

export function ActionItem({ id, disabledReason }: { id: string; disabledReason?: string | null }) {
  const { label, icon, tone, run } = ACTIONS[id]!
  return (
    <ContextMenu.Item {...{ icon, shortcut: keysOf(id), disabledReason }} {...(tone ? { tone } : {})} onClick={() => void run()}>
      {label}
    </ContextMenu.Item>
  )
}
/** The menu over notes, in the tracker and the piano roll. */
export function NoteMenu() {
  const picked = useStudio((s) => s.notes.length > 0 || s.range !== null)
  const none = picked ? null : 'Select notes first'
  return (
    <ContextMenu.Popup>
      <ActionItem id="edit.cut" disabledReason={none} />
      <ActionItem id="edit.copy" disabledReason={none} />
      <ActionItem id="edit.paste" disabledReason={canPaste() ? null : 'Copy notes first'} />
      <ActionItem id="edit.duplicate" disabledReason={none} />
      <ContextMenu.Separator />
      <ContextMenu.Submenu label="Pitch" disabledReason={none}>
        {['notes.up', 'notes.down', 'notes.octaveUp', 'notes.octaveDown', 'notes.invert'].map((id) => (
          <ActionItem key={id} id={id} />
        ))}
      </ContextMenu.Submenu>
      <ContextMenu.Submenu label="Time" disabledReason={none}>
        {['notes.quantise', 'notes.halfQuantise', 'notes.join', 'notes.reverse', 'notes.half', 'notes.double'].map((id) => (
          <ActionItem key={id} id={id} />
        ))}
      </ContextMenu.Submenu>
      <ContextMenu.Submenu label="Velocity" disabledReason={none}>
        {['notes.louder', 'notes.softer', 'notes.ramp', 'notes.vary'].map((id) => (
          <ActionItem key={id} id={id} />
        ))}
      </ContextMenu.Submenu>
      <ContextMenu.Submenu label="Pattern">
        {['pattern.unique', 'pattern.split', 'pattern.join', 'pattern.loop', 'pattern.repeat', 'pattern.duplicate'].map((id) => (
          <ActionItem key={id} id={id} />
        ))}
      </ContextMenu.Submenu>
      <ActionItem id="play.loopSelection" />
    </ContextMenu.Popup>
  )
}
