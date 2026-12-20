import { randomBytes, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { github, permission } from './github.mjs'
import { monitor, OpsError, proxyConfig } from './monitor.mjs'

const secret = () => randomBytes(32).toString('base64url')
const invalid = () => { throw new OpsError('请求格式无效', 400) }

function fields(body, ...keys) {
  if (Object.keys(body).length !== keys.length || !keys.every(key => typeof body[key] === 'string')) invalid()
}

async function json(req) {
  const length = Number(req.headers['content-length'])
  if (req.headers['content-type'] !== 'application/json' || !Number.isInteger(length) ||
      length < 2 || length > 2048 || req.headers['transfer-encoding']) invalid()
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    invalid()
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid()
  return body
}

// 只有终端能批准配对。短码不用于 API 鉴权，配对票据、会话和 CSRF 密钥互相独立。
function pairing() {
  const tickets = new Map()
  let session
  function prune() {
    for (const [id, item] of tickets) if (Date.now() >= item.expires) tickets.delete(id)
  }
  function begin() {
    prune()
    if (tickets.size >= 8) throw new OpsError('待配对页面过多，请稍后再试', 429)
    const id = secret()
    let code
    do { code = String(randomInt(100000, 1000000)) } while ([...tickets.values()].some(item => item.code === code))
    tickets.set(id, { code, expires: Date.now() + 120_000, approved: false })
    return { id, code }
  }
  function accept(line) {
    prune()
    const entry = [...tickets.entries()].find(([, item]) => item.code === line.trim() && !item.approved)
    if (!entry) return console.error('配对码错误或已失效')
    session = null
    tickets.clear()
    const [id, item] = entry
    tickets.set(id, { ...item, approved: true })
    console.log('已批准本机配对，旧会话已失效')
  }
  function exchange(id) {
    prune()
    const item = tickets.get(id)
    if (!item) throw new OpsError('配对已失效，请重新配对', 401)
    if (!item.approved) return { waiting: true }
    tickets.delete(id)
    session = { id: secret(), csrf: secret(), expires: Date.now() + 3600_000 }
    return session
  }
  function authorize(headers) {
    if (!session || session.expires <= Date.now() || headers['x-studio-session'] !== session.id)
      throw new OpsError('会话已失效，请重新配对', 401)
    if (headers['x-studio-csrf'] !== session.csrf) throw new OpsError('安全校验失败', 403)
    return session
  }
  return { begin, accept, exchange, authorize }
}

function api({ snapshot, change, errorText, signal }, auth, policy, remote) {
  const sample = monitor(snapshot, errorText)
  let latest, checking, busy = false
  const refresh = async () => {
    latest = await sample()
    return latest
  }
  const timer = setInterval(refresh, 10_000).unref()
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })

  return async (req, body) => {
    const path = req.url
    if (path === '/api/pair') {
      fields(body)
      return auth.begin()
    }
    if (path === '/api/session') {
      fields(body, 'ticket')
      return auth.exchange(body.ticket)
    }
    const session = auth.authorize(req.headers)
    if (path === '/api/status' || path === '/api/refresh') {
      fields(body)
      const result = path === '/api/status' && latest ? latest : await refresh()
      return { ...result, policy, busy }
    }
    if (path === '/api/domain') {
      fields(body, 'domain')
      const state = await snapshot()
      return proxyConfig(body.domain, state.address)
    }
    if (busy || checking) throw new OpsError('已有操作进行中，请稍后再试')
    if (path === '/api/github') {
      fields(body)
      checking = true
      session.plan = session.branch = null
      try {
        const result = await remote.inspect()
        session.branch = result
        return result
      } finally {
        checking = false
      }
    }
    if (path === '/api/prepare') {
      const { action } = body
      let plan
      if (action === 'push') {
        fields(body, 'action', 'head', 'branch', 'remote')
        const branch = session.branch
        if (!branch?.canPush || branch.head !== body.head || branch.branch !== body.branch ||
            branch.remote !== body.remote) throw new OpsError('请先核对可推送的分支')
        plan = { action, ...branch, repo: policy.repo }
      } else {
        fields(body, 'action', 'commit', 'revision')
        const { commit, revision } = body
        if (action !== 'deploy' && action !== 'rollback') invalid()
        const state = await snapshot()
        if (state.revision !== revision) throw new OpsError('版本记录已变化，请刷新后重新确认')
        if (state.current === commit || !state.releases.some(item => item.commit === commit) ||
          (action === 'rollback' && !state.history.some(item => item.commit === commit)))
          throw new OpsError('请选择有效的目标版本，回退仅限已成功发布的版本')
        plan = { action, commit, revision, current: state.current, running: state.running }
      }
      session.plan = { ...plan, ticket: secret(), expires: Date.now() + 60_000 }
      return session.plan
    }
    if (path !== '/api/confirm') throw new OpsError('接口不存在', 404)
    fields(body, 'ticket')
    const plan = session.plan
    session.plan = null
    if (!plan || plan.ticket !== body.ticket || Date.now() >= plan.expires) throw new OpsError('确认已失效，请重新选择')
    busy = true
    try {
      if (plan.action === 'push') {
        session.branch = null
        return await remote.push(plan)
      }
      await change(plan)
      const result = await refresh()
      if (result.state?.current !== plan.commit || (plan.running && result.last.ok !== true))
        throw new OpsError('未能确认切换后的版本或健康状态，请刷新核实，勿直接重试')
      return result
    } finally {
      busy = false
    }
  }
}

