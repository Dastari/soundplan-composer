import { produce } from 'immer'
import { expect, it } from 'vitest'
import { readBundle, writeBundle } from '../src/model/bundle'
import { blankSong, plainSong, type Doc } from '../src/model/song'
import { addDrive, bypassDrive, restoreDrive, type AmpStrip } from '../src/model/strip'

it('bypasses only the drive stages and restores all settings and automation after reopening a project', async () => {
  const doc: Doc = {
    title: 'Amp', instruments: {}, conditions: [],
    song: { ...blankSong(), channels: [{
      patch: 'pluck', sample: 'grand', patterns: [], vol: 0.5,
      inserts: [{ type: 'highGain', drive: 34 }, { type: 'cabinet', presence: 4 }, { type: 'eq', hz: 350, db: -2 }, { type: 'saturation', drive: 3 }],
      parallel: { mix: 0.25, inserts: [{ type: 'amp', drive: 6 }] },
      automation: { '0.drive': [[0, 10], [8, 24]], '2.db': [[0, -2]], '3.drive': [[0, 3]], volume: [[0, 0.6]] },
    }] },
  }
  const off = produce(doc, (d) => bypassDrive(d.song.channels[0]! as AmpStrip))
  const dry = plainSong(off.song).channels[0]!
  expect(dry).not.toHaveProperty('parkedDrive')
  expect(dry.inserts).toEqual([{ type: 'eq', hz: 350, db: -2 }])
  expect(dry.parallel).toEqual({ mix: 0.25, inserts: [] })
  expect(dry.automation).toEqual({ '0.db': [[0, -2]], volume: [[0, 0.6]] })
  const blob = await writeBundle(off, { samples: false, packed: false, recordings: false })
  const saved = readBundle(new Uint8Array(await blob.arrayBuffer())).doc
  const on = produce(saved, (d) => restoreDrive(d.song.channels[0]! as AmpStrip))
  expect(on.song.channels).toEqual(doc.song.channels)
})

it('routes the preset into a fully wet parallel chain while keeping the main strip intact', () => {
  const channel: AmpStrip = { inserts: [{ type: 'width', width: 1.2 }], parallel: { mix: 1, inserts: [] } }
  addDrive(channel, 'stack')
  addDrive(channel, 'distortion')
  expect(channel.parallel?.inserts?.map((x) => x.type)).toEqual(['highGain', 'cabinet', 'saturation'])
  expect(channel.inserts).toEqual([{ type: 'width', width: 1.2 }])
})
