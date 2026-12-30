// Every command once. Menus, shortcuts and the command palette all read this list.
import { confirm } from 'glass-ux/alert-dialog'
import { usePaletteCommands, type PaletteCommand } from 'glass-ux/command-palette'
import { useShortcutCommands, type ShortcutCommand } from 'glass-ux/keymap'
import { useMemo, type ReactNode } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { DRUM_KIT } from '~/model/kit'
import * as c from './commands'
import {
  IconCopy, IconCut, IconDownload, IconFilePlus, IconHistory, IconMetronome, IconMusic, IconPlay, IconPrinter, IconRecord, IconRedo, IconRepeat, IconRotateCcw, IconSearch, IconSettings,
  IconSkipBack, IconStop, IconTrash, IconUndo, IconUpload,
} from './icons'
import { keepPhrase, toggleRecord } from './live'
import { LOOKS, setLook, type Look } from './look'
import { panel, PANELS, WORKSPACES, type PanelId } from './panels'
import { newProject, openDemo, openProject, saveCopy, useSession } from './session'
import { redo, setStudio, studio, toggleMute, toggleSolo, undo } from './store'
import { importFiles } from './transfer'
import { printScore, saveMusicXml, saveTextTab } from './score'
import { spaceIsFree } from './space'
import { openWorkspace, resetView, showDialog, showPanel } from './ui-state'

export interface Action {
  id: string
  label: string
  group: string
  keys?: string | string[]
  icon?: ReactNode
  tone?: 'danger'
  /** Shown, but run by the panel that has focus. */
  scoped?: boolean
  when?: () => boolean
  run: () => unknown
}
/** While a file plays by itself, that is what stops. */
const playOrPause = () => {
  const { playing, file } = useTransport.getState()
  return file && !playing ? engine.stopFile() : engine.toggle()
}
const toggle = (key: 'loopOn' | 'metronome' | 'countIn' | 'follow') => () => setStudio({ [key]: !studio()[key] })

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    Object.assign(input, { type: 'file', accept, multiple })
    input.onchange = () => resolve([...(input.files ?? [])])
    input.oncancel = () => resolve([])
    input.click()
  })
}
export const IMPORT_TYPES = '.json,.zip,.mid,.midi,audio/*'
const deleteChannel = async () => {
  const { doc, channel } = studio()
  const name = c.channelLabel(doc.song.channels[channel], channel)
  if (!name) return
  const used = doc.song.channels[channel]!.patterns.length > 0
  if (!used || (await confirm({ title: `Delete ${name}?`, description: 'Undo brings it back.', confirmLabel: 'Delete channel', tone: 'danger' })))
    c.removeChannel(channel)
}

