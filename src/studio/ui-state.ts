import { closePanel, openPanel, parsePaneLayout, panelsOf, type PaneLayoutState, type PaneNode } from 'glass-ux/pane-layout'
import { toast } from 'glass-ux/toast'
import { create } from 'zustand'
import { useScore } from './score'
import { WORKSPACES, type PanelId } from './workspaces'

export type DialogName = 'metal' | 'nam' | 'export' | 'song' | 'appearance' | 'shortcuts' | 'encounter' | 'code' | 'history' | 'about'
interface UiState {
  layout: PaneLayoutState
  dialog: DialogName | null
  /**
   * Going up builds the panels anew. A phone needs that for each workspace it opens, because one panel fills its
   * screen. A reset needs it for the zoom, tabs and switches the panels keep to themselves.
   */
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
  if (matchMedia('(max-width: 48rem)').matches) rebuild()
}
const rebuild = () => useUi.setState((s) => ({ visit: s.visit + 1 }))
/** The view of a first visit. The look and colours are set under Appearance, so they stay. */
export function resetView() {
  const [{ layout }, score] = [useUi.getState(), useScore.getState()]
  const show = (next: PaneLayoutState, sheet: typeof score) => {
    useScore.setState(sheet)
    setLayout(next)
    rebuild()
  }
  show(WORKSPACES.compose!.layout(), useScore.getInitialState())
  toast.success('View reset.', { id: 'view-reset', action: { label: 'Undo', onClick: () => show(layout, score) } })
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
