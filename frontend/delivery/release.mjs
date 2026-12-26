import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  chmodSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { createServer, request } from 'node:http'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = import.meta.dirname
const host = '127.0.0.1'
const address = process.env.STUDIO_ADDR ?? '127.0.0.1:8080'
const password = process.env.STUDIO_STAFF_PASSWORD
const usage = 'node release.mjs build | list | status | start | deploy [完整提交哈希] | rollback [完整提交哈希] | ops [--github=OWNER/REPO [--allow-push]]'
const sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const socketPath = './control.sock'
const stateFile = 'state.json'
const dataDir = 'data'
const marker = join(dataDir, '.studio-delivery.json')
const business = join(dataDir, 'business.json')
const interrupt = new AbortController()

/**
 * @typedef {{projectId: string, schemaVersion: 1}} Project
 * @typedef {Project & {commit: string, sha256: string, builtAt: string}} Release
 * @typedef {{action: 'deploy' | 'rollback', commit: string, at: string}} Switch
 * @typedef {Project & {releases: Release[], history: Switch[]}} State
 * @typedef {{child: import('node:child_process').ChildProcess, port: number, exited: boolean, done: Promise<void>, error?: string}} App
 * @typedef {{app: App | null, active: number, gate: Promise<void> | null, closing: boolean}} Live
 */
class ReleaseError extends Error {}

/** @param {unknown} condition @param {string} message @returns {asserts condition} */
function check(condition, message) {
  if (!condition) throw new ReleaseError(message)
}

function errorText(error) {
  return error instanceof ReleaseError ? error.message : '本机发布失败，请检查文件、目录权限和端口占用：' + (error.code ?? '未知错误')
}

function json(file) {
  check(lstatSync(file, { throwIfNoEntry: false })?.isFile(), '缺少必需的普通文件：' + basename(file))
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new ReleaseError('无法读取 JSON，请检查文件：' + basename(file))
  }
}