const list: Action[] = [
  { id: 'file.new', label: 'New project', group: 'File', icon: <IconFilePlus />, run: newProject },
  { id: 'file.import', label: 'Import…', group: 'File', icon: <IconUpload />, keys: 'mod+o', run: async () => importFiles(await pickFiles(IMPORT_TYPES)) },
  { id: 'file.copy', label: 'Save a copy', group: 'File', icon: <IconCopy />, run: saveCopy },
  { id: 'file.export', label: 'Export…', group: 'File', icon: <IconDownload />, keys: 'mod+shift+e', run: () => showDialog('export') },
  { id: 'file.nam', label: 'Re-amp with NAM…', group: 'File', run: () => showDialog('nam') },
  { id: 'file.code', label: 'Use in a game…', group: 'File', run: () => showDialog('code') },
  { id: 'file.song', label: 'Song settings…', group: 'File', icon: <IconMusic />, keys: 'mod+i', run: () => showDialog('song') },
  { id: 'file.print', label: 'Print sheet music…', group: 'File', icon: <IconPrinter />, run: printScore },
  { id: 'file.musicxml', label: 'Save sheet music as MusicXML', group: 'File', run: saveMusicXml },
  { id: 'file.tab', label: 'Save text tab', group: 'File', run: saveTextTab },

  { id: 'edit.undo', label: 'Undo', group: 'Edit', icon: <IconUndo />, keys: 'mod+z', run: undo },
  { id: 'edit.redo', label: 'Redo', group: 'Edit', icon: <IconRedo />, keys: ['mod+shift+z', 'mod+y'], run: redo },
  { id: 'edit.history', label: 'History…', group: 'Edit', run: () => showDialog('history') },
  { id: 'edit.cut', label: 'Cut', group: 'Edit', icon: <IconCut />, keys: 'mod+x', run: c.cut },
  { id: 'edit.copy', label: 'Copy', group: 'Edit', icon: <IconCopy />, keys: 'mod+c', when: () => c.hasSelection() && !getSelection()?.toString(), run: c.copy },
  { id: 'edit.paste', label: 'Paste', group: 'Edit', keys: 'mod+v', when: c.canPaste, run: () => c.paste() },
  { id: 'edit.duplicate', label: 'Duplicate notes', group: 'Edit', keys: 'mod+d', run: c.duplicate },
  { id: 'edit.all', label: 'Select all notes in the channel', group: 'Edit', keys: 'mod+a', run: c.selectAll },
  { id: 'edit.none', label: 'Clear the selection', group: 'Edit', keys: 'mod+shift+a', run: c.clearSelection },

  { id: 'notes.up', label: 'Transpose up a semitone', group: 'Notes', keys: 'mod+up', run: () => c.transpose(1) },
  { id: 'notes.down', label: 'Transpose down a semitone', group: 'Notes', keys: 'mod+down', run: () => c.transpose(-1) },
  { id: 'notes.octaveUp', label: 'Transpose up an octave', group: 'Notes', keys: 'mod+shift+up', run: () => c.transpose(12) },
  { id: 'notes.octaveDown', label: 'Transpose down an octave', group: 'Notes', keys: 'mod+shift+down', run: () => c.transpose(-12) },
  { id: 'notes.quantise', label: 'Quantise to the grid', group: 'Notes', keys: 'mod+u', run: () => c.quantise(studio().snap) },
  { id: 'notes.halfQuantise', label: 'Quantise halfway', group: 'Notes', run: () => c.quantise(studio().snap, 0.5) },
  { id: 'notes.join', label: 'Join notes', group: 'Notes', keys: 'mod+j', run: c.joinNotes },
  { id: 'notes.reverse', label: 'Reverse', group: 'Notes', run: c.reverseNotes },
  { id: 'notes.invert', label: 'Invert', group: 'Notes', run: c.invertNotes },
  { id: 'notes.half', label: 'Half length', group: 'Notes', run: () => c.stretchNotes(0.5) },
  { id: 'notes.double', label: 'Double length', group: 'Notes', run: () => c.stretchNotes(2) },
  { id: 'notes.louder', label: 'Louder', group: 'Notes', run: () => c.scaleVelocity(1.12) },
  { id: 'notes.softer', label: 'Softer', group: 'Notes', run: () => c.scaleVelocity(0.89) },
  { id: 'notes.ramp', label: 'Ramp velocity', group: 'Notes', run: c.rampVelocity },
  { id: 'notes.vary', label: 'Vary velocity', group: 'Notes', run: () => c.varyVelocity(0.08) },

  { id: 'channel.add', label: 'Add a sampled channel', group: 'Channel', run: () => c.addChannel({ sample: 'grand' }) },
  { id: 'channel.drums', label: 'Add a drum kit', group: 'Channel', run: () => (c.addChannel({ sample: DRUM_KIT }), showPanel('drums')) },
  { id: 'channel.metal', label: 'Add guitar, bass or kick…', group: 'Channel', run: () => showDialog('metal') },
  { id: 'channel.synth', label: 'Add a synth channel', group: 'Channel', run: () => c.addChannel({ patch: 'subtractive' }) },
  { id: 'channel.duplicate', label: 'Duplicate channel', group: 'Channel', run: () => c.duplicateChannel() },
  { id: 'channel.up', label: 'Move channel up', group: 'Channel', keys: 'alt+shift+up', run: () => c.moveChannel(studio().channel, studio().channel - 1) },
  { id: 'channel.down', label: 'Move channel down', group: 'Channel', keys: 'alt+shift+down', run: () => c.moveChannel(studio().channel, studio().channel + 1) },
  { id: 'channel.mute', label: 'Mute channel', group: 'Channel', keys: 'alt+m', run: () => toggleMute('channels', studio().channel) },
  { id: 'channel.solo', label: 'Solo channel', group: 'Channel', keys: 'alt+s', run: () => toggleSolo('channels', studio().channel) },
  { id: 'channel.delete', label: 'Delete channel', group: 'Channel', icon: <IconTrash />, tone: 'danger', run: deleteChannel },

  { id: 'pattern.add', label: 'Add pattern', group: 'Pattern', keys: 'alt+n', run: () => c.addBlock() },
  { id: 'pattern.repeat', label: 'Repeat pattern', group: 'Pattern', keys: 'alt+r', run: () => c.duplicateBlock(true) },
  { id: 'pattern.duplicate', label: 'Duplicate as a new pattern', group: 'Pattern', keys: 'alt+d', run: () => c.duplicateBlock(false) },
  { id: 'pattern.fill', label: 'Repeat to the end of the song', group: 'Pattern', run: c.fillChannel },
  { id: 'pattern.unique', label: 'Make pattern unique', group: 'Pattern', keys: 'alt+u', run: c.uniqueBlock },
  { id: 'pattern.split', label: 'Split at the cursor', group: 'Pattern', keys: 'alt+x', run: () => c.splitAt() },
  { id: 'pattern.join', label: 'Join with the next pattern', group: 'Pattern', keys: 'alt+j', run: c.joinBlock },
  { id: 'pattern.loop', label: 'Loop pattern', group: 'Pattern', keys: 'alt+l', run: c.loopBlock },
  { id: 'pattern.clear', label: 'Replace with silence', group: 'Pattern', run: () => c.removeBlock(true) },
  { id: 'pattern.delete', label: 'Delete pattern', group: 'Pattern', icon: <IconTrash />, tone: 'danger', run: () => c.removeBlock() },
  { id: 'pattern.clean', label: 'Remove unused patterns', group: 'Pattern', run: c.cleanUp },
  { id: 'bars.insert', label: 'Insert bars', group: 'Pattern', run: c.insertBarsHere },
  { id: 'bars.delete', label: 'Delete bars', group: 'Pattern', run: c.deleteBarsHere },

  { id: 'play.toggle', label: 'Play or pause', group: 'Transport', icon: <IconPlay />, keys: 'space', when: spaceIsFree, run: playOrPause },
  { id: 'play.stop', label: 'Stop', group: 'Transport', icon: <IconStop />, keys: 'shift+space', when: spaceIsFree, run: () => engine.stop() },
  { id: 'play.start', label: 'Go to the start', group: 'Transport', icon: <IconSkipBack />, keys: 'mod+home', run: () => engine.seek(0) },
  { id: 'play.cursor', label: 'Play from the cursor', group: 'Transport', keys: 'mod+enter', run: () => engine.play(studio().cursor.step) },
  { id: 'play.loop', label: 'Loop', group: 'Transport', icon: <IconRepeat />, keys: 'alt+shift+l', run: toggle('loopOn') },
  { id: 'play.loopSelection', label: 'Loop the selection', group: 'Transport', run: c.loopSelection },
  { id: 'play.record', label: 'Record', group: 'Transport', icon: <IconRecord />, keys: 'alt+shift+r', run: toggleRecord },
  { id: 'play.keep', label: 'Keep what was just played', group: 'Transport', icon: <IconHistory />, keys: 'alt+shift+k', run: keepPhrase },
  { id: 'play.metronome', label: 'Metronome', group: 'Transport', icon: <IconMetronome />, keys: 'alt+shift+m', run: toggle('metronome') },
  { id: 'play.count', label: 'Count in before recording', group: 'Transport', run: toggle('countIn') },
  { id: 'play.follow', label: 'Follow the playhead', group: 'Transport', keys: 'alt+f', run: toggle('follow') },

  ...(Object.keys(PANELS) as PanelId[]).map((id, i): Action => ({
    ...{ id: 'view.' + id, label: `Show ${PANELS[id].title.toLowerCase()}`, group: 'View', icon: panel(id)!.icon, run: () => showPanel(id) },
    ...(i < 9 ? { keys: `alt+${i + 1}` } : {}),
  })),
  ...Object.entries(WORKSPACES).map(([id, w]): Action => ({ id: 'workspace.' + id, label: `${w.label} workspace`, group: 'View', run: () => openWorkspace(id) })),
  ...(Object.keys(LOOKS) as Look[]).map((id): Action => ({ id: 'look.' + id, label: `${LOOKS[id]} look`, group: 'View', run: () => setLook(id) })),
  { id: 'view.appearance', label: 'Appearance…', group: 'View', icon: <IconSettings />, run: () => showDialog('appearance') },
  { id: 'view.reset', label: 'Reset view', group: 'View', icon: <IconRotateCcw />, run: resetView },
  { id: 'help.shortcuts', label: 'Keyboard shortcuts', group: 'Help', icon: <IconSearch />, keys: 'mod+/', run: () => showDialog('shortcuts') },
  { id: 'help.about', label: 'Samples and rights', group: 'Help', run: () => showDialog('about') },
]
export const ACTIONS: Record<string, Action> = Object.fromEntries(list.map((a) => [a.id, a]))
export const keysOf = (id: string) => {
  const { keys } = ACTIONS[id]!
  return Array.isArray(keys) ? keys[0] : keys
}


