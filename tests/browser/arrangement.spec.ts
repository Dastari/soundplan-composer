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

test('Finale keeps the ruler, song lanes and tracks reachable in a short arrangement', async ({ studio: page }) => {
  await page.goto('./?demo=finale-29')
  const box = page.locator('.arrange .lanes')
  const heads = page.locator('.arrange-heads')
  await expect(heads.locator('.arrange-name')).toHaveCount(14)
  const zoom = page.locator('.studio-panel').filter({ has: box }).getByRole('button', { name: 'Zoom in', exact: true })
  await zoom.click()
  await zoom.click()
  const offset = () => box.evaluate((e) => e.scrollTop)
  const aligned = () => expect.poll(() => box.evaluate((canvas) => {
    const panel = canvas.closest('.arrange')!
    const heads = panel.querySelector('.arrange-heads')!
    const first = heads.querySelector('.arrange-head')!.getBoundingClientRect()
    const lane = canvas.querySelector('canvas')!.getBoundingClientRect()
    const labels = [...panel.querySelectorAll('.arrange-corner')].reduce((h, e) => h + e.getBoundingClientRect().height, 0)
    return Math.max(
      first.height - heads.clientHeight,
      Math.abs(heads.scrollTop - canvas.scrollTop),
      Math.abs(first.top - (lane.top + labels - canvas.scrollTop)),
      Math.abs(panel.querySelector('.arrange-corner')!.getBoundingClientRect().top - lane.top),
    )
  })).toBeLessThanOrEqual(1)

  await aligned()
  const rhythm = heads.locator('.arrange-name').nth(1)
  await expect(rhythm).toBeInViewport()
  const label = (await rhythm.boundingBox())!
  const view = (await box.boundingBox())!
  await box.click({ position: { x: 50, y: label.y + label.height / 2 - view.y } })
  await expect(rhythm).toHaveAttribute('aria-pressed', 'true')
  await box.hover()
  await page.mouse.wheel(620, 950)
  await expect.poll(offset).toBeGreaterThan(500)
  await aligned()
  await heads.hover({ position: { x: 50, y: 20 } })
  await page.mouse.wheel(-100, -1200)
  await expect.poll(offset).toBe(0)
  await expect(heads.getByRole('button', { name: 'Tempo', exact: true })).toBeInViewport()
  await aligned()
  await page.setViewportSize({ width: 1510, height: 1020 })
  await expect(heads.getByRole('button', { name: 'Tempo', exact: true })).toHaveCount(0)
  await expect(page.locator('.arrange-corner').getByRole('button', { name: 'Tempo', exact: true })).toBeInViewport()
  await aligned()
  await page.setViewportSize({ width: 1350, height: 580 })
  await aligned()
  await expect(heads.locator('.arrange-name').first()).toBeInViewport()
})