function atomicWrite(file, value) {
  const temp = file + '.' + randomUUID()
  try {
    writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', flush: true })
    renameSync(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** @returns {Project} */
function manifest(dir) {
  const { projectId, schemaVersion } = json(join(dir, 'delivery.json')) ?? {}
  check(typeof projectId === 'string' && projectId.trim(), 'delivery.json 缺少有效 projectId')
  check(schemaVersion === 1, '仅支持 schemaVersion 1，请先备份数据并确认迁移方案')
  return { projectId, schemaVersion }
}

function compatible(project, other) {
  check(other?.projectId === project.projectId, '项目不匹配，请为不同项目使用独立的 STUDIO_RELEASE_DIR')
  check(other.schemaVersion === project.schemaVersion, '数据版本不兼容，请先备份并核对迁移方案，禁止直接修改版本号')
}

// 使用短相对路径绑定本机控制套接字，避免 macOS 的路径长度限制。构建始终显式指定 cwd。
function enterStore(project, create) {
  const location = process.env.STUDIO_RELEASE_DIR ?? join(homedir(), '.studio-releases', digest(project.projectId))
  check(isAbsolute(location), 'STUDIO_RELEASE_DIR 必须是工程外的绝对路径')
  const inside = dir => dir === root || dir.startsWith(root + sep)
  let parent = resolve(location)
  while (!existsSync(parent)) parent = resolve(parent, '..')
  check(!inside(realpathSync(parent)), '发布目录必须在工程外')
  if (create) mkdirSync(location, { recursive: true, mode: 0o700 })
  if (!existsSync(location)) return false
  const info = lstatSync(location)
  check(info.isDirectory() && !inside(realpathSync(location)), '发布目录必须是工程外的独立目录，不能使用符号链接')
  check(info.uid === process.getuid?.() && !(info.mode & 0o022), '发布目录必须由当前用户拥有且不可由组或其他用户写入')
  process.chdir(location)
  return true
}

async function locked(work) {
  const file = 'operation.lock'
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' })
  } catch (error) {
    if (error.code === 'EEXIST') throw new ReleaseError('已有发布操作，请稍后重试或核对 operation.lock 的进程')
    throw error
  }
  try {
    return await work()
  } finally {
    rmSync(file)
  }
}

function checkData(project, remember = false) {
  check(lstatSync(dataDir, { throwIfNoEntry: false })?.isDirectory(), '业务数据目录缺失或无效，拒绝创建空库')
  const bound = json(marker)
  compatible(project, bound)
  // 官网可不启用业务库。记录首次真实初始化，此后即使回退到官网也不能把丢失的库当作首次启动。
  const file = lstatSync(business, { throwIfNoEntry: false })
  check(file ? file.isFile() : !bound.businessInitialized, '业务数据文件缺失或无效，请检查备份，拒绝创建空库')
  const cms = lstatSync(join(dataDir, 'cms-records.json'), { throwIfNoEntry: false })
  check(cms ? cms.isFile() : !bound.cmsInitialized, 'CMS 内容文件缺失或无效，请检查备份')
  if (remember && ((file && !bound.businessInitialized) || (cms && !bound.cmsInitialized))) {
    atomicWrite(marker, { ...bound, businessInitialized: !!file, cmsInitialized: !!cms })
  }
}

/** @param {Project} project @returns {State} */
function loadState(project, init = false) {
  if (init && !existsSync(stateFile)) {
    check(readdirSync('.').every(name => name === 'operation.lock'), '未绑定的发布目录必须为空，请不要复用已有数据目录')
    mkdirSync(dataDir)
    atomicWrite(marker, project)
    atomicWrite(stateFile, { ...project, releases: [], history: [] })
  }
  const state = json(stateFile)
  compatible(project, state)
  checkData(project)
  check(Array.isArray(state.releases) && Array.isArray(state.history), '发布记录无效，请检查备份')
  for (const item of state.releases) {
    compatible(project, item)
    check(typeof item.commit === 'string' && sha.test(item.commit) && /^[a-f0-9]{64}$/.test(item.sha256), '构建记录损坏')
  }
  const commits = new Set(state.releases.map(item => item.commit))
  check(commits.size === state.releases.length && state.history.every(item =>
    commits.has(item?.commit) && ['deploy', 'rollback'].includes(item.action)), '发布记录与构建记录不一致')
  return state
}

/** @param {State} state */
function status(state) {
  return {
    projectId: state.projectId, schemaVersion: state.schemaVersion,
    current: state.history.at(-1)?.commit ?? null, previous: state.history.at(-2)?.commit ?? null,
    dataDir: resolve(dataDir),
  }
}

/** @param {Release} release */
function binary(release) {
  const path = resolve(release.commit + '.bin')
  check(lstatSync(path, { throwIfNoEntry: false })?.isFile() && digest(readFileSync(path)) === release.sha256,
    '构建产物缺失或 SHA-256 校验失败，拒绝切换')
  return path
}

// 不把运行口令传给 Git、npm、Go。关闭 Git 按需拉取、npm 联网和 Go 自动下载工具链。
const buildEnv = {
  ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_OPTIONAL_LOCKS: '0',
  npm_config_offline: 'true', GOPROXY: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off',
}
for (const key of ['STUDIO_STAFF_PASSWORD', 'STUDIO_DATA_DIR', 'STUDIO_RELEASE_DIR', 'STUDIO_ADDR', 'STUDIO_PUBLIC_DATASETS', 'STUDIO_CMS_USERS',
  'STUDIO_CONNECTORS', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete buildEnv[key]

function run(program, args, cwd, failure, env = buildEnv) {
  try {
    return execFileSync(program, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim()
  } catch (error) {
    throw new ReleaseError(failure + '（' + (error.code ?? error.signal ?? '退出码 ' + error.status) + '）')
  }
}

function cleanHead() {
  const git = (...args) => run('git', args, root, '请在独立、已提交的本地 Git 工程根目录运行')
  check(realpathSync(git('rev-parse', '--show-toplevel')) === root, '请在独立 Git 工程根目录运行')
  const commit = git('rev-parse', '--verify', 'HEAD^{commit}')
  check(sha.test(commit) && !git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'),
    '工作树或暂存区不干净，请先处理所有改动及未跟踪文件')
  return commit
}

/** @param {Project} project @param {string} commit */
function build(project, commit) {
  const state = loadState(project, true)
  const cached = state.releases.find(item => item.commit === commit)
  if (cached) {
    binary(cached)
    return cached
  }
  const temp = mkdtempSync(resolve('.build-'))
  try {
    // 独立索引固定 HEAD，避免忽略文件、旧 dist 和构建途中修改源码混入产物。
    const src = join(temp, 'source')
    const env = { ...buildEnv, GIT_INDEX_FILE: join(temp, 'index') }
    run('git', ['read-tree', commit], root, '无法读取本地提交', env)
    run('git', ['checkout-index', '--all', '--prefix=' + src + sep], root, '无法导出提交快照', env)
    compatible(project, manifest(src))
    const pkg = json(join(src, 'package.json'))
    if (pkg.dependencies || pkg.devDependencies) {
      run('npm', ['ci', '--offline', '--include=dev', '--no-audit', '--no-fund'], src, '离线安装失败，请核对锁文件并先在工程根目录准备 npm ci 缓存')
    }
    run('npm', ['run', 'build'], src, '前端构建失败，请检查 npm run build')
    const output = join(temp, 'studioapp')
    run('go', ['build', '-o', output, '.'], join(src, 'server'), '服务构建失败，请在 server 检查 go build 及本地 Go 版本')
    check(cleanHead() === commit, '构建期间 HEAD 已改变，未登记产物')
    const release = { ...project, commit, sha256: digest(readFileSync(output)), builtAt: new Date().toISOString() }
    chmodSync(output, 0o500)
    renameSync(output, commit + '.bin')
    state.releases.push(release)
    atomicWrite(stateFile, state)
    return release
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

async function localPort() {
  const server = createServer().listen(0, host)
  await once(server, 'listening')
  const bound = server.address()
  await new Promise(resolve => server.close(resolve))
  check(bound && typeof bound !== 'string', '无法分配本机测试端口')
  return bound.port
}

/** @param {App | null | undefined} app */
async function stop(app) {
  if (!app || app.exited) return
  app.child.kill('SIGTERM')
  // 给 Go 的 10 秒优雅关闭期限留出余量；必须等到子进程真正退出。
  const timer = setTimeout(() => app.child.kill('SIGKILL'), 12_000)
  await app.done.finally(() => clearTimeout(timer))
}

/** @returns {Promise<App>} */
async function launch(path, data) {
  interrupt.signal.throwIfAborted()
  const port = await localPort()
  const addr = host + ':' + port
  const child = spawn(path, [], {
    env: {
      STUDIO_ADDR: addr, STUDIO_DATA_DIR: resolve(data), STUDIO_STAFF_PASSWORD: password,
      STUDIO_PUBLIC_DATASETS: process.env.STUDIO_PUBLIC_DATASETS,
      STUDIO_CMS_USERS: process.env.STUDIO_CMS_USERS,
      STUDIO_CONNECTORS: process.env.STUDIO_CONNECTORS,
    },
    stdio: 'ignore',
  })
  const done = once(child, 'close').then(() => undefined, error => { app.error = error.code }).finally(() => { app.exited = true })
  /** @type {App} */
  const app = { child, port, exited: false, done }
  try {
    const deadline = Date.now() + 8000
    while (!app.exited && Date.now() < deadline) {
      interrupt.signal.throwIfAborted()
      let response
      try {
        response = await fetch('http://' + addr + '/healthz', {
          redirect: 'error', signal: AbortSignal.timeout(800), headers: { connection: 'close' },
        })
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw new ReleaseError('健康检查连接失败或超时')
        await delay(50)
        continue
      }
      const body = await response.json().catch(() => null)
      check(response.status === 200 && body?.ok === true, '健康检查未通过，要求 HTTP 200 和 JSON ok: true')
      if (process.env.STUDIO_CMS_USERS) check(response.headers.get('x-studio-cms-version') === '1', '目标程序不支持 CMS')
      if (process.env.STUDIO_CONNECTORS) check(response.headers.get('x-studio-connectors-version') === '1', '目标程序不支持外部 API')
      await delay(50)
      interrupt.signal.throwIfAborted()
      check(!app.exited, '服务在健康检查后退出')
      return app
    }
    if (app.error) throw new ReleaseError('无法启动服务：' + app.error)
    throw new ReleaseError('服务提前退出或启动超时，请核对口令、运行环境和数据兼容性')
  } catch (error) {
    await stop(app)
    throw error
  }
}

async function probe(path) {
  const dir = mkdtempSync(resolve('.probe-'))
  try {
    // 预检只读当前数据的副本。失败候选即使在启动时写文件也不会污染线上。
    cpSync(dataDir, dir, {
      recursive: true, mode: constants.COPYFILE_FICLONE,
      filter(source) {
        if (/^\.(business|cms-records)-.*\.tmp$/.test(basename(source))) return false
        const item = lstatSync(source)
        check(item.isDirectory() || item.isFile(), '业务数据目录包含链接或特殊文件，无法安全预检')
        return true
      },
    })
    await stop(await launch(path, dir))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** @param {State} state @param {string} commit */
function findRelease(state, commit) {
  const release = state.releases.find(item => item.commit === commit)
  check(release, '未找到已构建版本，请先执行 build')
  return binary(release)
}

// 将确认绑定到完整切换序列；即使中途切回同一提交，旧确认也不能继续执行。
function revision(state) {
  return digest(JSON.stringify([state.projectId, state.history]))
}

/** @param {Project} project @param {'deploy'|'rollback'} action @param {string | undefined} target @param {Live} [live] @param {string} [expected] */
async function activate(project, action, target, live, expected) {
  const state = loadState(project)
  check(expected === undefined || revision(state) === expected, '版本记录已变化，请刷新后重新确认')
  const { current, previous } = status(state)
  const commit = target ?? previous
  check(commit && (action === 'deploy' || state.history.some(item => item.commit === commit)),
    '只能回退到有成功发布记录的版本')
  const path = findRelease(state, commit)
  if (current === commit) return status(state)
  await probe(path)
  checkData(project)
  const save = () => {
    interrupt.signal.throwIfAborted()
    checkData(project, true)
    state.history.push({ action, commit, at: new Date().toISOString() })
    // 一个文件同时提交版本指针和切换记录，最后两次成功切换即 current / previous。
    atomicWrite(stateFile, state)
  }
  if (!live) {
    // 停服发布也验证正式目录权限与启动条件，不能仅凭副本健康就更新指针。
    await stop(await launch(findRelease(state, commit), dataDir))
    save()
    return status(state)
  }
  // 代理断开不代表业务写入已经结束。正式目录始终只有一个进程拥有写入权。
  const old = live.app
  check(old && current && !old.exited, '运行中的应用状态异常，拒绝切换')
  const fallback = findRelease(state, current)
  const gate = Promise.withResolvers()
  live.gate = gate.promise
  let candidate
  try {
    await drain(live)
    interrupt.signal.throwIfAborted()
    live.app = null
    await stop(old)
    check(old.child.exitCode === 0 || old.child.signalCode === 'SIGTERM', '旧版本未正常退出，本次切换已取消')
    checkData(project)
    candidate = await launch(findRelease(state, commit), dataDir)
    save()
    live.app = candidate
    monitor(live, candidate)
  } catch (error) {
    await stop(candidate)
    if (!live.app && !live.closing && !interrupt.signal.aborted) {
      try {
        checkData(project)
        live.app = await launch(fallback, dataDir)
        monitor(live, live.app)
      } catch (recovery) {
        const failure = new ReleaseError('候选启动失败且旧版本无法恢复，请检查数据后手动 start：' + errorText(recovery))
        interrupt.abort(failure)
        throw failure
      }
    }
    throw error
  } finally {
    live.gate = null
    gate.resolve(undefined)
  }
  return status(state)
}

/** @param {Live} live @param {App} app */
function monitor(live, app) {
  app.done.then(() => {
    if (live.app !== app || live.closing) return
    const failure = new ReleaseError('当前应用意外退出，请检查运行环境和数据后重新 start')
    report(failure)
    interrupt.abort(failure)
  })
}

/** @param {Live} live */
async function drain(live) {
  const deadline = Date.now() + 10_000
  while (live.active && Date.now() < deadline) await delay(25)
  check(!live.active, '仍有请求处理中，本次切换已取消')
}

/** @param {Live} live @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
async function forward(live, req, res) {
  if (live.gate) await live.gate
  if (res.destroyed) return
  if (!live.app || live.app.exited || live.closing) return res.writeHead(503).end()
  const upstream = request({
    host, port: live.app.port, method: req.method, path: req.url, agent: false,
    headers: { ...req.headers, connection: 'close' }, signal: AbortSignal.timeout(30_000),
  }, response => {
    res.writeHead(response.statusCode ?? 502, response.headers)
    response.on('error', () => res.destroy())
    response.pipe(res)
  })
  live.active++
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502).end()
    else res.destroy()
  })
  upstream.once('close', () => { live.active-- })
  req.on('error', () => upstream.destroy())
  req.pipe(upstream)
}

// 控制消息只走发布目录内的 Unix 套接字，不在访客 HTTP 端口暴露发布 API。
function sendControl(action, commit, { expected, inspect = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, method: action === 'status' ? 'GET' : 'POST',
      headers: inspect ? { 'x-studio-revision': '1' } : expected ? { 'if-match': expected } : {},
      path: '/' + action + (commit ? '/' + commit : ''), signal: AbortSignal.timeout(inspect ? 3000 : 90_000),
    }, async response => {
      try {
        let body = ''
        for await (const part of response) body += part
        const result = JSON.parse(body)
        check(response.statusCode === 200, result.error)
        resolve(result)
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', () => reject(new ReleaseError(inspect ? '未能读取运行状态，请检查 start 进程' :
      '无法确认运行中服务的切换结果，请检查 start 进程和 status，勿自动重试')))
    req.end()
  })
}

async function start(project) {
  const match = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(address)
  check(match && Number(match[1]) <= 65535, 'STUDIO_ADDR 仅允许 127.0.0.1:端口（1–65535）')
  /** @type {Live} */
  const live = { app: null, active: 0, gate: null, closing: false }
  const web = createServer((req, res) => {
    forward(live, req, res).catch(() => res.destroy())
  })
  let switching
  const control = createServer(async (req, res) => {
    try {
      check(!live.closing, '服务正在关闭')
      if (req.method === 'GET' && req.url === '/status') {
        const state = loadState(project)
        const result = { ...status(state), running: Boolean(live.app && !live.app.exited), address }
        if (req.headers['x-studio-revision'] === '1') {
          check(!switching, '正在切换版本，请稍后刷新')
          return res.end(JSON.stringify({ ...result, revision: revision(state) }))
        }
        return res.end(JSON.stringify(result))
      }
      const [, action, target, extra] = (req.url ?? '').split('/')
      check(req.method === 'POST' && extra === undefined && (action === 'deploy' || action === 'rollback') &&
        (sha.test(target) || (action === 'rollback' && !target)), usage)
      check(!switching, '已有切换进行中')
      switching = locked(() => activate(project, action, target || undefined, live, req.headers['if-match']))
      try {
        res.end(JSON.stringify(await switching))
      } finally {
        switching = null
      }
    } catch (error) {
      res.writeHead(409).end(JSON.stringify({ error: errorText(error) }))
    }
  })

  async function shutdown() {
    if (live.closing) return
    live.closing = true
    web.close()
    if (switching) await switching.catch(() => {}) // 控制端已向调用方返回失败原因。
    try {
      await drain(live)
    } finally {
      await stop(live.app)
      control.close()
    }
  }
  try {
    await locked(async () => {
      check(!existsSync(socketPath), '已有服务或遗留 control.sock，请先核实原进程')
      const state = loadState(project)
      const { current } = status(state)
      check(current, '尚未发布，请先执行 deploy')
      live.app = await launch(findRelease(state, current), dataDir)
      checkData(project, true)
      await once(web.listen(Number(match[1]), host), 'listening')
      await once(control.listen(socketPath), 'listening')
      interrupt.signal.throwIfAborted()
      console.log(JSON.stringify({ ...status(state), address, running: true }))
    })
  } catch (error) {
    await shutdown()
    throw error
  }
  interrupt.signal.addEventListener('abort', () => shutdown().catch(report), { once: true })
  if (live.app) monitor(live, live.app)
}

// CLI 与控制台共用同一份状态、控制套接字和互斥锁。浏览器没有构建、启动或指定目录的能力。
async function operations(project, args) {
  const { serve } = await import('./ops/server.mjs')
  let entered = false
  function read() {
    compatible(project, manifest(root))
    // 首次建库前允许空状态。进入后固定进程工作目录，避免并发采样改变正在发布的相对路径。
    if (!entered) entered = enterStore(project, false)
    if (!entered || (!existsSync(stateFile) && !readdirSync('.').length)) {
      return { ...project, releases: [], history: [] }
    }
    return loadState(project)
  }
  async function snapshot() {
    const state = read()
    const version = revision(state)
    const live = state.history.length && existsSync(socketPath) ? await sendControl('status', undefined, { inspect: true }) : null
    check(!live || live.revision === version, '状态已变化或运行端不支持版本确认，请刷新或升级并重启 start')
    const { current, previous } = status(state)
    return {
      ...project, current, previous, revision: version, running: live?.running ?? false, address: live?.address ?? address,
      releases: state.releases.map(({ commit, builtAt, sha256 }) => ({ commit, builtAt, sha256 })),
      history: state.history.map(({ action, commit, at }) => ({ action, commit, at })),
    }
  }
  async function change({ action, commit, revision: expected, running }) {
    check((action === 'deploy' || action === 'rollback') && sha.test(commit) && /^[a-f0-9]{64}$/.test(expected), usage)
    const state = read()
    check(state.releases.some(item => item.commit === commit), '未找到已构建版本')
    if (running) {
      const live = await sendControl('status', undefined, { inspect: true })
      check(live.running && live.revision === expected, '运行端已变化，请刷新或重启 start 后重新确认')
      return sendControl(action, commit, { expected })
    }
    return locked(() => {
      check(!existsSync(socketPath), '服务刚刚启动，请重试')
      return activate(project, action, commit, undefined, expected)
    })
  }
  return serve({ args, snapshot, change, errorText, signal: interrupt.signal, root })
}

/** @param {string[]} args */
async function main(args) {
  const [action, arg, ...rest] = args
  process.umask(0o077)
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => interrupt.abort(new ReleaseError('已中断发布操作')))
  }
  if (!action || action === '--help') return console.log(usage)
  if (action === 'ops') return operations(manifest(root), args.slice(1))
  const change = action === 'deploy' || action === 'rollback'
  check(!rest.length && (change ? arg === undefined || sha.test(arg) :
    ['build', 'start', 'status', 'list'].includes(action) && arg === undefined), usage)
  const project = manifest(root)
  const commit = action === 'build' || (action === 'deploy' && !arg) ? cleanHead() : arg
  const exists = enterStore(project, action === 'build')
  if (action === 'build') return locked(() => build(project, commit))
  if (!exists || (!existsSync(stateFile) && readdirSync('.').length === 0)) {
    check(action === 'list' || action === 'status', '尚未构建，请先执行 build')
    return action === 'list' ? { ...project, releases: [], history: [] } :
      { ...project, current: null, previous: null, running: false }
  }
  const state = loadState(project)
  if (action === 'list') return state
  if (action === 'start') return start(project)
  if (existsSync(socketPath)) return sendControl(action, commit)
  if (action === 'status') return { ...status(state), running: false }
  check(change, usage)
  return locked(() => {
    check(!existsSync(socketPath), '服务刚刚启动，请重试')
    return activate(project, action, commit)
  })
}

function report(error) {
  console.error(errorText(error))
  process.exitCode = 1
}

try {
  const result = await main(process.argv.slice(2))
  if (result) console.log(JSON.stringify(result))
} catch (error) {
  report(error)
}
