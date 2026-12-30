import type { Page } from '@playwright/test'
import { demo, expect, menu, test, workspace } from './studio'

const place = (page: Page) => page.locator('.display-place').textContent()
const seconds = async (page: Page) => {
  const [minutes, rest] = (await page.locator('.display-time').textContent())!.split(':').map(Number)
  return minutes! * 60 + rest!
}
const button = (page: Page, name: string) => page.locator('.transport').getByRole('button', { name, exact: true })
const loop = (page: Page) => page.locator('.display-cell[data-cell="range"] .display-value')
/** Pick the playhead of a panel up by its handle and carry it, in pixels. */
const carry = async (page: Page, panel: string, by: number, held?: () => Promise<unknown>) => {
  const box = (await page.locator(`${panel} .playhead-grip`).boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + 5]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + by / 2, y + 30, { steps: 3 })
  await page.mouse.move(x + by, y + 60, { steps: 3 })
  await held?.()
  await page.mouse.up()
}

test('space pauses and goes on from the same place, and Stop goes back', async ({ studio: page }) => {
  await page.locator('.arrange .lanes').click({ position: { x: 200, y: 8 } })
  await expect.poll(() => seconds(page)).toBeGreaterThan(0)
  const began = await seconds(page)
  expect(began).toBeGreaterThan(0)
  await page.keyboard.press('Space')
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(began + 1)
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
  await page.waitForTimeout(100)
  const paused = await seconds(page)
  expect(paused).toBeGreaterThan(began + 1)
  await page.waitForTimeout(400)
  expect(await seconds(page)).toBe(paused)

  await page.keyboard.press('Space')
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(paused)
  expect(await seconds(page)).toBeLessThan(paused + 5)

  // A pause does not move where Stop goes back to. A second Stop goes to the start.
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
  await page.keyboard.press('Shift+Space')
  await expect.poll(() => seconds(page)).toBe(began)
  await button(page, 'Stop').click()
  await expect.poll(() => seconds(page)).toBe(0)
})

test('space belongs to the transport after a click, and to a control that was reached with Tab', async ({ studio: page }) => {
  const looping = button(page, 'Loop')
  await looping.click()
  const on = (await looping.getAttribute('aria-pressed'))!
  await page.keyboard.press('Space')
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 })
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
  await expect(looping).toHaveAttribute('aria-pressed', on)

  await page.keyboard.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(looping).toBeFocused()
  await page.keyboard.press('Space')
  await expect(looping).toHaveAttribute('aria-pressed', on === 'true' ? 'false' : 'true')
  await expect(button(page, 'Play')).toBeVisible()
})

test('a paused section goes on as that section', async ({ studio: page }) => {
  await demo(page, 'Conversation')
  await workspace(page, 'Perform')
  // Its second section, so a wrong start would show.
  await page.getByRole('button', { name: /^news/ }).first().click()
  await expect(page.getByRole('button', { name: /^news.*playing/ })).toBeVisible({ timeout: 20_000 })
  const name = await loop(page).textContent()
  expect(name).toContain('news')
  const began = await seconds(page)
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(began + 0.8)
  await page.keyboard.press('Space')
  await expect(button(page, 'Play')).toBeVisible()
  await page.waitForTimeout(100)
  const paused = await seconds(page)
  await expect(loop(page)).toHaveText(name!)
  await page.keyboard.press('Space')
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 })
  await expect(loop(page)).toHaveText(name!)
  expect(await seconds(page)).toBeGreaterThanOrEqual(paused)
})

test('the playhead is carried by its handle, and the ruler beside it still marks a loop', async ({ studio: page }) => {
  const lanes = page.locator('.arrange .lanes')
  const before = await loop(page).textContent()
  await carry(page, '.arrange', 240)
  const there = await place(page)
  expect(there).not.toBe('1.1.01')
  await expect(loop(page)).toHaveText(before!)
  // It lands where the pointer is, on the grid.
  const [grip, view] = [(await page.locator('.arrange .playhead-grip').boundingBox())!, (await lanes.boundingBox())!]
  expect(Math.abs(grip.x + grip.width / 2 - view.x - 240)).toBeLessThan(24)
  await carry(page, '.arrange', -600)
  await expect(page.locator('.display-place')).toHaveText('1.1.01')

  await page.mouse.move(view.x + 300, view.y + 8)
  await page.mouse.down()
  await page.mouse.move(view.x + 380, view.y + 8, { steps: 4 })
  await page.mouse.up()
  await expect(loop(page)).not.toHaveText(before!)
  await expect(page.locator('.display-place')).toHaveText('1.1.01')
})

