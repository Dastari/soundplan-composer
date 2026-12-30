import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import type { InstrumentMap, SongSource } from 'soundplan'
import { expect, menu, test, wav, workspace } from './studio'

const save = async (page: Page, bundle = false) => {
  await menu(page, 'File', /^Export/)
  const dialog = page.getByRole('dialog')
  if (bundle) await dialog.getByRole('radio', { name: 'Bundle' }).or(dialog.getByRole('button', { name: 'Bundle' })).first().click()
  const waiting = page.waitForEvent('download')
  await dialog.getByRole('button', { name: bundle ? 'Export' : 'Render', exact: true }).click()
  const bytes = readFileSync(await (await waiting).path())
  await page.keyboard.press('Escape')
  return bytes
}
const project = async (page: Page) => {
  const files = unzipSync(await save(page, true))
  const info = JSON.parse(strFromU8(files['project.json']!)) as { score: string; instruments: InstrumentMap }
  const song = JSON.parse(strFromU8(files[info.score]!)) as SongSource
  return { files, song, instruments: info.instruments }
}

test('a piano sample can be amped, edited, auditioned and bypassed in Mix and rendered both ways', async ({ studio: page }) => {
  // Transport meters pause when stopped. Read the real output for the keyboard audition.
  const meter = await page.evaluateHandle(() => {
    const taps: AnalyserNode[] = []
    AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
      apply(connect, node, args) {
        const result = Reflect.apply(connect, node, args)
        if (args[0] instanceof AudioDestinationNode) {
          const tap = node.context.createAnalyser() as AnalyserNode
          Reflect.apply(connect, node, [tap])
          taps.push(tap)
        }
        return result
      },
    })
    return taps
  })
  const song = {
    name: 'amp', bpm: 120, swing: 0, stepsPerBeat: 4, beatsPerBar: 4, loopBars: 1, humanize: 0, masterGainDb: -6,
    channels: [{ sample: 'grand', patch: 'pluck', vol: 0.7, patterns: ['a'] }],
    patterns: { a: { steps: 16, notes: [[0, 'C4', 12, 0.8]] } },
  }
  const chooser = page.waitForEvent('filechooser')
  await menu(page, 'File', /^Import/)
  await (await chooser).setFiles({ name: 'amp.song.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) })
  await workspace(page, 'Mix')
  const amp = page.locator('.mixer-strips').getByRole('button', { name: /^Amp and distortion on/ })
  await amp.click()
  await page.getByRole('button', { name: 'Amp + cabinet', exact: true }).click()
  await page.getByRole('slider', { name: 'Drive', exact: true }).press('ArrowDown')
  await page.getByRole('button', { name: 'Distortion', exact: true }).click()
  await page.getByRole('button', { name: 'Hear sample' }).click()
  const level = () => page.locator('.level').evaluateAll((all) => Math.max(...all.map((el) => Number(getComputedStyle(el).getPropertyValue('--level')) || 0)))
  await expect.poll(() => meter.evaluate((taps) => taps.some((tap) => {
    const data = new Float32Array(tap.fftSize)
    tap.getFloatTimeDomainData(data)
    return data.some((x) => Math.abs(x) > 0.0001)
  }))).toBe(true)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(level).toBeGreaterThan(0.005)
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click()
  const wet = await save(page)
  await amp.click()
  await page.getByRole('button', { name: 'Bypass', exact: true }).click()
  await page.keyboard.press('Escape')
  const dry = await save(page)
  expect(wet.length).toBe(dry.length)
  let power = 0, delta = 0
  for (let i = 44; i < dry.length - 3; i += 6) {
    power += dry.readIntLE(i, 3) ** 2
    delta += (wet.readIntLE(i, 3) - dry.readIntLE(i, 3)) ** 2
  }
  expect(power).toBeGreaterThan(0)
  expect(delta / power).toBeGreaterThan(0.05)
})

test('one pad gets an independent amp channel with all of its takes and the original kit stays intact', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  await workspace(page, 'Record')
  await page.getByRole('tab', { name: 'Drum kit' }).click()
  await page.getByRole('button', { name: 'Add a drum kit' }).click()
  await page.getByRole('button', { name: 'Kick, C2' }).click()
  await page.getByRole('button', { name: 'Amp this pad on a new channel' }).click()
  const { instruments, song } = await project(page)
  const isolated = song.channels.at(-1)!
  expect(song.channels.at(-2)?.sample).toBe('drumKit')
  expect(isolated.inserts?.map((x) => x.type)).toEqual(['highGain', 'cabinet'])
  const zones = instruments[isolated.sample!]!.zones!
  expect(zones.length).toBeGreaterThan(1)
  expect(zones.every((z) => z.root === 36)).toBe(true)
})

test('an imported sample can use its own amp without duplicating its file', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  await workspace(page, 'Sound design')
  await page.getByRole('tab', { name: 'Audio', exact: true }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Import audio', exact: true }).click()
  await (await chooser).setFiles({ name: 'mono.wav', mimeType: 'audio/wav', buffer: wav(440) })
  await page.getByRole('button', { name: 'Amp mono.wav on a new channel' }).click()
  await page.getByRole('button', { name: 'Hear this sample', exact: true }).click()
  const { instruments, song, files } = await project(page)
  const isolated = song.channels.at(-1)!
  expect(isolated.inserts?.map((x) => x.type)).toEqual(['highGain', 'cabinet'])
  const file = instruments[isolated.sample!]!.zones![0]!.file
  expect(Object.keys(files).filter((name) => name.endsWith(file))).toHaveLength(1)
})
