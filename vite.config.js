import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Dev-only: lets the page save a rendered frame (POST /__shot?name=x, JPEG body)
// to SHOT_DIR for visual checks. Not included in production builds.
const shotSaver = {
  name: 'dev-shot-saver',
  apply: 'serve',
  configureServer(server) {
    const dir = process.env.SHOT_DIR
    if (!dir) return
    server.middlewares.use('/__shot', (req, res) => {
      const name = (new URL(req.url, 'http://x').searchParams.get('name') || 'shot').replace(/[^\w-]/g, '')
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, name + '.jpg'), Buffer.concat(chunks))
        res.end('ok')
      })
    })
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), shotSaver],
})
