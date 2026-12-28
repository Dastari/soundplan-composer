import { demo, expect, menu, test, wav, workspace } from './studio'

test('opens on a demo that plays, and stops where it began', async ({ studio: page }) => {
  await expect(page.locator('.studio-title')).toHaveValue('Last orange')
  await expect(page.getByText('No problems')).toBeVisible()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  const clock = page.locator('.display-time')
  await expect.poll(async () => Number((await clock.textContent())!.split(':')[1]), { timeout: 20_000 }).toBeGreaterThan(1.5)
  const loud = () => page.locator('.level').evaluateAll((all) => Math.max(...all.map((e) => Number(getComputedStyle(e).getPropertyValue('--level')) || 0)))
  await expect.poll(loud).toBeGreaterThan(0.2)
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click()
  await expect(clock).toHaveText('0:00.0')
})

test('draws a panel again when its tab comes back', async ({ studio: page }) => {
  const ink = (panel: string) =>
    page.locator(`${panel} canvas`).first().evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      let inked = 0
      for (let i = 3; i < data.length; i += 400) if (data[i]) inked++
      return inked
    })
  const tab = (name: string) => page.getByRole('tab', { name }).click()
  for (let round = 0; round < 2; round++) {
    await tab('Piano roll')
    await expect.poll(() => ink('.roll')).toBeGreaterThan(100)
    await tab('Tracker')
    await expect.poll(() => ink('.tracker-grid')).toBeGreaterThan(100)
  }
})

test('types notes in the tracker, undoes and redoes them', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  const grid = page.getByRole('application', { name: /tracker/i })
  await grid.click({ position: { x: 64, y: 60 } })
  await page.keyboard.press('Control+Home')
  await grid.press('q')
  await grid.press('e')
  await grid.press('t')
  await menu(page, 'Edit', /^History/)
  const history = page.locator('.history li')
  expect(await history.count()).toBeGreaterThanOrEqual(4)
  await history.last().getByRole('button').click()
  await expect(history.last().getByRole('button')).toHaveAttribute('aria-current', 'step')
  await history.first().getByRole('button').click()
  await expect(history.first().getByRole('button')).toHaveAttribute('aria-current', 'step')
})

test('keeps a changed demo as a project of its own across a reload', async ({ studio: page }) => {
  await menu(page, 'File', /^Song settings/)
  await page.getByRole('textbox', { name: 'Title' }).fill('My orange')
  await page.getByRole('textbox', { name: 'Title' }).press('Enter')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('footer, .studio-status')).toContainText('Saved')
  await page.reload()
  await expect(page.locator('.studio-title')).toHaveValue('My orange')
  await page.getByRole('tab', { name: 'Projects' }).click()
  await expect(page.locator('.browser-row[data-selected]')).toContainText('My orange')
})

