// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { devLoginCatalog } from './dev-login-catalog.mjs'

it('刷新等待同一轮生成，失败保留旧目录，修复后无需重新启动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'login-dev-refresh-'))
  try {
    const frontend = join(root, 'frontend')
    const sources = join(frontend, 'assets/auth-brand/v1/sources')
    const scripts = join(frontend, 'scripts')
    const catalogDir = join(root, 'backend/internal/authn')
    await Promise.all([sources, scripts, catalogDir].map(path => mkdir(path, { recursive: true })))
    const catalog = join(catalogDir, 'login-themes.json')
    const snapshot = join(frontend, '.cache/login-themes.dev.json')
    // 图片编码和元数据已有独立测试；此夹具只模拟生成器的成功与缺图失败。
    await writeFile(join(scripts, 'generate-auth-brand-assets.mjs'), [
      "import { readFile, access } from 'node:fs/promises'",
      "const { ids } = JSON.parse(await readFile('../backend/internal/authn/login-themes.json', 'utf8'))",
      "for (const id of ids) await access('assets/auth-brand/v1/sources/' + id + '.png')",
    ].join('\n'))
    await writeFile(catalog, JSON.stringify({ ids: [] }))
    let middleware
    const invalidate = vi.fn()
    await devLoginCatalog(frontend).configureServer({
      middlewares: { use: fn => { middleware = fn } },
      moduleGraph: { onFileChange: invalidate },
      config: { logger: { error: vi.fn() } },
    })
    async function navigate(url) {
      const res = { writeHead: vi.fn(), end: vi.fn() }
      const next = vi.fn()
      await middleware({ url, method: 'GET', headers: { accept: 'text/html' } }, res, next)
      return next.mock.calls.length ? 200 : res.writeHead.mock.calls[0][0]
    }
    const draft = { ids: ['login-new'] }
    await writeFile(catalog, JSON.stringify(draft))
    expect(await navigate('/settings?tab=loginAppearance')).toBe(503)
    expect(await navigate('/login')).toBe(200)
    expect(JSON.parse(await readFile(snapshot, 'utf8'))).toEqual({ ids: [] })
    await writeFile(join(sources, 'login-new.png'), 'fixture')
    expect(await Promise.all([navigate('/settings'), navigate('/login')])).toEqual([200, 200])
    expect(JSON.parse(await readFile(snapshot, 'utf8'))).toEqual(draft)
    expect(invalidate).toHaveBeenCalledTimes(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
