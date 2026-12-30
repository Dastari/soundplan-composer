import type { Page } from '@playwright/test'
import { expect, menu, test, workspace } from './studio'

const recording = async (page: Page) => {
  await menu(page, 'File', 'New project')
  await workspace(page, 'Record')
  await page.getByRole('button', { name: 'Count in before recording' }).last().click()
}
const step = async (page: Page) => {
  const [bar, beat, sixteenth] = (await page.locator('.display-place').textContent())!.split('.').map(Number)
  return (bar! - 1) * 4 + beat! - 1 + sixteenth! / 100
}
/** Notes of the open song, straight from its MIDI-like list in the tracker's store. */
const history = async (page: Page) => {
  await menu(page, 'Edit', /^History/)
  const labels = await page.locator('.history li').allTextContents()
  await page.getByRole('button', { name: 'Done' }).or(page.getByRole('button', { name: 'Close' })).first().click()
  return labels
}
/** A hidden tab keeps its controls, so take the ones on show. */
const record = (page: Page) => page.locator('.record-button').filter({ visible: true })
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true }).first().click()

test('the piano plays from the letters, names the chord, and moves by octaves', async ({ studio: page }) => {
  await workspace(page, 'Record')
  const piano = page.getByRole('img', { name: /^Keyboard from/ })
  await expect(piano).toHaveAccessibleName(/Z plays C4/)
  const chord = page.locator('.piano-chord')
  const triad = ['KeyZ', 'KeyC', 'KeyB']
  for (const key of triad) await page.keyboard.down(key)
  await expect(chord).toHaveText('CC4 E4 G4')
  for (const key of triad) await page.keyboard.up(key)
  await expect(chord).toHaveText('')
  await page.keyboard.press(']')
  await expect(piano).toHaveAccessibleName(/Z plays C5/)
  // The sustain switch holds a note after its key goes up.
  await page.getByRole('button', { name: 'Sustain' }).click()
  await page.keyboard.press('KeyZ')
  await expect(chord).toHaveText('C5')
  await page.getByRole('button', { name: 'Sustain' }).click()
  await expect(chord).toHaveText('')
  const { x, y, width, height } = (await piano.boundingBox())!
  await page.mouse.move(x + width / 2, y + height * 0.8)
  await page.mouse.down()
  await expect(chord).toHaveText(/^[A-G]#?\d$/)
  await page.mouse.up()
  await expect(chord).toHaveText('')
})

test('dragging over the piano plays each key immediately while the loud layer is still downloading', async ({ studio: page }) => {
  // Leave the layers used by typing available, but withhold the loud takes for the entire drag.
  const gate = Promise.withResolvers<void>()
  let requested = 0
  await page.route(/\/grand-\d+-82-.*\.mp3$/, async (route) => {
    requested++
    await gate.promise
    await route.continue()
  })
  const starts = await page.evaluateHandle(() => {
    const counts = { attacks: 0, lifts: 0 }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      // Grand takes last several seconds. Its separate key releases are just over half a second.
      if (this.buffer && this.buffer.duration > 1) counts.attacks++
      else counts.lifts++
      start.apply(this, args)
    }
    return counts
  })
  await workspace(page, 'Record')
  const piano = page.getByRole('img', { name: /^Keyboard from/ })
  await expect(piano).toHaveAccessibleName(/Z plays C4/)
  // Wait for the typed octave to be ready before requesting a different velocity layer.
  await page.keyboard.down('KeyQ')
  await expect.poll(() => starts.evaluate((s) => s.attacks)).toBe(1)
  await page.keyboard.up('KeyQ')
  const label = (await piano.getAttribute('aria-label'))!
  const [first, last] = [...label.matchAll(/([A-G])(-?\d)/g)].map(([, note, octave]) => Number(octave) * 7 + 'CDEFGAB'.indexOf(note!))
  const { x, y, width, height } = (await piano.boundingBox())!
  const white = width / (last! - first! + 1)
  const move = (i: number) => page.mouse.move(x + white * (4 * 7 - first! + i + 0.5), y + height * 0.9)
  try {
    await move(0)
    await page.mouse.down()
    for (let i = 1; i < 7; i++) await move(i)
    await page.mouse.up()
    await expect.poll(() => starts.jsonValue()).toEqual({ attacks: 8, lifts: 8 })
    await expect.poll(() => requested).toBeGreaterThan(0)
  } finally {
    gate.resolve()
  }
  // Let the blocked requests finish, then prove the next explicit press is the only new attack.
  await page.waitForLoadState('networkidle')
  await page.mouse.down()
  await expect.poll(() => starts.evaluate((s) => s.attacks)).toBe(9)
  await page.mouse.up()
  await expect.poll(() => starts.jsonValue()).toEqual({ attacks: 9, lifts: 9 })
})

