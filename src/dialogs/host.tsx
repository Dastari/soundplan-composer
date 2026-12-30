import { AppearanceSettings } from 'glass-ux/appearance-settings'
import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { ShortcutHelpDialog } from 'glass-ux/keymap'
import { Segmented } from 'glass-ux/segmented'
import { SettingRow } from 'glass-ux/setting-row'
import { LOOKS, setLook, useLook, type Look } from '~/studio/look'
import { showDialog, useUi } from '~/studio/ui-state'
import { AboutDialog } from './about'
import { CodeDialog } from './code'
import { EncounterDialog } from './encounter'
import { ExportDialog } from './export'
import { HistoryDialog } from './history'
import { MetalDialog } from './metal'
import { NamDialog } from './nam'
import { SongDialog } from './song'

function LookSetting() {
  const look = useLook((s) => s.look)
  const options = Object.entries(LOOKS).map(([value, label]) => ({ value: value as Look, label }))
  return <SettingRow label="Look" control={<Segmented size="sm" options={options} value={look} onValueChange={setLook} />} />
}

export function DialogHost() {
  const dialog = useUi((s) => s.dialog)
  const close = () => showDialog(null)
  return (
    <>
      <Dialog.Root open={dialog !== null && dialog !== 'shortcuts'} onOpenChange={(open) => !open && close()}>
        {dialog === 'export' && <ExportDialog />}
        {dialog === 'metal' && <MetalDialog />}
        {dialog === 'nam' && <NamDialog />}
        {dialog === 'song' && <SongDialog />}
        {dialog === 'encounter' && <EncounterDialog onClose={close} />}
        {dialog === 'code' && <CodeDialog />}
        {dialog === 'history' && <HistoryDialog />}
        {dialog === 'about' && <AboutDialog />}
        {dialog === 'appearance' && (
          <Dialog.Popup size="md">
            <Dialog.Header title="Appearance" />
            <Dialog.Body>
              <div className="look-setting">
                <LookSetting />
              </div>
              <AppearanceSettings sections={['theme', 'colours', 'size', 'shape', 'fonts']} locked="hide" flat="hide" />
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.Close render={<Button variant="primary">Done</Button>} />
            </Dialog.Footer>
          </Dialog.Popup>
        )}
      </Dialog.Root>
      <ShortcutHelpDialog rebind open={dialog === 'shortcuts'} onOpenChange={(open) => !open && close()} />
    </>
  )
}
