import { existsSync, readFileSync, readdirSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const templates = join(root, 'templates')
for (const entry of readdirSync(templates, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const dir = join(templates, entry.name)
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  if (!manifest.webRoot) continue
  const cwd = join(dir, manifest.entryDir, manifest.webRoot)
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })
  if (!existsSync(join(cwd, 'node_modules/.bin/vite'))) run('npm', ['ci', '--no-audit', '--no-fund'])
  const out = resolve(process.env.SITE_RUNTIMES_DIR || join(root, '.cache/site-runtimes'), manifest.id, manifest.version)
  mkdirSync(out, { recursive: true })
  run(join(cwd, 'node_modules/.bin/vite'), ['build', '--outDir', out, '--emptyOutDir'])
}
