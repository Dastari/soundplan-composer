import type { Page } from '@playwright/test'
import { expect, menu, test, workspace } from './studio'

const look = (page: Page) => page.evaluate(() => document.documentElement.dataset.look ?? 'flat')
/** The background of a part of the page, which says which of the looks has drawn it. */
const paint = (page: Page, selector: string) => page.locator(selector).first().evaluate((e) => getComputedStyle(e).backgroundImage)

test('opens in the hardware look, and the flat one is a choice that lasts', async ({ studio }) => {
  await workspace(studio, 'Mix')
  await expect(studio.locator('.strip').first()).toBeVisible()
  expect(await look(studio)).toBe('hardware')
  const metal = await paint(studio, '.fader-cap')
  await expect(studio.locator('.knob-cap').first()).toBeVisible()

  await studio.getByRole('menuitem', { name: 'View', exact: true }).click()
  await studio.getByRole('menuitemradio', { name: 'Flat' }).click()
  expect(await look(studio)).toBe('flat')
  expect(await paint(studio, '.fader-cap')).not.toBe(metal)
  await expect(studio.locator('.knob-cap').first()).toBeHidden()

  // It is set by the time the page has a body, so a reload never flashes the other look.
  await studio.addInitScript(() => {
    new MutationObserver((_, watch) => {
      if (!document.body) return
      Object.assign(window, { lookAtStart: document.documentElement.dataset.look ?? 'flat' })
      watch.disconnect()
    }).observe(document, { childList: true, subtree: true })
  })
  await studio.reload()
  expect(await studio.evaluate(() => (window as { lookAtStart?: string }).lookAtStart)).toBe('flat')
  await expect(studio.locator('.studio')).toBeVisible()

  await menu(studio, 'View', /Appearance/)
  await studio.getByRole('dialog').getByRole('button', { name: 'Hardware', exact: true }).click()
  await studio.keyboard.press('Escape')
  expect(await look(studio)).toBe('hardware')
  await workspace(studio, 'Mix')
  expect(await paint(studio, '.fader-cap')).toBe(metal)
})

test('knobs of the hardware look point at their value', async ({ studio }) => {
  await workspace(studio, 'Mix')
  const knob = studio.getByRole('slider', { name: /pan/i }).first()
  const turn = () => studio.locator('.strip-pan .knob-cap').first().evaluate((e) => parseFloat(getComputedStyle(e).rotate) || 0)
  await knob.focus()
  await studio.keyboard.press('Home')
  await expect.poll(turn).toBeLessThan(-120)
  await studio.keyboard.press('End')
  await expect.poll(turn).toBeGreaterThan(120)
})
