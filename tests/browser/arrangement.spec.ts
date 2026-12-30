import { demo, expect, test } from './studio'

// Headless Chromium usually hides both scrollbars, which masks a mismatch in available space.
test.use({
  viewport: { width: 1510, height: 720 },
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--autoplay-policy=no-user-gesture-required'] },
})

test('the arrangement ruler and rows stay aligned when scrolling either pane', async ({ studio: page }) => {
  await demo(page, 'Violin and synth')
  const lanes = page.locator('.arrange .lanes')
  const heads = page.locator('.arrange-heads')
  await expect(heads.locator('.arrange-name')).toHaveText(['Subtractive', 'Wavetable', 'Violins', 'Mix'])
  const zoom = page.locator('.studio-panel').filter({ has: lanes }).getByRole('button', { name: 'Zoom in', exact: true })
  await zoom.click()
  await zoom.click()
  const position = () => lanes.evaluate((el) => ({ x: el.scrollLeft, y: el.scrollTop, bottom: el.scrollHeight - el.clientHeight }))
  const aligned = () => expect.poll(() => lanes.evaluate((el) => {
    const panel = el.closest('.arrange')!
    const list = panel.querySelector('.arrange-heads')!
    const corner = panel.querySelector('.arrange-corner')!.getBoundingClientRect()
    const top = panel.querySelector('.arrange-head')!.getBoundingClientRect().top
    const view = el.querySelector('canvas')!.getBoundingClientRect()
    return Math.max(
      Math.abs(view.top - corner.top),
      Math.abs(view.left - el.getBoundingClientRect().left),
      Math.abs(view.width - el.clientWidth),
      Math.abs(view.height - el.clientHeight),
      Math.abs(list.scrollTop - el.scrollTop),
      Math.abs(top - (view.top + corner.height - el.scrollTop)),
    )
  })).toBeLessThanOrEqual(1)

  await lanes.hover()
  await page.mouse.wheel(1200, 900)
  await expect.poll(async () => (await position()).y).toBeGreaterThan(35)
  await expect.poll(async () => (await position()).x).toBeGreaterThan(60)
  await aligned()
  const end = await position()
  await heads.hover({ position: { x: 45, y: 30 } })
  await page.mouse.wheel(-55, -30)
  await expect.poll(async () => (await position()).y).toBeLessThan(end.y)
  await expect.poll(async () => (await position()).x).toBeLessThan(end.x)
  await aligned()
  await page.mouse.wheel(80, 900)
  await expect.poll(async () => (await position()).y).toBe(end.bottom)
  await aligned()
  // A direct list scroll, including one caused by moving focus, must also move the timeline.
  await heads.evaluate((el) => (el.scrollTop = 7))
  await expect.poll(async () => (await position()).y).toBe(7)
  await aligned()

  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 20_000 })
  await page.setViewportSize({ width: 1350, height: 580 })
  await lanes.hover()
  await page.mouse.wheel(100, 900)
  await expect.poll(async () => (await position()).y).toBeGreaterThan(35)
  await aligned()
  await page.getByRole('button', { name: 'Stop', exact: true }).first().click()
})
