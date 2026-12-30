import { readFileSync } from 'node:fs'
import { expect, menu, test, wav } from './studio'

test('re-amps a local take through the shipped WebAssembly worker to WAV and MP3', async ({ studio: page }) => {
  await menu(page, 'File', /Re-amp with NAM/)
  const dialog = page.getByRole('dialog')
  const choose = async (name: string, file: string, buffer: Buffer) => {
    const waiting = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name }).click()
    await (await waiting).setFiles({ name: file, mimeType: file.endsWith('.nam') ? 'application/json' : 'audio/wav', buffer })
  }
  const run = () => dialog.getByRole('button', { name: 'Re-amp', exact: true }).click()
  await choose('Choose dry take', 'test.wav', wav(330, 0.5))
  await choose('Choose amp model', 'broken.nam', Buffer.from('invalid'))
  await run()
  await expect(dialog.getByRole('alert')).toContainText(/valid .*model/)
  const model = {
    version: '0.5.4', sample_rate: 48000, architecture: 'Linear',
    config: { receptive_field: 1, bias: false }, weights: [0.5],
  }
  await choose('Choose amp model', 'test.nam', Buffer.from(JSON.stringify(model)))
  const download = async () => {
    await run()
    await expect(dialog).toContainText('48000 Hz')
    const waiting = page.waitForEvent('download')
    await dialog.getByRole('button', { name: 'Download' }).click()
    return readFileSync(await (await waiting).path())
  }
  const audio = await download()
  expect(audio.readUInt16LE(22)).toBe(1)
  expect(audio.readUInt32LE(24)).toBe(48000)
  expect(audio.readUInt16LE(34)).toBe(24)
  expect(audio.length).toBe(44 + 24000 * 3)
  let peak = 0
  for (let i = 44; i < audio.length; i += 3) peak = Math.max(peak, Math.abs(audio.readIntLE(i, 3)) / 8388608)
  expect(peak).toBeGreaterThan(0.1)
  expect(peak).toBeLessThan(0.2)
  await dialog.getByRole('combobox', { name: 'Format' }).click()
  await page.getByRole('option', { name: /MP3/ }).click()
  const mp3 = await download()
  expect(mp3.length).toBeGreaterThan(12000)
  expect(mp3.readUInt16BE(0) & 0xffe0).toBe(0xffe0)
})