test('records what is typed, as one step to undo', async ({ studio: page }) => {
  await recording(page)
  await record(page).click()
  await expect(record(page)).toHaveText(/Recording/)
  await expect.poll(() => step(page), { timeout: 15_000 }).toBeGreaterThan(0.02)
  for (const key of ['KeyZ', 'KeyX', 'KeyC']) {
    await page.keyboard.down(key)
    await page.waitForTimeout(180)
    await page.keyboard.up(key)
  }
  await page.waitForTimeout(250)
  await stop(page)
  await expect(record(page)).toHaveText(/Record$/)
  await page.getByRole('tab', { name: 'Tracker' }).click()
  const labels = await history(page)
  expect(labels.filter((l) => l.includes('Record notes'))).toHaveLength(1)
})

test('keeps what was played without recording', async ({ studio: page }) => {
  await recording(page)
  const keep = page.getByRole('button', { name: 'Keep what was just played' }).first()
  await page.keyboard.press('KeyQ', { delay: 120 })
  await page.keyboard.press('KeyE', { delay: 120 })
  await keep.click()
  expect((await history(page)).filter((l) => l.includes('Record notes'))).toHaveLength(1)
})

test('plays a drum kit by pad, and writes a beat on its grid', async ({ studio: page }) => {
  await recording(page)
  await page.getByRole('tab', { name: 'Drum kit' }).click()
  await page.getByRole('button', { name: 'Add a drum kit' }).click()
  const pads = page.locator('.drum-pad')
  await expect(pads).toHaveCount(16)
  await expect(page.getByRole('button', { name: 'Kick, C2' })).toContainText('Z')
  const cell = (name: string) => page.getByRole('gridcell', { name: new RegExp(`^${name}`) })
  // A drag draws, a click takes away.
  const [first, fourth] = [await cell('Closed hat, 1.1.01').boundingBox(), await cell('Closed hat, 1.1.10').boundingBox()]
  await page.mouse.move(first!.x + 5, first!.y + 5)
  await page.mouse.down()
  await page.mouse.move(fourth!.x + 5, fourth!.y + 5, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.step[data-on]')).toHaveCount(4)
  await cell('Closed hat, 1.1.04').click()
  await expect(page.locator('.step[data-on]')).toHaveCount(3)
  // The same grid from the keyboard.
  await cell('Closed hat, 1.1.01').focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(page.locator('.step[data-on]')).toHaveCount(4)
  // Pads record, from the keys printed on them and from a click.
  // At 40 BPM a bar lasts six seconds, so both hits fall in the first one on a slow machine too.
  const tempo = page.locator('.display-cell[data-cell="tempo"]').getByRole('textbox')
  await tempo.fill('40')
  await tempo.press('Enter')
  await record(page).click()
  await expect.poll(() => step(page), { timeout: 15_000 }).toBeGreaterThan(0.02)
  await page.keyboard.press('KeyZ')
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Snare, D2' }).click()
  await page.waitForTimeout(300)
  await stop(page)
  // The grid comes back to the first bar, however far the song had played.
  await page.getByRole('button', { name: 'Bar after' }).click()
  await page.getByRole('button', { name: 'Bar after' }).click()
  await page.getByRole('button', { name: 'Go to the start' }).click()
  await expect(page.locator('.steps-bar')).toContainText('Bar 1 of')
  await expect(cell('Kick').and(page.locator('[data-on]'))).toHaveCount(1)
  await expect(cell('Snare').and(page.locator('[data-on]'))).toHaveCount(1)
})

test('changes one pad in a copy of the kit', async ({ studio: page }) => {
  await recording(page)
  await page.getByRole('tab', { name: 'Drum kit' }).click()
  await page.getByRole('button', { name: 'Add a drum kit' }).click()
  await page.getByRole('button', { name: 'Clap, D#2' }).click()
  const tune = page.getByRole('textbox', { name: 'Pad tuning' })
  await tune.fill('-300')
  await tune.press('Enter')
  await expect(tune).toHaveValue('-300')
  for (const [name, value] of [['Pad level', '60'], ['Pad pan', '-0.5'], ['Pad choke group', '3']] as const) {
    const field = page.getByRole('textbox', { name })
    await field.fill(value)
    await field.press('Enter')
    await expect(field).toHaveValue(value)
  }
  // A pad that rings to its end has no fade to set.
  await expect(page.getByRole('textbox', { name: 'Pad fade' })).toBeEnabled()
  await page.getByRole('switch', { name: 'Ring out' }).click()
  await expect(page.getByRole('textbox', { name: 'Pad fade' })).toBeDisabled()
  await page.getByRole('button', { name: 'Kick, C2' }).click()
  await expect(tune).toHaveValue('0')
  await page.getByRole('combobox', { name: 'Pad sound' }).click()
  await page.getByRole('option', { name: 'Harp' }).click()
  await expect(page.getByRole('button', { name: 'Harp, C2' })).toBeVisible()
  await page.getByRole('button', { name: 'Put the pad back' }).click()
  await expect(page.getByRole('button', { name: 'Kick, C2' })).toBeVisible()
})
