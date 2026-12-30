import { Menubar, type MenubarEntryOrSkip, type MenubarMenu } from 'glass-ux/menubar'
import { useMemo } from 'react'
import { ACTIONS, keysOf } from './actions'
import { canPaste } from './commands'
import { PANELS, WORKSPACES, type PanelId } from './panels'
import { openDemo, openProject, useSession } from './session'
import { useLive } from './live'
import { LOOKS, setLook, useLook, type Look } from './look'
import { useStudio } from './store'
import { hidePanel, isOpen, openWorkspace, resetView, showPanel, useUi } from './ui-state'

const item = (id: string, disabledReason?: string | false | null): MenubarEntryOrSkip => {
  const { label, icon, tone, run } = ACTIONS[id]!
  const shortcut = keysOf(id)
  return {
    ...{ id, label, commandId: id, onSelect: () => void run(), disabledReason: disabledReason || null },
    ...(icon ? { icon } : {}),
    ...(tone ? { tone } : {}),
    ...(shortcut ? { shortcut } : {}),
  }
}
const check = (id: string, checked: boolean, change: (on: boolean) => void): MenubarEntryOrSkip => {
  const shortcut = keysOf(id)
  return { kind: 'check', id, label: ACTIONS[id]!.label.replace(/^Show (.)/, (_, c: string) => c.toUpperCase()), checked, onCheckedChange: change, commandId: id, ...(shortcut ? { shortcut } : {}) }
}