test('the playhead scrolls the arrangement when it is held at the side', async ({ studio: page }) => {
  const zoom = page.locator('.studio-panel').filter({ has: page.locator('.arrange') }).getByRole('button', { name: 'Zoom in', exact: true })
  for (let i = 0; i < 4; i++) await zoom.click()
  await page.waitForTimeout(300)
  const lanes = page.locator('.arrange .lanes')
  await lanes.evaluate((box) => (box.scrollLeft = 0))
  const { width } = (await lanes.boundingBox())!
  const left = () => lanes.evaluate((box) => box.scrollLeft)
  await carry(page, '.arrange', width - 4, () => expect.poll(left).toBeGreaterThan(200))
  await expect(page.locator('.arrange .playhead-grip')).toBeInViewport()
})

test('a playing song goes on from where the playhead is dropped', async ({ studio: page }) => {
  await button(page, 'Play').click()
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(0.3)
  await carry(page, '.arrange', 300, async () => expect(await seconds(page)).toBeLessThan(20))
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(30)
  await expect(button(page, 'Pause')).toBeVisible({ timeout: 20_000 })
})

for (const [tab, panel] of [['Piano roll', '.roll'], ['Automation', '.automation .lanes']] as const)
  test(`the playhead of the ${tab.toLowerCase()} can be carried`, async ({ studio: page }) => {
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.locator(`${panel} .playhead-grip`)).toBeVisible()
    const before = await loop(page).textContent()
    await carry(page, panel, 220)
    await expect(page.locator('.display-place')).not.toHaveText('1.1.01')
    await expect(loop(page)).toHaveText(before!)
  })

test('View, Reset brings back the first view, and can be undone', async ({ studio: page }) => {
  const pressed = page.locator('.workspaces button[aria-pressed="true"]')
  await workspace(page, 'Mix')
  await expect(page.locator('.strip').first()).toBeVisible()
  await menu(page, 'View', 'Reset')
  await expect(pressed).toHaveText('Compose')
  await expect(page.locator('.arrange')).toBeVisible()
  await expect(page.locator('.strip')).toHaveCount(0)

  await page.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await expect(page.locator('.strip').first()).toBeVisible()
  await expect(pressed).toHaveText('Mix')

  await menu(page, 'View', 'Reset')
  await expect(page.locator('.arrange')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-look', 'hardware')
  await page.waitForTimeout(500)
  await page.reload()
  await expect(pressed).toHaveText('Compose')
})

test('Finale opens on editable notes and plays both rhythm guitars from bar 25', async ({ studio: page }) => {
  // Both titles match the search. Choose the exact title regardless of library order.
  await page.getByRole('searchbox', { name: 'Find a demo' }).or(page.getByRole('textbox', { name: 'Find a demo' })).fill('Finale')
  const titles = page.locator('.browser-row .browser-title')
  await expect(titles.filter({ hasText: /^Finale, original mix$/ })).toBeVisible()
  await titles.filter({ hasText: /^Finale$/ }).click()
  await expect(page.locator('.browser-row[data-selected] .browser-title')).toHaveText('Finale')
  await expect(page.locator('.studio-title')).toHaveValue('Finale')
  const parts = page.locator('.arrange-name')
  await expect(parts).toHaveText([
    'Grand', 'Rhythm L', 'Rhythm R', 'Lead', 'Bass', 'Strings', 'Cellos',
    'Kick', 'Snare', 'Toms', 'Hats', 'Cymbals', 'Lead R', 'Violas',
  ])
  await expect(parts.first()).toHaveAttribute('aria-pressed', 'true')
  const source = page.locator('.transport-source')
  await expect(source.getByRole('button', { name: 'Notes', exact: true })).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['Recording', 'Both']) await expect(source.getByRole('button', { name, exact: true })).toBeDisabled()

  // The ruler fits the 54 bars into the viewport with one rem of padding at the end.
  const lanes = page.locator('.arrange .lanes')
  const x = await lanes.evaluate((box) => (box.clientWidth - parseFloat(getComputedStyle(document.documentElement).fontSize)) * 24.5 / 54)
  await lanes.click({ position: { x, y: 8 } })
  await expect(page.locator('.display-place')).toHaveText(/^25\./)
  // A busy layout can block the UI thread for more than half a second.
  // Check the actual lead time given to Web Audio, independent of wall-clock speed.
  const lead = await page.evaluateHandle(() => {
    const state = { max: 0 }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when = 0, ...args) {
      if (this.context instanceof AudioContext) state.max = Math.max(state.max, when - this.context.currentTime)
      start.call(this, when, ...args)
    }
    return state
  })
  const began = await seconds(page)
  await button(page, 'Play').click()
  await expect.poll(() => lead.evaluate((s) => s.max), { timeout: 20_000 }).toBeGreaterThan(0.7)
  for (const part of ['Rhythm L', 'Rhythm R', 'Bass']) {
    const meter = page.locator('.arrange').getByRole('img', { name: part + ' level', exact: true })
    await expect.poll(() => meter.evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--level'))), { timeout: 20_000 }).toBeGreaterThan(0.05)
  }
  await expect.poll(() => seconds(page)).toBeGreaterThan(began + 0.5)
  await expect(page.locator('.studio-status')).toContainText('No problems')
  await button(page, 'Stop').click()
})