/** Keep a page-wide editing key out of dialogs, where it would act on a score nobody can see. */
const free = () => !document.querySelector('[role="dialog"],[role="alertdialog"]')

export function ActionRegistry() {
  const demos = useSession((s) => s.demos)
  const projects = useSession((s) => s.projects)
  const shortcuts = useMemo(
    () =>
      list.flatMap((a): ShortcutCommand[] =>
        a.keys
          ? [{ id: a.id, label: a.label, group: a.group, keys: a.keys, run: () => void a.run(), when: () => free() && (a.when?.() ?? true) }]
          : [],
      ),
    [],
  )
  useShortcutCommands(shortcuts)
  const commands = useMemo(
    (): PaletteCommand[] => [
      ...list.map((a) => ({
        ...{ id: a.id, label: a.label, group: a.group, run: a.run },
        ...(a.icon ? { icon: a.icon } : {}),
        ...(a.keys ? { shortcut: keysOf(a.id)!, shortcutDisplayOnly: true } : {}),
        ...(a.tone ? { tone: a.tone } : {}),
      })),
      ...projects.map((p) => ({ id: 'project:' + p.id, label: p.title, group: 'Projects', run: () => openProject(p.id) })),
      ...demos.map((d) => ({ id: 'demo:' + d.id, label: d.title, detail: `${d.source}, ${d.group}`, group: 'Demos', run: () => openDemo(d.id) })),
    ],
    [demos, projects],
  )
  usePaletteCommands(commands)
  return null
}

