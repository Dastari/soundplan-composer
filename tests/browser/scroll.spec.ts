import type { Page } from '@playwright/test'
import { expect, test } from './studio'

/** A hash of what a panel's canvas shows, and how far the panel has scrolled. */
const picture = (page: Page, panel: string) =>
  page.locator(panel).evaluate((box) => {
    const canvas = box.querySelector('canvas')!
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let hash = 0
    for (let i = 0; i < data.length; i += 4) hash = (hash * 31 + data[i]! + data[i + 1]! * 3 + data[i + 2]! * 7) | 0
    return { hash, left: box.scrollLeft, top: box.scrollTop }
  })
/** Resizing the window there and back makes every canvas draw from nothing. */
const redraw = async (page: Page) => {
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width, height: height + 40 })
  await page.waitForTimeout(250)
  await page.setViewportSize({ width, height })
  await page.waitForTimeout(250)
}

for (const [name, panel, tab] of [
  ['arrangement', '.arrange .lanes', null],
  ['tracker', '.tracker-grid', 'Tracker'],
  ['piano roll', '.roll', 'Piano roll'],
  ['automation', '.automation .lanes', 'Automation'],
] as const)
  test(`the ${name} draws what it is scrolled to`, async ({ studio: page }) => {
    if (tab) await page.getByRole('tab', { name: tab }).click()
    const box = page.locator(panel)
    await expect(box.locator('canvas')).toBeVisible()
    const zoom = page.locator('.studio-panel').filter({ has: box }).getByRole('button', { name: 'Zoom in', exact: true })
    for (let i = 0; i < 3 && name !== 'tracker'; i++) await zoom.click()
    await page.waitForTimeout(300)
    const before = await picture(page, panel)
    await box.hover()
    await page.mouse.wheel(name === 'tracker' ? 0 : 420, 420)
    await expect.poll(async () => (await picture(page, panel)).hash).not.toBe(before.hash)
    const after = await picture(page, panel)
    expect(after.left + after.top).not.toBe(before.left + before.top)
    await redraw(page)
    expect(await picture(page, panel)).toEqual(after)
  })
