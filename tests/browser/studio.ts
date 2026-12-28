import { expect, test as base, type Page } from '@playwright/test'

/** A page with the studio open that fails its test on any error the browser reports. */
export const test = base.extend<{ studio: Page }>({
  studio: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`))
    await page.goto('./')
    await expect(page.locator('.studio')).toBeVisible({ timeout: 20_000 })
    await use(page)
    expect(errors).toEqual([])
  },
})
export { expect }
export const menu = async (page: Page, name: string, item: string | RegExp) => {
  await page.getByRole('menuitem', { name, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}
export const workspace = (page: Page, name: string) => page.locator('.workspaces button', { hasText: name }).click()
export const demo = async (page: Page, title: string) => {
  await page.getByRole('searchbox', { name: 'Find a demo' }).or(page.getByRole('textbox', { name: 'Find a demo' })).fill(title)
  await page.locator('.browser-row button', { hasText: title }).first().click()
  await expect(page.locator('.browser-row[data-selected]')).toContainText(title)
}
/** A short mono WAV of one note. */
export const wav = (hz: number, seconds = 1) => {
  const rate = 24000
  const data = Buffer.alloc(44 + rate * seconds * 2)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + rate * seconds * 2, 4)
  data.write('WAVEfmt ', 8)
  for (const [at, value] of [[16, 16], [24, rate], [28, rate * 2], [40, rate * seconds * 2]] as const) data.writeUInt32LE(value, at)
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) data.writeUInt16LE(value, at)
  data.write('data', 36)
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate
    data.writeInt16LE(Math.round(9000 * (Math.sin(2 * Math.PI * hz * t) + 0.4 * Math.sin(4 * Math.PI * hz * t)) * Math.min(1, (seconds - t) * 20)), 44 + i * 2)
  }
  return data
}
