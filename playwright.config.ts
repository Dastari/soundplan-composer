import { defineConfig, devices } from '@playwright/test'

const url = process.env.STUDIO_URL ?? 'http://127.0.0.1:4173/'
export default defineConfig({
  testDir: 'tests/browser',
  // Real-time audio needs a core to itself.
  ...{ fullyParallel: true, workers: 3, timeout: 40_000, reporter: 'list' },
  use: {
    baseURL: url,
    ...{ colorScheme: 'dark', viewport: { width: 1600, height: 1000 }, acceptDownloads: true, trace: 'retain-on-failure', actionTimeout: 8000 },
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [
    { name: 'desktop', testIgnore: /phone/, use: { browserName: 'chromium' } },
    { name: 'phone', testMatch: /phone/, use: { ...devices['Pixel 7'], colorScheme: 'light' } },
  ],
  ...(process.env.STUDIO_URL
    ? {}
    : { webServer: { command: 'node .output/server/index.mjs', url, env: { PORT: '4173', HOST: '127.0.0.1' }, reuseExistingServer: false } }),
})
