import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync } from 'node:fs'
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'swagger-local',
      apply: 'build',
      closeBundle() {
        mkdirSync('dist/docs', { recursive: true })
        for (const asset of [
          'swagger-ui-bundle.js',
          'swagger-ui-bundle.js.LICENSE.txt',
          'swagger-ui.css',
          'LICENSE',
          'NOTICE',
        ]) {
          copyFileSync('node_modules/swagger-ui-dist/' + asset, 'dist/docs/' + asset)
        }
      },
    },
  ],
  server: {
    host: '127.0.0.1',
    proxy: { '/api': 'http://127.0.0.1:8740', '/docs': 'http://127.0.0.1:8740' },
  },
})
