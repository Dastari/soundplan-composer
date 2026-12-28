import { expect, test } from './studio'

test('fits a phone, and plays there', async ({ studio: page }) => {
  await expect(page.locator('html')).toHaveAttribute('data-mode', /light|dark/)
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  expect(wide[0]).toBeLessThanOrEqual(wide[1]!)
  const play = page.getByRole('button', { name: 'Play', exact: true })
  await expect(play).toBeInViewport()
  await play.click()
  await expect(page.getByRole('button', { name: 'Stop', exact: true }).first()).toBeVisible({ timeout: 20_000 })
})

test('reaches every menu and workspace on a phone', async ({ studio: page }) => {
  await page.getByRole('menuitem', { name: 'Menu' }).click()
  await expect(page.getByRole('menuitem', { name: 'Transport' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('combobox', { name: 'Workspace' }).click()
  await page.getByRole('option', { name: 'Record' }).click()
  await page.getByRole('tab', { name: 'Keyboard' }).click()
  await expect(page.getByRole('img', { name: /^Keyboard from/ })).toBeInViewport()
})

test('stacks the drum pads, their settings and the step grid on a phone', async ({ studio: page }) => {
  await page.getByRole('combobox', { name: 'Workspace' }).click()
  await page.getByRole('option', { name: 'Record' }).click()
  // The old workspace has its own More button. Wait for the new one to take its place.
  await expect(page.getByRole('tab', { name: 'Keyboard' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: /^More tabs/ }).click()
  await page.getByRole('menuitem', { name: 'Drum kit' }).click()
  await page.getByRole('button', { name: 'Add a drum kit' }).click()
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!
  const [pads, last, grid] = [await box('.drums-pads'), await box('.drums-pads > :last-child'), await box('.steps-scroll')]
  expect(last.y + last.height).toBeLessThanOrEqual(pads.y + pads.height)
  expect(pads.y + pads.height).toBeLessThanOrEqual(grid.y)
})
