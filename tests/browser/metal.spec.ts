import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import type { SongSource } from 'soundplan'
import { expect, menu, test } from './studio'

test('writes, undoes, plays and bundles an upstroke as dry single notes', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  const names = page.locator('.arrange-name')
  await expect(names).toHaveCount(3)
  await menu(page, 'Channel', /Add guitar/)
  const dialog = page.getByRole('dialog')
  const add = dialog.getByRole('button', { name: 'Add notes' })
  const frets = dialog.getByRole('textbox', { name: 'Frets' })
  await frets.fill('x x')
  await expect(add).toBeDisabled()
  await frets.fill('2 2 2')
  await dialog.getByRole('combobox', { name: 'Pick', exact: true }).click()
  await page.getByRole('option', { name: 'Upstroke' }).click()
  const rake = dialog.getByRole('spinbutton', { name: 'Rake' }).or(dialog.getByRole('textbox', { name: 'Rake' }))
  await rake.fill('1')
  await rake.press('Enter')
  await expect(dialog).toContainText('E3 · B2 +1 · E2 +2')
  await add.click()
  await expect(names).toHaveCount(4)
  await page.keyboard.press('Control+z')
  await expect(names).toHaveCount(3)
  await page.keyboard.press('Control+Shift+z')
  await expect(names).toHaveCount(4)
  await expect(page.getByText('No problems')).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => page.locator('.level').evaluateAll((all) =>
    Math.max(...all.map((el) => Number(getComputedStyle(el).getPropertyValue('--level')) || 0)))).toBeGreaterThan(0.01)
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click()
  await menu(page, 'File', /^Export/)
  await dialog.getByRole('radio', { name: 'Bundle' }).or(dialog.getByRole('button', { name: 'Bundle' })).first().click()
  const waiting = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Export', exact: true }).click()
  const files = unzipSync(readFileSync(await (await waiting).path()))
  const score = JSON.parse(strFromU8(files[Object.keys(files).find((k) => k.endsWith('.song.json'))!]!)) as SongSource
  const guitar = score.channels.at(-1)!
  expect(guitar.inserts?.map((i) => i.type)).toContain('highGain')
  expect(score.patterns[guitar.patterns[0] as string]!.notes.map(([step, pitch]) => [step, pitch])).toEqual([[0, 'E3'], [1, 'B2'], [2, 'E2']])
  expect(Object.keys(files).filter((k) => k.startsWith('samples/up-pick-'))).toHaveLength(3)
})

test('creates a playable lead, bass and kick and shows NAM redistribution terms', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  const dialog = page.getByRole('dialog')
  for (const [i, sound] of ['Sustained lead', 'Picked bass', 'Kick drum'].entries()) {
    await menu(page, 'Channel', /Add guitar/)
    await dialog.getByRole('combobox', { name: 'Sound' }).click()
    await page.getByRole('option', { name: sound }).click()
    await dialog.getByRole('button', { name: 'Add notes' }).click()
    await expect(page.locator('.arrange-name')).toHaveCount(4 + i)
    await expect(page.getByText('No problems')).toBeVisible()
  }
  await menu(page, 'Help', /Samples and rights/)
  await dialog.getByText(/NAM re-amping/).click()
  await expect(dialog).toContainText('nam-rs')
  await expect(dialog).toContainText('Permission is hereby granted')
})
