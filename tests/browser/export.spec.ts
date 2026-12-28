import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { demo, expect, menu, test } from './studio'

const save = async (page: Page, button: string) => {
  const waiting = page.waitForEvent('download', { timeout: 30_000 })
  await page.getByRole('dialog').getByRole('button', { name: button, exact: true }).click()
  const file = await waiting
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }
}
const pick = async (page: Page, name: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name }).click()
  await page.getByRole('option', { name: option }).click()
}

test('renders a WAV and an MP3 of the notes', async ({ studio: page }) => {
  await demo(page, 'Piano study A')
  await menu(page, 'File', /^Export/)
  if (await page.getByRole('combobox', { name: 'Play' }).isVisible()) await pick(page, 'Play', 'The notes')
  const wav = await save(page, 'Render')
  expect(wav.name).toBe('piano-study-a.wav')
  const seconds = (wav.bytes.length - 44) / (48000 * 6)
  expect(seconds).toBeGreaterThan(39)
  expect(seconds).toBeLessThan(41)
  // It has to be music, not silence.
  let loud = 0
  for (let at = 44; at < wav.bytes.length - 3; at += 6 * 97) loud = Math.max(loud, Math.abs(wav.bytes.readIntLE(at, 3)) / 8388608)
  expect(loud).toBeGreaterThan(0.05)
  await pick(page, 'Format', 'MP3')
  const mp3 = await save(page, 'Render')
  expect(mp3.name).toBe('piano-study-a.mp3')
  expect(mp3.bytes.subarray(0, 3).toString()).toBe('ID3')
  await expect(page.getByRole('dialog')).toContainText('LUFS')
})

test('renders one file per part', async ({ studio: page }) => {
  // Four bars show the same thing as twenty, and a small machine renders them in time.
  const bars = page.getByRole('textbox', { name: 'Song length in bars' })
  await bars.fill('4')
  await bars.press('Enter')
  await menu(page, 'File', /^Export/)
  await page.getByRole('radio', { name: 'Stems' }).or(page.getByRole('button', { name: 'Stems' })).first().click()
  await pick(page, 'Format', 'Ogg Vorbis')
  const { name, bytes } = await save(page, 'Render')
  await expect(page.getByRole('dialog')).toContainText('0:16.')
  expect(name).toBe('last-orange-stems.zip')
  expect(Object.keys(unzipSync(bytes))).toEqual(['01-grand-1.ogg', '02-cellos-2.ogg', '03-grand-3.ogg', '04-harp-4.ogg', '05-violas-5.ogg'])
})

test('takes back a bundle and a MIDI file that it wrote', async ({ studio: page }) => {
  await menu(page, 'File', /^Export/)
  await page.getByRole('radio', { name: 'Bundle' }).or(page.getByRole('button', { name: 'Bundle' })).first().click()
  const zip = await save(page, 'Export')
  const files = Object.keys(unzipSync(zip.bytes))
  expect(files).toEqual(expect.arrayContaining(['last-orange.song.json', 'instruments.json', 'ledger.json', 'project.json']))
  await page.getByRole('radio', { name: 'MIDI' }).or(page.getByRole('button', { name: 'MIDI' })).first().click()
  const midi = await save(page, 'Export')
  await page.keyboard.press('Escape')
  for (const [file, title] of [[zip, 'Last orange'], [midi, 'last-orange']] as const) {
    const chooser = page.waitForEvent('filechooser')
    await menu(page, 'File', /^Import/)
    await (await chooser).setFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.bytes })
    await expect(page.getByText(`${title} imported.`)).toBeVisible()
  }
  await expect(page.locator('.arrange-name')).toHaveCount(5)
})