test('a solo silences everything else, also a recording, and is heard whatever plays', async ({ studio: page }) => {
  // It opens playing its recording, with the notes of the same music beside it from bar 23.
  await demo(page, 'Finale, original mix')
  const level = (name: string) => () => page.locator('.arrange').getByRole('img', { name: new RegExp(`^${name}\\b.* level$`) }).first().evaluate((e) => Number(getComputedStyle(e).getPropertyValue('--level')) || 0)
  // Picked and Riff both play from here for half a minute.
  await page.locator('.arrange .lanes').click({ position: { x: 390, y: 8 } })
  await expect(page.locator('.display-place')).toHaveText(/^2[5-7]\./)
  await button(page, 'Play').click()
  await expect.poll(level('Mix'), { timeout: 20_000 }).toBeGreaterThan(0.1)
  expect(await level('Picked')()).toBe(0)
  const began = await seconds(page)

  const solo = page.locator('.arrange').getByRole('button', { name: 'Solo Picked' })
  await solo.click()
  await expect.poll(level('Picked'), { timeout: 20_000 }).toBeGreaterThan(0.1)
  await expect.poll(level('Mix')).toBeLessThan(0.02)
  expect(await level('Riff')()).toBeLessThan(0.02)
  expect(await seconds(page)).toBeGreaterThanOrEqual(began)

  await solo.click()
  await expect.poll(level('Mix')).toBeGreaterThan(0.1)
  await expect.poll(level('Picked')).toBeLessThan(0.02)

  // From here the notes and the recording can be heard together, or either of them.
  const plays = (name: string) => page.locator('.transport-source').getByRole('radio', { name, exact: true }).or(page.locator('.transport-source').getByRole('button', { name, exact: true })).first().click()
  await plays('Both')
  await expect.poll(level('Riff')).toBeGreaterThan(0.05)
  await expect.poll(level('Mix')).toBeGreaterThan(0.1)
  await plays('Notes')
  await expect.poll(level('Mix')).toBeLessThan(0.02)
  await button(page, 'Stop').click()
  await plays('Both')
  await button(page, 'Play').click()
  await expect.poll(level('Mix'), { timeout: 20_000 }).toBeGreaterThan(0.1)
  await expect(page.locator('.studio-status')).not.toContainText('undefined')
})