async function assets() {
  const source = file => readFileSync(new URL(file, import.meta.url), 'utf8')
  const dependency = name => readFileSync(fileURLToPath(import.meta.resolve(name)))
  // 仅编译随包固定模板，不启动开发服务器、不暴露源码目录，也不在浏览器中执行动态代码。
  const { compileTemplate } = await import('vue/compiler-sfc')
  const { code, errors } = compileTemplate({
    filename: 'view.html', source: source('./view.html'), id: 'ops',
    compilerOptions: { mode: 'function', prefixIdentifiers: true },
  })
  if (errors.length) throw new OpsError('运维模板编译失败')
  return new Map([
    ['/', ['text/html', source('./index.html')]],
    ['/ops.css', ['text/css', source('./ops.css')]],
    ['/vue.js', ['text/javascript', dependency('vue/dist/vue.runtime.global.prod.js')]],
    ['/naive.js', ['text/javascript', dependency('naive-ui/dist/index.prod.js')]],
    ['/view.js', ['text/javascript', 'export default (() => {\n' + code + '\n})()']],
    ['/app.js', ['text/javascript', source('./app.mjs')]],
  ])
}

export async function serve(options) {
  const { args, signal, errorText, root } = options
  let policy, files
  try {
    policy = permission(args)
    files = await assets()
  } catch (error) {
    console.error(error instanceof OpsError ? error.message : '无法加载控制台资源，请检查 ops 目录及 npm ci 安装结果')
    process.exitCode = 1
    return
  }
  const auth = pairing()
  const handle = api(options, auth, policy, github(root, policy))
  const host = '127.0.0.1'
  let authority
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 8000, headersTimeout: 5000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      const headers = req.headers
      if (req.socket.remoteAddress !== host || headers.host !== authority || req.headersDistinct.host?.length !== 1 ||
          headers.forwarded || headers['x-forwarded-host'] || headers['x-forwarded-for'])
        throw new OpsError('主机校验失败', 403)
      const asset = files.get(req.url)
      if (req.method === 'GET' && asset) {
        res.setHeader('Content-Type', asset[0] + '; charset=utf-8')
        return res.end(asset[1])
      }
      if (req.method !== 'POST' || !req.url.startsWith('/api/')) throw new OpsError('资源不存在', 404)
      if (headers.origin !== 'http://' + authority || (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin'))
        throw new OpsError('请求来源无效', 403)
      const result = await handle(req, await json(req))
      res.end(JSON.stringify(result))
    } catch (error) {
      res.writeHead(error instanceof OpsError ? error.status : 409)
      res.end(JSON.stringify({ error: error instanceof OpsError ? error.message : errorText(error) }))
    }
  })
  signal.throwIfAborted()
  await once(server.listen(0, host), 'listening')
  if (signal.aborted) {
    server.close()
    return
  }
  authority = host + ':' + server.address().port
  const input = createInterface({ input: process.stdin })
  input.on('line', auth.accept)
  console.log(JSON.stringify({ url: 'http://' + authority + '/', message: '在此终端输入本机页面显示的 6 位配对码并回车' }))
  signal.addEventListener('abort', () => {
    input.close()
    server.close()
  }, { once: true })
}
