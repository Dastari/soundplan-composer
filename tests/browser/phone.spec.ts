import { expect, test } from './studio'

test('fits a phone, and plays there', async ({ studio: page }) => {
  await expect(page.locator('html')).toHaveAttribute('data-mode', /light|dark/)
  const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  expect(wide[0]).toBeLessThanOrEqual(wide[1]!)
  const play = page.getByRole('button', { name: 'Play', exact: true })
  await expect(play).toBeInViewport()
  await play.click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 20_000 })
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

test('a short first piano tap sounds even when the limiter finishes loading after release', async ({ studio: page }) => {
  const audio = await page.evaluateHandle(() => {
    // Keep the startup worklet in flight through the entire touch gesture.
    const ready = Promise.withResolvers<void>()
    const add = AudioWorklet.prototype.addModule
    AudioWorklet.prototype.addModule = async function (...args) {
      await ready.promise
      return add.apply(this, args)
    }
    let tap: AnalyserNode | undefined
    AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
      apply(connect, node, args) {
        const result = Reflect.apply(connect, node, args)
        if (args[0] instanceof AudioDestinationNode) {
          tap = node.context.createAnalyser()
          Reflect.apply(connect, node, [tap])
        }
        return result
      },
    })
    return {
      finish: ready.resolve,
      audible: () => {
        if (!tap) return false
        const data = new Float32Array(tap.fftSize)
        tap.getFloatTimeDomainData(data)
        return data.some((x) => Math.abs(x) > 0.0001)
      },
    }
  })
  await page.getByRole('combobox', { name: 'Workspace' }).tap()
  await page.getByRole('option', { name: 'Record' }).tap()
  await page.getByRole('tab', { name: 'Keyboard' }).tap()
  await page.getByRole('img', { name: /^Keyboard from/ }).tap()
  await audio.evaluate((a) => a.finish())
  await expect.poll(() => audio.evaluate((a) => a.audible()), { intervals: [25, 50] }).toBe(true)
})
