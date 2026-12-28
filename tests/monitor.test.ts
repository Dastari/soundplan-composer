import { produce } from 'immer'
import { describe, expect, it } from 'vitest'
import { blankSong } from '../src/model/song'
import { isHeard, renderingOf, studio, type Rendering } from '../src/studio/store'

const monitor = (soloed: number[] = [], muted: number[] = []) => ({ soloed, muted })
/** Three channels, the last of them written to play beside the recording, and two recorded layers. */
const state = (source: Rendering, channels = monitor(), layers = monitor(), recorded = true) => ({
  ...{ source, channels, layers },
  doc: {
    ...studio().doc,
    song: produce(blankSong(), (d) => {
      const one = d.channels[0]!
      d.channels = [one, { ...one }, { ...one, alongside: true }]
      if (recorded) d.recording = [{ name: 'Mix', clips: [] }, { name: 'Drone', clips: [] }] as never
    }),
  },
})
const heard = (s: ReturnType<typeof state>) => [
  [0, 1, 2].filter((i) => isHeard(s, 'channels', i)),
  [0, 1].filter((i) => s.doc.song.recording && isHeard(s, 'layers', i)),
]
describe('what is heard', () => {
  it('follows what plays, and the channels written to play beside a recording', () => {
    expect(heard(state('notes'))).toEqual([[0, 1, 2], []])
    expect(heard(state('recording'))).toEqual([[2], [0, 1]])
    expect(heard(state('both'))).toEqual([[0, 1, 2], [0, 1]])
    expect(heard(state('recording', monitor(), monitor(), false))).toEqual([[0, 1, 2], []])
  })
  it('is only what is soloed, whatever plays', () => {
    for (const source of ['notes', 'recording', 'both'] as const) {
      expect(heard(state(source, monitor([1])))).toEqual([[1], []])
      expect(heard(state(source, monitor(), monitor([0])))).toEqual([[], [0]])
      expect(heard(state(source, monitor([1], [1]), monitor([0])))).toEqual([[1], [0]])
    }
  })
  it('leaves out what is muted', () => {
    expect(heard(state('both', monitor([], [0]), monitor([], [1])))).toEqual([[1, 2], [0]])
    expect(heard(state('recording', monitor([], [2])))).toEqual([[], [0, 1]])
  })
  it('runs what that needs and no more', () => {
    expect((['notes', 'recording', 'both'] as const).map((source) => renderingOf(state(source)))).toEqual(['notes', 'recording', 'both'])
    expect(renderingOf(state('recording', monitor([0])))).toBe('both')
    expect(renderingOf(state('notes', monitor([0])))).toBe('notes')
    expect(renderingOf(state('notes', monitor(), monitor([1])))).toBe('both')
    // The recording cannot silence the channel beside it, so the channels have to run by themselves.
    expect(renderingOf(state('recording', monitor([], [2])))).toBe('both')
    expect(renderingOf(state('recording', monitor([], [0])))).toBe('recording')
    expect(renderingOf(state('recording', monitor([0]), monitor(), false))).toBe('notes')
  })
})
