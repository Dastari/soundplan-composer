import type { Page } from '@playwright/test'
import { expect, menu, test, workspace } from './studio'

const look = (page: Page) => page.evaluate(() => document.documentElement.dataset.look ?? 'flat')
/** The background of a part of the page, which says which of the looks has drawn it. */
const paint = (page: Page, selector: string) => page.locator(selector).first().evaluate((e) => getComputedStyle(e).backgroundImage)

test('the hardware look is an option that lasts, and the flat one comes back as it was', async ({ studio }) => {
  await workspace(studio, 'Mix')
  await expect(studio.locator('.strip').first()).toBeVisible()
  expect(await look(studio)).toBe('flat')
  const flat = await paint(studio, '.fader-cap')
  await expect(studio.locator('.knob-cap').first()).toBeHidden()

  await studio.getByRole('menuitem', { name: 'View', exact: true }).click()
  await studio.getByRole('menuitemradio', { name: 'Hardware' }).click()
  expect(await look(studio)).toBe('hardware')
  expect(await paint(studio, '.fader-cap')).not.toBe(flat)
  await expect(studio.locator('.knob-cap').first()).toBeVisible()

  // It is set by the time the page has a body, so a reload never flashes the other look.
  await studio.addInitScript(() => {
    new MutationObserver((_, watch) => {
      if (!document.body) return
      Object.assign(window, { lookAtStart: document.documentElement.dataset.look })
      watch.disconnect()
    }).observe(document, { childList: true, subtree: true })
  })
  await studio.reload()
  expect(await studio.evaluate(() => (window as { lookAtStart?: string }).lookAtStart)).toBe('hardware')
  await expect(studio.locator('.studio')).toBeVisible()

  await menu(studio, 'View', /Appearance/)
  await studio.getByRole('dialog').getByRole('button', { name: 'Flat', exact: true }).click()
  await studio.keyboard.press('Escape')
  expect(await look(studio)).toBe('flat')
  await workspace(studio, 'Mix')
  expect(await paint(studio, '.fader-cap')).toBe(flat)
})

test('knobs and faders of the hardware look point at their value', async ({ studio }) => {
  await workspace(studio, 'Mix')
  await studio.evaluate(() => (document.documentElement.dataset.look = 'hardware'))
  const knob = studio.getByRole('slider', { name: /pan/i }).first()
  const turn = () => studio.locator('.strip-pan .knob-cap').first().evaluate((e) => parseFloat(getComputedStyle(e).rotate) || 0)
  await knob.focus()
  await studio.keyboard.press('Home')
  await expect.poll(turn).toBeLessThan(-120)
  await studio.keyboard.press('End')
  await expect.poll(turn).toBeGreaterThan(120)
})
