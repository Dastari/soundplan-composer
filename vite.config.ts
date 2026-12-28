import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { glassUx } from 'glass-ux/vite'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

// Set for a site of plain files below this path, such as /soundplan-composer/ on GitHub Pages. It lands in dist/client.
const base = process.env.COMPOSER_BASE

export default defineConfig(({ mode }) => ({
  base: base ?? '/',
  plugins: [
    tanstackStart(base ? { prerender: { enabled: true, crawlLinks: false } } : {}),
    ...(mode === 'test' || base ? [] : [nitro()]),
    react(),
    tailwindcss(),
    glassUx(),
  ],
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  server: { allowedHosts: true },
  preview: { allowedHosts: true },
}))
