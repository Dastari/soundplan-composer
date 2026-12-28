import { closePanel, openPanel, parsePaneLayout, panelsOf, type PaneLayoutState, type PaneNode } from 'glass-ux/pane-layout'
import { create } from 'zustand'
import { WORKSPACES, type PanelId } from './workspaces'

export type DialogName = 'export' | 'song' | 'appearance' | 'shortcuts' | 'encounter' | 'code' | 'history' | 'about'
interface UiState {
  layout: PaneLayoutState
  dialog: DialogName | null
  /** Counts workspaces opened on a phone, where one panel fills the screen and each workspace has its own. */
  visit: number
}
const key = 'soundplan-composer.layout.v1'
const saved = () => {
  try {
    return parsePaneLayout(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return null
  }
}
export const useUi = create<UiState>(() => ({ layout: saved() ?? WORKSPACES.compose!.layout(), dialog: null, visit: 0 }))
export function setLayout(layout: PaneLayoutState) {
  useUi.setState({ layout })
  try {
    localStorage.setItem(key, JSON.stringify(layout))
  } catch {
    // Private browsing. The layout lasts for this visit.
  }
}
export function openWorkspace(id: string) {
  setLayout(WORKSPACES[id]!.layout())
  if (matchMedia('(max-width: 48rem)').matches) useUi.setState((s) => ({ visit: s.visit + 1 }))
}
export const showPanel = (id: PanelId) => setLayout(openPanel(useUi.getState().layout, id))
export const hidePanel = (id: PanelId) => setLayout(closePanel(useUi.getState().layout, id))
export const isOpen = (layout: PaneLayoutState, id: PanelId) => panelsOf(layout.root).includes(id)
/** On screen, in front of the others in its stack. */
export function isVisible(id: PanelId): boolean {
  const { layout } = useUi.getState()
  const find = (node: PaneNode): boolean =>
    node.type === 'stack' ? node.active === id && !node.collapsed && (!layout.maximised || layout.maximised === node.id) : node.children.some(find)
  return find(layout.root)
}
export const showDialog = (dialog: DialogName | null) => useUi.setState({ dialog })
