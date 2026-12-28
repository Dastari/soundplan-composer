import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { glassUx } from 'glass-ux/vite'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [tanstackStart(), ...(mode === 'test' ? [] : [nitro()]), react(), tailwindcss(), glassUx()],
  resolve: {
    alias: {
      '~': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  server: { allowedHosts: true },
  preview: { allowedHosts: true },
}))
