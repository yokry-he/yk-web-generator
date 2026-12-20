// 与旧工作台并行运行，使用已初始化的本机开发库，不执行迁移或重设管理员。
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { createServer } from 'vite'
import { sandboxAIEnv } from './studio-ai-env.mjs'

const root = resolve(import.meta.dirname, '../..')
const frontend = resolve(root, 'frontend')
const envFile = resolve(root, process.env.YK_DEV_ENV_FILE || 'deployments/private.env')
const config = parseEnv(await readFile(envFile, 'utf8'))
const aiConfig = await sandboxAIEnv()
const webPort = Number(process.env.YK_STUDIO_PORT || 5182)
const apiPort = Number(process.env.YK_STUDIO_API_PORT || 8092)
const origin = 'http://localhost:' + webPort
const target = 'http://127.0.0.1:' + apiPort
const binary = resolve(root, '.run/studio-api-' + apiPort)
await mkdir(resolve(root, '.run'), { recursive: true })
execFileSync('go', ['build', '-o', binary, './backend/cmd/server'], { cwd: root, stdio: 'inherit' })

// Vite 跟随该实例的端口；保留浏览器发送的 Origin，仍由 Go 做严格的来源检查。
process.env.YK_DEV_API_ORIGIN = target
const web = await createServer({
  root: frontend,
  server: { host: 'localhost', port: webPort, strictPort: true },
})
const api = spawn(binary, [], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    ...aiConfig,
    PORT: String(apiPort),
    YK_DEV_LOOPBACK_ONLY: 'true',
    AUTH_PUBLIC_ORIGIN: origin,
    AUTH_ALLOW_INSECURE_LOOPBACK: config.AUTH_ALLOW_INSECURE_LOOPBACK || 'true',
    MYSQL_HOST: '127.0.0.1',
    MYSQL_PORT: process.env.YK_DEV_MYSQL_PORT || config.MYSQL_PORT || '3306',
    MYSQL_DATABASE: config.MYSQL_DATABASE,
    MYSQL_USER: config.MYSQL_USER,
    MYSQL_PASSWORD: config.MYSQL_PASSWORD,
    BUILDER_PERSISTENCE_ENABLED: 'true',
    ALLOW_PRIVATE_DB_MIGRATION: 'false',
    YK_DEV_LOGIN_CATALOG: resolve(frontend, '.cache/login-themes.dev.json'),
    PREVIEW_WORKSPACE_DIR: resolve(root, '.run/studio-previews'),
    DEPLOYMENT_WORKSPACE_DIR: resolve(root, '.run/studio-deployments'),
  },
})
const done = once(api, 'exit')
const stop = () => api.kill('SIGTERM')
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
try {
  for (let i = 0; i < 60; i++) {
    if (api.exitCode !== null || api.signalCode) throw new Error('Studio API 启动失败，请检查数据库和端口')
    const response = await fetch(target + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (response?.ok) break
    if (i === 59) throw new Error('Studio API 启动超时')
    await wait(250)
  }
  await web.listen()
  // GET 健康检查无法发现来源不匹配。空表单应进入参数校验，且不尝试任何账号的密码。
  const probe = await fetch(origin + '/api/login', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (probe.status !== 400 || (await probe.json()).code !== 'invalid_json') {
    throw new Error('Studio 登录代理未通过来源检查，请核对 API 与前端端口')
  }
  console.log('Studio 已就绪：' + origin + '/studio/')
  const [code] = await done
  process.exitCode = code ?? 1
} finally {
  stop()
  await web.close()
}
