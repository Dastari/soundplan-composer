import { readFile } from 'node:fs/promises'
import { demo, expect, menu, test, workspace } from './studio'

test('writes a song as sheet music, and its notes can be picked, moved and undone', async ({ studio: page }) => {
  await workspace(page, 'Score')
  const lines = page.locator('.score-line svg')
  await expect(lines.first()).toBeVisible()
  // Five parts, each on a staff of its own.
  await expect(page.locator('.score-line').first().locator('.score-name')).toHaveText(['Grand 1', 'Cellos', 'Grand 3', 'Harp', 'Violas'])
  const head = page.locator('.score-line [data-note][data-part="0"]').first()
  const place = (await head.boundingBox())!
  await head.click()
  await expect(page.locator('.score-line [data-chosen]').first()).toBeVisible()
  const pitch = page.getByRole('group', { name: 'Sheet music settings' }).locator('.bar-hint')
  await expect(pitch).toHaveText(/^G4, /)
  // Two places up the staff, along the key.
  const [x, y] = [place.x + place.width / 2, place.y + place.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 9, { steps: 6 })
  await page.mouse.up()
  await expect(pitch).toHaveText(/^B4, /)
  await page.getByRole('application', { name: /^Sheet music/ }).press('ArrowUp')
  await expect(pitch).toHaveText(/^C5, /)
  await menu(page, 'Edit', /^Undo/)
  await menu(page, 'Edit', /^Undo/)
  await head.click()
  await expect(pitch).toHaveText(/^G4, /)
})

test('writes a guitar part as tab, in any tuning', async ({ studio: page }) => {
  await demo(page, 'Classical guitar')
  await workspace(page, 'Score')
  const frets = page.locator('.score-line').first().locator('.vf-tabnote text')
  await expect(frets.first()).toBeVisible()
  const before = await frets.allTextContents()
  expect(before.every((t) => /^\(?\d+\)?$/.test(t))).toBe(true)
  await page.getByRole('combobox', { name: 'Tuning' }).click()
  await page.getByRole('option', { name: 'D standard' }).click()
  await expect.poll(() => frets.allTextContents()).not.toEqual(before)
  await page.getByRole('combobox', { name: 'Tab', exact: true }).click()
  await page.getByRole('option', { name: 'Tab only' }).click()
  await expect(page.locator('.vf-stavenote')).toHaveCount(0)
  await expect(frets.first()).toBeVisible()
  // The choice is part of the project.
  await expect(page.locator('.studio-status')).toContainText('Saved')
  await page.reload()
  await workspace(page, 'Score')
  await expect(page.getByRole('combobox', { name: 'Tuning' })).toContainText('D standard')
})

test('prints the score, and saves it for other programs', async ({ studio: page }) => {
  await demo(page, 'Classical guitar')
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute('data-printed', String(document.querySelectorAll('.score-paper svg').length))
  })
  await menu(page, 'File', /^Print sheet music/)
  await expect(page.locator('body')).toHaveAttribute('data-printed', /^[1-9]/)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('heading', { name: 'Classical guitar' })).toBeVisible()
  await expect(page.locator('.studio')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.score-paper')).toHaveCount(0)
  const saved = async (item: RegExp) => {
    const wait = page.waitForEvent('download')
    await menu(page, 'File', item)
    const file = await wait
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') }
  }
  const xml = await saved(/MusicXML/)
  expect(xml.name).toBe('classical-guitar.musicxml')
  expect(xml.text).toContain('<score-partwise')
  const tab = await saved(/text tab/)
  expect(tab.name).toMatch(/tab\.txt$/)
  expect(tab.text).toMatch(/^E\|/m)
})

test('follows the song while it plays', async ({ studio: page }) => {
  await workspace(page, 'Score')
  await expect(page.locator('.score-line svg').first()).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.score-line [data-sounding]').first()).toBeAttached({ timeout: 20_000 })
  const left = () => page.locator('.score-head').evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).e)
  const from = await left()
  await expect.poll(left, { timeout: 20_000 }).toBeGreaterThan(from + 60)
})

test('changes key in the middle of a song', async ({ studio: page }) => {
  await workspace(page, 'Score')
  await expect(page.locator('.score-line svg').first()).toBeVisible()
  const signatures = () => page.locator('.score-line').first().locator('.vf-keysignature').count()
  const before = await signatures()
  const key = page.locator('.display-cell[data-cell="key"]')
  const opening = await key.locator('.display-value').textContent()
  await key.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Key change' }).click()
  const bar = dialog.getByRole('textbox', { name: 'Bar of the key change' })
  await expect(bar).toHaveValue('5')
  await bar.fill('2')
  await bar.press('Enter')
  await dialog.getByRole('combobox', { name: 'Key from bar 2' }).click()
  await page.getByRole('option', { name: 'E major' }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect.poll(signatures).toBeGreaterThan(before)
  // The display names the key of the bar the playhead is in.
  await expect(key).toContainText(opening!)
  await page.getByRole('button', { name: 'Go to the start' }).click()
  await page.getByRole('application', { name: /^Sheet music/ }).press('ArrowRight')
  await key.click()
  await dialog.getByRole('button', { name: 'Remove the key change at bar 2' }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect.poll(signatures).toBe(before)
})
