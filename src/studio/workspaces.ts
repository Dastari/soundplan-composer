// How the workspaces arrange the panels.
import { column, layoutOf, row, sized, stack, type PaneLayoutState } from 'glass-ux/pane-layout'

export type PanelId =
  | 'library' | 'arrange' | 'tracker' | 'piano' | 'score' | 'keys' | 'drums' | 'mixer' | 'automation' | 'adaptive' | 'recording' | 'inspector' | 'instrument' | 'problems'

const side = () => sized(stack('inspector', 'instrument', 'problems'), '19rem')
export const WORKSPACES: Record<string, { label: string; layout: () => PaneLayoutState }> = {
  compose: {
    label: 'Compose',
    layout: () =>
      layoutOf(
        row(
          sized(stack('library'), '16rem'),
          column(sized(stack('arrange'), 5), sized(stack('tracker', 'piano', 'score', 'keys', 'drums', 'automation', 'mixer', 'recording', 'adaptive'), 7)),
          side(),
        ),
      ),
  },
  record: {
    label: 'Record',
    layout: () => layoutOf(row(column(stack('arrange', 'tracker', 'piano'), sized(stack('keys', 'drums'), '23rem')), side())),
  },
  score: {
    label: 'Score',
    layout: () => layoutOf(row(column(stack('score', 'arrange', 'tracker', 'piano'), sized(stack('keys', 'drums'), '14rem')), side())),
  },
  mix: {
    label: 'Mix',
    layout: () => layoutOf(row(column(sized(stack('arrange', 'automation'), 4), sized(stack('mixer'), 8)), side())),
  },
  sound: {
    label: 'Sound design',
    layout: () => layoutOf(row(sized(stack('library'), '16rem'), sized(stack('tracker', 'piano'), 5), sized(stack('instrument', 'inspector'), 5))),
  },
  perform: {
    label: 'Perform',
    layout: () => layoutOf(row(column(sized(stack('arrange'), 4), sized(stack('adaptive', 'recording'), 7)), sized(stack('mixer', 'inspector', 'problems'), '24rem'))),
  },
}