test('a clip of a recorded layer plays by itself, from the button or from a place in it', async ({ studio: page }) => {
  await demo(page, 'Finale, original mix')
  await workspace(page, 'Perform')
  await page.getByRole('tab', { name: 'Recordings' }).click()
  await page.getByRole('button', { name: /^Clip 2,/ }).click()
  const line = page.locator('.clip-wave .clip-line')
  const at = async () => parseFloat(await line.evaluate((e) => (e as HTMLElement).style.left)) || 0
  const [play, stop] = [page.getByRole('button', { name: 'Play clip' }), page.getByRole('button', { name: 'Stop clip' })]
  await play.click()
  await expect(stop).toBeVisible()
  await expect.poll(at, { timeout: 20_000 }).toBeGreaterThan(1)
  expect(await at()).toBeLessThan(40)
  await expect.poll(() => page.evaluate(() => Math.max(...[...document.querySelectorAll('.transport-meters .level')].map((e) => Number(getComputedStyle(e).getPropertyValue('--level')) || 0)))).toBeGreaterThan(0)
  await page.keyboard.press('Space')
  await expect(play).toBeVisible()
  await expect(line).toBeHidden()
  // The song did not start in its place.
  await expect(page.locator('.display-time')).toHaveText('0:00.0')

  const offset = page.getByRole('textbox', { name: 'File offset' })
  const before = await offset.inputValue()
  const wave = (await page.locator('.clip-wave').boundingBox())!
  await page.mouse.click(wave.x + wave.width * 0.6, wave.y + wave.height / 2)
  await expect.poll(at, { timeout: 20_000 }).toBeGreaterThan(59)
  await expect(offset).toHaveValue(before)
  // Another clip ends it.
  await page.getByRole('button', { name: /^Clip 1,/ }).click()
  await expect(play).toBeVisible()
  await expect.poll(at).toBeLessThan(2)

  // The song has the line of a clip while it goes through it, and leaves the others without.
  const strip = page.locator('.clip-strip .clip-line')
  const along = async () => parseFloat(await strip.evaluate((e) => (e as HTMLElement).style.left)) || 0
  await button(page, 'Play').click()
  await expect.poll(at, { timeout: 20_000 }).toBeGreaterThan(2)
  await expect.poll(along).toBeGreaterThan(0.1)
  await expect(line).toBeVisible()
  await page.getByRole('button', { name: /^Clip 2,/ }).click()
  await expect(line).toBeHidden()
})

test('the desk can be worked while a song with placed notes plays', async ({ studio: page }) => {
  const song = {
    name: 'placed', bpm: 120, swing: 0, stepsPerBeat: 4, beatsPerBar: 4, loopBars: 4, humanize: 0, masterGainDb: -6,
    markers: { tonic: 2, minor: false, entryBar: 0, phraseBars: 4, exit: 'calm' },
    channels: [{ sample: 'grand', patch: 'pluck', vol: 0.6, pan: 0.1, inserts: [{ type: 'compressor', threshold: -18, ratio: 2 }], patterns: ['a', 'a', 'a', 'a'] }],
    patterns: { a: { steps: 16, notes: [[0, 'D3', 8, 0.8, { pan: -0.4 }], [8, 'A3', 8]] } },
  }
  const chooser = page.waitForEvent('filechooser')
  await menu(page, 'File', /^Import/)
  await (await chooser).setFiles({ name: 'placed.song.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) })
  await workspace(page, 'Mix')
  await button(page, 'Play').click()
  await expect.poll(() => seconds(page), { timeout: 20_000 }).toBeGreaterThan(0.5)
  const strip = page.locator('.mixer-strips .strip').first()
  // An error on the way to the sound reaches the page, which fails the test.
  await strip.getByRole('slider', { name: /level/i }).first().press('ArrowDown')
  await strip.locator('.chain-slot').first().click()
  await page.locator('.chain-editor').getByRole('slider').first().press('ArrowDown')
  const at = await seconds(page)
  await expect.poll(() => seconds(page), { timeout: 20_000 }).not.toBe(at)
  await expect(button(page, 'Pause')).toBeVisible()
})

test('a direct Foundry 29 link opens the editable score over a remembered legacy demo', async ({ studio: page }) => {
  await page.evaluate(() => localStorage.setItem('soundplan-composer.last', 'demo:soundplan-06-theme-finale-v02b'))
  await page.goto('./?demo=finale-29')
  await expect(page.locator('.arrange-name')).toHaveCount(14)
  await expect(page.locator('.browser-row[data-selected]')).toContainText('Foundry 29')
  await expect(page.locator('.transport-source').getByRole('button', { name: 'Notes', exact: true })).toHaveAttribute('aria-pressed', 'true')
})
