import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const catalog = new URL('../../backend/internal/personalsite/catalog/', import.meta.url)
const { assets } = JSON.parse(await readFile(new URL('assets.json', catalog), 'utf8'))
const images = {}
for (const asset of assets) {
  const bytes = await readFile(new URL('assets/' + asset.path.split('/').pop(), catalog))
  images[asset.path] = 'data:' + asset.mimeType + ';base64,' + bytes.toString('base64')
}
const result = await build({
  root, configFile: false, publicDir: false, plugins: [vue()],
  define: { __VISITOR_IMAGES__: JSON.stringify(images), 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false, cssCodeSplit: false, minify: true,
    lib: { entry: root + 'src/features/builder/visitor/main.ts', name: 'PersonalSite', formats: ['iife'] },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
})
const output = (Array.isArray(result) ? result[0] : result).output
const js = output.find(file => file.type === 'chunk').code
if (js.includes('/business/')) throw new Error('独立访客运行时包含工作台业务接口路径')
const css = output.find(file => file.fileName.endsWith('.css')).source
const dir = root + 'public/site-visitor'
await mkdir(dir, { recursive: true })
await writeFile(dir + '/personal-site-1.0.0.html', `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content=""><title>Personal Site</title><style>${css}
*{box-sizing:border-box}body{margin:0}#site .builder-canvas__output{min-height:100vh;min-width:0;margin:0;padding-inline:clamp(1rem,4vw,4rem);background:var(--personal-color-canvas);color:var(--personal-color-text);font-family:var(--personal-font-body)}
</style></head><body><div id="site"></div><script id="site-document" type="application/json">__SITE_DOCUMENT__</script>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script></body></html>`)
