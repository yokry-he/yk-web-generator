import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { promisify } from 'node:util'
import { normalizePath } from 'vite'

const run = promisify(execFile)

export function devLoginCatalog(frontendRoot) {
  const configPath = resolve(frontendRoot, '../backend/internal/authn/login-themes.json')
  const sources = resolve(frontendRoot, 'assets/auth-brand/v1/sources')
  const snapshot = resolve(frontendRoot, '.cache/login-themes.dev.json')
  const generator = resolve(frontendRoot, 'scripts/generate-auth-brand-assets.mjs')
  let prepared = ''
  let pending

  async function fingerprint() {
    const files = (await readdir(sources)).filter(name => name.endsWith('.png')).sort()
    const stamps = await Promise.all([configPath, ...files.map(name => resolve(sources, name))].map(async path => {
      const info = await stat(path, { bigint: true })
      return [path, String(info.ino), String(info.size), String(info.ctimeNs)]
    }))
    return JSON.stringify(stamps)
  }

  // 刷新页面时等待图片就绪。并发导航共用编码任务，编码期间再次保存则以最新文件重试。
  async function prepare(server) {
    for (;;) {
      const before = await fingerprint()
      if (before === prepared) return
      const config = await readFile(configPath)
      await run(process.execPath, [generator, '--if-needed'], { cwd: frontendRoot })
      if (before !== await fingerprint()) continue
      await mkdir(dirname(snapshot), { recursive: true })
      const temp = snapshot + '.' + process.pid + '.tmp'
      await writeFile(temp, config)
      await rename(temp, snapshot)
      server.moduleGraph.onFileChange(snapshot)
      prepared = before
      return
    }
  }

  function refresh(server) {
    pending ??= prepare(server).finally(() => { pending = undefined })
    return pending
  }

  return {
    name: 'dev-login-catalog',
    apply: (_, env) => env.command === 'serve' && env.mode !== 'test',
    config: () => ({
      resolve: { alias: [{ find: /^(?:\.\.\/)+backend\/internal\/authn\/login-themes\.json$/, replacement: snapshot }] },
      // 只在显式导航时切换快照。生成图片引发的全页刷新会打断登录表单或设置草稿。
      server: { watch: { ignored: ['**/.cache/login-themes.dev.json*', '**/public/auth-brand/**'] } },
    }),
    async configureServer(server) {
      try {
        await refresh(server)
      } catch (error) {
        // 首次启动也可在修正源文件后刷新重试。
        server.config.logger.error('[登录主题] ' + (error.stderr || error.message))
      }
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        // 原子替换目录后，Vite 启动时建立的 public 文件索引还没有新文件。
        // 仅将固定格式的公开衍生图交给 Vite 的文件服务，复用 MIME、缓存和路径检查。
        if (['GET', 'HEAD'].includes(req.method) && /^\/auth-brand\/v1\/login-[a-z0-9-]+-(128|640|1024|1536)\.(jpg|webp)$/.test(path)) {
          req.url = '/@fs/' + normalizePath(resolve(server.config.publicDir, '.' + path))
          return next()
        }
        if (req.method !== 'GET' || !req.headers.accept?.includes('text/html') ||
          path.startsWith('/api/') || path.startsWith('/s/') || path.includes('.')) return next()
        try {
          await refresh(server)
          next()
        } catch (error) {
          server.config.logger.error('[登录主题] ' + (error.stderr || error.message))
          // 外观编辑错误提示留在设置页；已生成快照可供访客继续登录。
          if (prepared && !/^\/settings\/?$/.test(path)) return next()
          res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end('登录主题准备失败。请检查原图和主题配置，查看开发终端的具体错误，修正后刷新本页。')
        }
      })
    },
  }
}