export function StudioMenus() {
  const demos = useSession((s) => s.demos)
  const projects = useSession((s) => s.projects)
  const past = useStudio((s) => s.past.at(-1)?.label)
  const future = useStudio((s) => s.future[0]?.label)
  const picked = useStudio((s) => s.notes.length > 0 || s.range !== null)
  const channels = useStudio((s) => s.doc.song.channels.length)
  const { loopOn, metronome, countIn, follow, armed } = useStudio()
  const kept = useLive((s) => s.kept > 0)
  const layout = useUi((s) => s.layout)
  const look = useLook((s) => s.look)
  const menus = useMemo((): MenubarMenu[] => {
    const none = !picked && 'Select notes first'
    const noChannel = !channels && 'Add a channel first'
    const groups = [...new Set(demos.map((d) => d.group))]
    const undo = ACTIONS['edit.undo']!
    const redo = ACTIONS['edit.redo']!
    return [
      {
        ...{ id: 'file', label: 'File' },
        items: [
          item('file.new'),
          {
            ...{ kind: 'submenu', id: 'file.open', label: 'Open project', disabledReason: projects.length ? null : 'Projects you change are saved here' },
            items: projects.slice(0, 20).map((p) => ({ id: p.id, label: p.title, onSelect: () => void openProject(p.id) })),
          },
          {
            ...{ kind: 'submenu', id: 'file.demo', label: 'Open demo' },
            items: groups.map((g) => ({
              ...{ kind: 'submenu' as const, id: 'demo-' + g, label: g },
              items: demos.filter((d) => d.group === g).map((d) => ({ id: d.id, label: d.title, onSelect: () => void openDemo(d.id) })),
            })),
          },
          item('file.import'),
          item('file.copy'),
          { kind: 'separator', id: 'file-1' },
          item('file.song'),
          item('file.export'),
          item('file.nam'),
          item('file.code'),
          { kind: 'group', id: 'file-2', label: 'Sheet music', items: ['file.print', 'file.musicxml', 'file.tab'].map((i) => item(i, noChannel)) },
        ],
      },
      {
        ...{ id: 'edit', label: 'Edit' },
        items: [
          { ...(item('edit.undo', !past && 'Nothing to undo') as object), label: past ? `Undo ${past.toLowerCase()}` : undo.label } as MenubarEntryOrSkip,
          { ...(item('edit.redo', !future && 'Nothing to redo') as object), label: future ? `Redo ${future.toLowerCase()}` : redo.label } as MenubarEntryOrSkip,
          item('edit.history', !past && !future && 'No changes yet'),
          { kind: 'separator', id: 'edit-1' },
          item('edit.cut', none),
          item('edit.copy', none),
          item('edit.paste', !canPaste() && 'Copy notes first'),
          item('edit.duplicate', none),
          item('edit.all'),
          item('edit.none', none),
        ],
      },
      {
        ...{ id: 'notes', label: 'Notes' },
        items: [
          { kind: 'group', id: 'n1', label: 'Pitch', items: ['notes.up', 'notes.down', 'notes.octaveUp', 'notes.octaveDown', 'notes.invert'].map((i) => item(i, none)) },
          { kind: 'group', id: 'n2', label: 'Time', items: ['notes.quantise', 'notes.halfQuantise', 'notes.join', 'notes.reverse', 'notes.half', 'notes.double'].map((i) => item(i, none)) },
          { kind: 'group', id: 'n3', label: 'Velocity', items: ['notes.louder', 'notes.softer', 'notes.ramp', 'notes.vary'].map((i) => item(i, none)) },
        ],
      },
      {
        ...{ id: 'channel', label: 'Channel' },
        items: [
          item('channel.add'),
          item('channel.drums'),
          item('channel.synth'),
          item('channel.metal'),
          ...['channel.duplicate', 'channel.up', 'channel.down', 'channel.mute', 'channel.solo'].map((i) => item(i, noChannel)),
          { kind: 'separator', id: 'channel-1' },
          item('channel.delete', noChannel),
        ],
      },
      {
        ...{ id: 'pattern', label: 'Pattern' },
        items: [
          ...['pattern.add', 'pattern.repeat', 'pattern.duplicate', 'pattern.fill', 'pattern.unique', 'pattern.split', 'pattern.join', 'pattern.loop'].map((i) => item(i, noChannel)),
          { kind: 'group', id: 'p2', label: 'Bars', items: [item('bars.insert'), item('bars.delete')] },
          { kind: 'separator', id: 'p3' },
          item('pattern.clean'),
          item('pattern.clear', noChannel),
          item('pattern.delete', noChannel),
        ],
      },
      {
        ...{ id: 'transport', label: 'Transport' },
        items: [
          item('play.toggle'),
          item('play.stop'),
          item('play.cursor'),
          item('play.start'),
          { kind: 'separator', id: 't1' },
          ...(
            [
              ['play.loop', loopOn],
              ['play.record', armed],
              ['play.metronome', metronome],
              ['play.count', countIn],
              ['play.follow', follow],
            ] as const
          ).map(([id, on]) => check(id, on, () => void ACTIONS[id]!.run())),
          item('play.keep', !kept && 'Play something first'),
          item('play.loopSelection'),
        ],
      },
      {
        ...{ id: 'view', label: 'View' },
        items: [
          {
            ...{ kind: 'group', id: 'v1', label: 'Panels' },
            items: (Object.keys(PANELS) as PanelId[]).map((id) => check('view.' + id, isOpen(layout, id), (on) => (on ? showPanel(id) : hidePanel(id)))),
          },
          { kind: 'group', id: 'v2', label: 'Workspaces', items: Object.entries(WORKSPACES).map(([id, w]) => ({ id: 'workspace.' + id, label: w.label, onSelect: () => openWorkspace(id) })) },
          { kind: 'radio', id: 'v3', label: 'Look', value: look, onValueChange: (id) => setLook(id as Look), options: Object.entries(LOOKS).map(([value, label]) => ({ value, label })) },
          { kind: 'separator', id: 'v4' },
          item('view.appearance'),
          { id: 'view.reset', label: 'Reset', icon: ACTIONS['view.reset']!.icon, onSelect: resetView },
        ],
      },
      { id: 'help', label: 'Help', items: [item('help.shortcuts'), item('help.about')] },
    ]
  }, [demos, projects, past, future, picked, channels, loopOn, metronome, countIn, follow, armed, kept, layout, look])
  return <Menubar aria-label="Studio" menus={menus} size="sm" />
}