test('builds an instrument from an audio file and tunes it', async ({ studio: page }) => {
  await workspace(page, 'Sound')
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'New instrument from audio files' }).click()
  // 446 Hz is A4, 23 cents sharp.
  await (await chooser).setFiles({ name: 'my reed.wav', mimeType: 'audio/wav', buffer: wav(446) })
  await expect(page.getByRole('heading', { name: 'My reed 6' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Root key' })).toHaveValue('69')
  await expect(page.getByRole('textbox', { name: 'Tune' })).toHaveValue(/^-2[1-5]$/)
  await page.getByRole('switch', { name: 'Loop' }).click()
  await expect(page.getByRole('textbox', { name: 'Loop end' })).toHaveValue(/^0\.7|^0\.8/)
})

test('shapes a synth, resets it, and reports nothing wrong', async ({ studio: page }) => {
  await workspace(page, 'Sound')
  await page.getByRole('combobox', { name: 'Sound', exact: true }).click()
  await page.getByRole('option', { name: 'Subtractive' }).click()
  const cutoff = page.getByRole('slider', { name: 'Cutoff' })
  const before = await cutoff.getAttribute('aria-valuenow')
  await cutoff.press('End')
  expect(await cutoff.getAttribute('aria-valuenow')).not.toBe(before)
  await page.getByRole('combobox', { name: 'Oscillator 1 wave' }).click()
  await page.getByRole('option', { name: 'Wavetable' }).click()
  await page.getByRole('slider', { name: /^Harmonic/ }).press('ArrowDown')
  await page.getByRole('button', { name: 'Oscillator', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Oscillator 3' })).toBeVisible()
  await expect(page.locator('.studio-status')).not.toContainText('error')
  await page.getByRole('button', { name: 'Reset the synth' }).click()
  await expect(cutoff).toHaveAttribute('aria-valuenow', before!)
})

test('puts a recording on the score and trims it', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  await workspace(page, 'Perform')
  await page.getByRole('tab', { name: 'Recordings' }).click()
  await page.getByRole('button', { name: 'Add a recording' }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('menuitem', { name: 'Import audio…' }).click()
  await (await chooser).setFiles({ name: 'drone.wav', mimeType: 'audio/wav', buffer: wav(110, 5) })
  const length = page.getByRole('textbox', { name: 'Length' })
  await expect(length).toHaveValue('5')
  await page.getByRole('button', { name: 'End on a bar line' }).click()
  await expect(length).toHaveValue('4.8')
  await page.getByRole('button', { name: 'Repeat clip after itself' }).click()
  await expect(page.locator('.clip-strip button')).toHaveCount(2)
})

test('cues sections in time and follows intensity', async ({ studio: page }) => {
  await demo(page, 'Conversation')
  await workspace(page, 'Perform')
  await page.getByRole('button', { name: /^greet/ }).first().click()
  await expect(page.getByRole('button', { name: /^greet.*playing/ })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: /^news/ }).first().click()
  await expect(page.getByRole('button', { name: /^news.*playing/ })).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Calm', exact: true }).click()
  await expect(page.getByRole('slider', { name: 'Intensity' })).toHaveAttribute('aria-valuenow', '0')
})

test('plans an encounter that Soundplan accepts', async ({ studio: page }) => {
  await menu(page, 'File', 'New project')
  await workspace(page, 'Perform')
  await page.getByRole('button', { name: 'Encounter…' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Combat from bar' })).toBeVisible()
  await page.getByRole('button', { name: 'Write encounter' }).click()
  await expect(page.getByRole('button', { name: /Crash/ }).first()).toBeVisible()
  await expect(page.locator('.studio-status')).not.toContainText(/error/i)
})

test('types the value of a dial and of a fader', async ({ studio: page }) => {
  // In the arrangement, where a double-click beside the value opens the instrument.
  const head = page.locator('.arrange-head').first()
  const value = head.locator('.arrange-value')
  const level = head.getByRole('slider')
  const type = async (text: string, key = 'Enter') => {
    await value.dblclick()
    await expect(value.getByRole('textbox')).toBeFocused()
    await page.keyboard.type(text)
    await page.keyboard.press(key)
    await expect(value.getByRole('textbox')).toHaveCount(0)
  }
  const place = await head.boundingBox()
  const before = await level.getAttribute('aria-valuenow')
  await type('-6 dB')
  await expect(level).toHaveAttribute('aria-valuenow', '0.50119')
  await expect(value).toHaveText('−6.0 dB')
  await type('2', 'Escape')
  await type('loud')
  await expect(level).toHaveAttribute('aria-valuenow', '0.50119')
  await page.keyboard.press('Control+z')
  await expect(level).toHaveAttribute('aria-valuenow', before!)
  await type('99')
  await expect(level).toHaveAttribute('aria-valuenow', '2')
  expect(await head.boundingBox()).toEqual(place)

  // A synth's dials, by mouse and by keyboard. The dial keeps the focus.
  await workspace(page, 'Sound')
  await page.getByRole('combobox', { name: 'Sound', exact: true }).click()
  await page.getByRole('option', { name: 'Subtractive' }).click()
  const cutoff = page.getByRole('slider', { name: 'Cutoff' })
  await cutoff.press('Enter')
  await page.keyboard.type('1.20 kHz')
  await page.keyboard.press('Enter')
  await expect(cutoff).toHaveAttribute('aria-valuetext', '1.20 kHz')
  await expect(cutoff).toBeFocused()
})

test('bends a line of the automation by its handle, and by the keyboard', async ({ studio: page }) => {
  await workspace(page, 'Mix')
  await page.getByRole('tab', { name: 'Automation' }).click()
  await page.locator('.lane-list button', { hasText: /^Volume/ }).first().click()
  const lane = page.getByRole('application', { name: /, Volume$/ })
  const box = (await lane.boundingBox())!
  const [low, high] = [box.y + box.height * 0.75, box.y + box.height * 0.35]
  await page.mouse.click(box.x + 200, low)
  await page.mouse.click(box.x + 420, high)
  const way = page.getByRole('combobox', { name: 'Line after the selected point' })
  // The last point has no line after it.
  await expect(way).toBeDisabled()
  await lane.press(',')
  await expect(way).toBeEnabled()
  await expect(way).toContainText('Straight')
  await page.mouse.move(box.x + 310, (low + high) / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 310, low - 12, { steps: 5 })
  await page.mouse.up()
  await expect(way).toContainText('Slow start')
  for (let i = 0; i < 14; i++) await lane.press('[')
  await expect(way).toContainText('Fast start')
  await way.click()
  await page.getByRole('option', { name: 'Hold, then jump' }).click()
  await expect(way).toContainText('Hold')
  await expect(page.locator('.studio-status')).toContainText('No problems')
})

test('puts effects on the master, and automates them', async ({ studio: page }) => {
  await workspace(page, 'Mix')
  const master = page.locator('.strip-master')
  await master.getByRole('button', { name: /^Add/ }).click()
  await page.getByRole('menuitem', { name: /EQ band/ }).click()
  await master.locator('.chain-slot', { hasText: 'EQ band' }).click()
  const editor = page.locator('.chain-editor')
  await editor.getByRole('radio', { name: 'High shelf' }).or(editor.getByRole('button', { name: 'High shelf' })).first().click()
  await expect(master.locator('.chain-slot').first()).toContainText('High shelf')
  // A shelf has no width to set.
  await expect(editor.getByRole('slider')).toHaveCount(2)
  await editor.getByRole('button', { name: 'Automate' }).click()
  await page.getByRole('menuitem', { name: 'Gain' }).click()
  await expect(page.getByRole('application', { name: 'Master, High shelf: gain' })).toBeVisible()
  await expect(page.locator('.studio-status')).toContainText('No problems')
})
