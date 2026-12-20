import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { devLoginCatalog } from './scripts/dev-login-catalog.mjs'

export default defineConfig({
  plugins: [devLoginCatalog(import.meta.dirname), vue()],
  build: {
    manifest: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        studio: resolve(import.meta.dirname, 'studio/index.html'),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/s/': process.env.YK_DEV_API_ORIGIN || 'http://localhost:8090',
      '/api': process.env.YK_DEV_API_ORIGIN || 'http://localhost:8090',
    },
  },
})
