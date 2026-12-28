// Which panels there are. Each loads when it is first shown.
import {
  IconAutomation, IconBolt, IconFileAudio, IconGrid, IconInspector, IconKeyboard, IconLayers, IconLevels, IconMusic, IconPads, IconPiano, IconStaff, IconWarning, IconWaves,
} from './icons'
import type { PaneDefinition } from 'glass-ux/pane-layout'
import { lazy } from 'react'
import type { PanelId } from './workspaces'

export { WORKSPACES, type PanelId } from './workspaces'

export const PANELS: Record<PanelId, PaneDefinition> = {
  library: { title: 'Library', icon: <IconMusic />, component: lazy(() => import('~/panels/library').then((m) => ({ default: m.LibraryPanel }))), minSize: '12rem' },
  arrange: { title: 'Arrange', icon: <IconLayers />, component: lazy(() => import('~/panels/arrange').then((m) => ({ default: m.Arrange }))), minSize: '8rem' },
  tracker: { title: 'Tracker', icon: <IconGrid />, component: lazy(() => import('~/panels/tracker').then((m) => ({ default: m.Tracker }))), primary: true, minSize: '10rem' },
  piano: { title: 'Piano roll', icon: <IconPiano />, component: lazy(() => import('~/panels/piano-roll').then((m) => ({ default: m.PianoRoll }))), primary: true, minSize: '10rem' },
  score: { title: 'Sheet music', icon: <IconStaff />, component: lazy(() => import('~/panels/score').then((m) => ({ default: m.Score }))), primary: true, minSize: '12rem' },
  keys: { title: 'Keyboard', icon: <IconKeyboard />, component: lazy(() => import('~/panels/keys').then((m) => ({ default: m.Keys }))), primary: true, minSize: '11rem' },
  drums: { title: 'Drum kit', icon: <IconPads />, component: lazy(() => import('~/panels/drums').then((m) => ({ default: m.Drums }))), primary: true, minSize: '12rem' },
  mixer: { title: 'Mixer', icon: <IconLevels />, component: lazy(() => import('~/panels/mixer').then((m) => ({ default: m.Mixer }))), primary: true, minSize: '12rem' },
  automation: { title: 'Automation', icon: <IconAutomation />, component: lazy(() => import('~/panels/automation').then((m) => ({ default: m.Automation }))), primary: true, minSize: '10rem' },
  adaptive: { title: 'Adaptive', icon: <IconBolt />, component: lazy(() => import('~/panels/adaptive').then((m) => ({ default: m.Adaptive }))), primary: true, minSize: '12rem' },
  recording: { title: 'Recordings', icon: <IconFileAudio />, component: lazy(() => import('~/panels/recording').then((m) => ({ default: m.Recording }))), primary: true, minSize: '12rem' },
  inspector: { title: 'Inspector', icon: <IconInspector />, component: lazy(() => import('~/panels/inspector').then((m) => ({ default: m.Inspector }))), minSize: '15rem' },
  instrument: { title: 'Instrument', icon: <IconWaves />, component: lazy(() => import('~/panels/instrument').then((m) => ({ default: m.InstrumentPanel }))), primary: true, minSize: '15rem' },
  problems: { title: 'Problems', icon: <IconWarning />, component: lazy(() => import('~/panels/problems').then((m) => ({ default: m.Problems }))), minSize: '12rem' },
}
export const panel = (id: string): PaneDefinition | null => PANELS[id as PanelId] ?? null
