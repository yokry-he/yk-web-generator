import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { github, permission } from './ops/github.mjs'
import { health, monitor, proxyConfig } from './ops/monitor.mjs'

const server = String.raw`package main

import (
    _ "embed"
    "fmt"
    "io"
    "log"
    "net/http"
    "os"
    "os/signal"
    "path/filepath"
    "syscall"
    "time"
)

//go:embed dist/index.html
var version string

func main() {
    dir := os.Getenv("STUDIO_DATA_DIR")
    if !filepath.IsAbs(dir) || (version != "static" && os.Getenv("STUDIO_STAFF_PASSWORD") == "") {
        log.Fatal("缺少绝对数据目录或员工口令")
    }
    if err := os.MkdirAll(dir, 0700); err != nil { log.Fatal(err) }
    file := filepath.Join(dir, "records")
    if version == "unhealthy" { os.WriteFile(file, []byte("污染"), 0600) }
    if version == "late" && filepath.Base(dir) == "data" { os.Exit(1) }
    db := filepath.Join(dir, "business.json")
    if _, err := os.Stat(db); os.IsNotExist(err) && version != "static" {
        if err := os.WriteFile(db, []byte("{\"schemaVersion\":1}"), 0600); err != nil { log.Fatal(err) }
    }
    if _, err := os.Stat(filepath.Join(dir, "hold-start")); err == nil {
        os.WriteFile(filepath.Join(dir, "starting"), []byte(fmt.Sprint(os.Getpid())), 0600)
        time.Sleep(10 * time.Second)
    }
    // 正式目录独占锁：旧服务处理退出信号时仍可能有未完成的写盘。
    if filepath.Base(dir) == "data" {
        owner := filepath.Join(dir, "writer")
        f, err := os.OpenFile(owner, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
        if err != nil { log.Fatal("出现两个写入者") }
        f.Close()
        stop := make(chan os.Signal, 1)
        signal.Notify(stop, syscall.SIGTERM)
        go func() {
            <-stop
            time.Sleep(80*time.Millisecond)
            os.Remove(owner)
            os.Exit(0)
        }()
    }
    http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
        w.Header().Set("Content-Type", "application/json")
        fmt.Fprintf(w, "{\"ok\":%t}", version != "unhealthy")
    })
    http.HandleFunc("/records", func(w http.ResponseWriter, r *http.Request) {
        if r.Method == "POST" {
            hold := filepath.Join(dir, "hold-write")
            if _, err := os.Stat(hold); err == nil {
                os.WriteFile(filepath.Join(dir, "writing"), nil, 0600)
                for i := 0; i < 500; i++ {
                    if _, err := os.Stat(hold); err != nil { break }
                    time.Sleep(10 * time.Millisecond)
                }
            }
            f, err := os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
            if err != nil { w.WriteHeader(500); return }
            _, err = io.Copy(f, r.Body)
            if f.Close() != nil || err != nil { w.WriteHeader(500); return }
        }
        data, err := os.ReadFile(file)
        if err != nil && !os.IsNotExist(err) { w.WriteHeader(500); return }
        fmt.Fprintf(w, "%s:%s", version, data)
    })
    log.Fatal(http.ListenAndServe(os.Getenv("STUDIO_ADDR"), nil))
}
`

async function waitFor(file) {
  const until = Date.now() + 4000
  while (!existsSync(file)) {
    assert.ok(Date.now() < until, '等待测试同步点超时')
    await delay(10)
  }
}

async function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-release-')))
  const cwd = join(root, 'repo')
  let child
  async function stop() {
    if (!child?.pid) return
    const running = child
    child = undefined
    try {
      if (running.exitCode === null && running.signalCode === null) {
        const exited = once(running, 'exit')
        running.kill('SIGTERM')
        const timer = setTimeout(() => running.kill('SIGKILL'), 5000)
        await exited.finally(() => clearTimeout(timer))
      }
    } finally {
      // 独立进程组只包含本次 start 及其后代，异常退出时也回收 Go 服务。
      try { process.kill(-running.pid, 'SIGKILL') } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
  }
  t.after(async () => {
    try { await stop() } finally { rmSync(root, { recursive: true, force: true }) }
  })

  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const bound = socket.address()
  assert.ok(bound && typeof bound !== 'string')
  const addr = `127.0.0.1:${bound.port}`
  await new Promise(resolve => socket.close(resolve))
  // 仅继承工具搜索路径，避免外部 GIT_DIR、索引文件或用户配置指向真实仓库。
  const env = {
    PATH: process.env.PATH, HOME: root, GIT_CEILING_DIRECTORIES: root,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null',
    GIT_AUTHOR_NAME: '发布测试', GIT_COMMITTER_NAME: '发布测试',
    GIT_AUTHOR_EMAIL: 'release@example.invalid', GIT_COMMITTER_EMAIL: 'release@example.invalid',
    STUDIO_RELEASE_DIR: join(root, 'releases'), STUDIO_ADDR: addr,
    STUDIO_STAFF_PASSWORD: randomBytes(24).toString('base64url') + 'Aa1!',
  }
  const options = /** @type {const} */ ({ cwd, env, encoding: 'utf8' })
  const git = (...args) => execFileSync('git', args, options).trim()
  const write = (name, value) => writeFileSync(join(cwd, name), value)
  mkdirSync(join(cwd, 'server'), { recursive: true })
  git('init', '-q', '--template=')
  copyFileSync(new URL('./release.mjs', import.meta.url), join(cwd, 'release.mjs'))
  write('.gitignore', '/server/dist/\n/.env\n/node_modules/\n')
  write('.env', '仅存在于工作树的忽略文件')
  write('server/go.mod', 'module studioapp\n\ngo 1.22\n')
  write('server/main.go', server)
  write('package.json', JSON.stringify({ private: true, devDependencies: {}, scripts: { build: 'node build.mjs' } }))
  write('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': {} } }))
  write('build.mjs', `
    import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
    const version = readFileSync('version', 'utf8')
    if (existsSync('.env') || process.env.STUDIO_STAFF_PASSWORD || process.env.npm_config_offline !== 'true') process.exit(2)
    if (version === 'broken') process.exit(1)
    if (version === 'bad-go') writeFileSync('server/main.go', 'invalid')
    mkdirSync('server/dist', { recursive: true })
    writeFileSync('server/dist/index.html', version)
  `)

  function prepare(version, projectId = 'studio-test', schemaVersion = 1) {
    write('delivery.json', JSON.stringify({ projectId, schemaVersion }))
    write('version', version)
  }
  prepare('v1')
  function commit(version, ...metadata) {
    prepare(version, ...metadata)
    git('add', '.')
    git('commit', '-qm', version)
    return git('rev-parse', 'HEAD')
  }
  function run(...args) {
    const timeout = args[0] === 'build' ? 120_000 : 15_000
    const result = spawnSync(process.execPath, ['release.mjs', ...args], { ...options, timeout })
    if (result.error) throw result.error
    assert.equal(result.signal, null, args.join(' '))
    if (env.STUDIO_STAFF_PASSWORD) assert.ok(!(result.stdout + result.stderr).includes(env.STUDIO_STAFF_PASSWORD))
    return result
  }
  function cli(...args) {
    const result = run(...args)
    assert.equal(result.status, 0, `${args.join(' ')} 失败：${result.stderr}`)
    return JSON.parse(result.stdout)
  }
  function fails(...args) {
    assert.notEqual(run(...args).status, 0, `${args.join(' ')} 应失败`)
  }
  function build(version) {
    const sha = commit(version)
    assert.equal(cli('build').commit, sha)
    return sha
  }
  async function records(expected, body) {
    const response = await fetch(`http://${addr}/records`, {
      method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(8000),
    })
    assert.equal(response.status, 200)
    assert.equal(await response.text(), expected)
  }
  // 只轮询读取，写入只发一次，避免重试造成重复记录。
  async function ready(expected) {
    const deadline = Date.now() + 10_000
    for (;;) {
      assert.equal(child.exitCode ?? child.signalCode, null, 'start 提前退出')
      try { return await records(expected) } catch (error) {
        if (Date.now() >= deadline) throw error
        await delay(100)
      }
    }
  }
  async function boot() {
    child = spawn(process.execPath, ['release.mjs', 'start'], { cwd, env, detached: true, stdio: 'ignore' })
    await once(child, 'spawn')
  }
  async function start(expected) {
    await boot()
    await ready(expected)
  }
  const deploy = commit => promisify(execFile)(process.execPath, ['release.mjs', 'deploy', commit], { ...options, timeout: 15_000 })
  return { cwd, git, write, commit, env, cli, fails, build, start, boot, stop, deploy, records }
}

test('同端口发布、失败保护、回退和重启均保留业务记录', async t => {
  const { build, commit, cli, fails, start, stop, records, env, deploy } = await fixture(t)
  assert.equal(cli('status').current, null)
  const v1 = build('v1')
  assert.equal(cli('build').commit, v1)
  assert.equal(cli('deploy').current, v1)
  fails('rollback')
  await start('v1:')
  const { dataDir, running, address } = cli('status')
  assert.ok(running)
  assert.equal(address, env.STUDIO_ADDR)
  fails('start')

  const v2 = build('v2')
  fails('deploy', v2.slice(0, 8))
  fails('rollback', v2)
  const hold = join(dataDir, 'hold-write')
  writeFileSync(hold, '')
  const pending = records('v1:A', 'A')
  await waitFor(join(dataDir, 'writing'))
  const switching = deploy(v2)
  await waitFor(join(env.STUDIO_RELEASE_DIR, 'operation.lock'))
  fails('deploy', v1)
  rmSync(hold)
  await Promise.all([pending, switching])
  assert.equal(cli('status').dataDir, dataDir)
  await records('v2:A')
  await records('v2:AB', 'B')
  for (const version of ['broken', 'bad-go']) {
    commit(version)
    fails('build')
  }
  for (const version of ['unhealthy', 'late']) fails('deploy', build(version))
  await records('v2:AB')
  const status = cli('status')
  assert.equal(status.current, v2)
  assert.equal(status.previous, v1)

  fails('rollback', 'HEAD')
  cli('rollback')
  await records('v1:AB')
  await stop()
  await start('v1:AB')
  assert.equal(cli('status').current, v1)
  const { releases, history } = cli('list')
  for (const sha of [v1, v2]) assert.ok(releases.some(item => item.commit === sha))
  assert.deepEqual(history.map(item => item.commit), [v1, v2, v1])
  assert.equal(releases.length, 4)
  assert.ok(releases.every(item => /^[a-f0-9]{64}$/.test(item.sha256)))
  const artifact = join(env.STUDIO_RELEASE_DIR, v2 + '.bin')
  rmSync(artifact)
  writeFileSync(artifact, '已被篡改')
  fails('rollback', v2)
  await records('v1:AB')

  const marker = join(dataDir, '.studio-delivery.json')
  const identity = readFileSync(marker)
  writeFileSync(marker, JSON.stringify({ projectId: 'studio-test', schemaVersion: 2 }))
  fails('deploy', v1)
  writeFileSync(marker, identity)
  for (const args of [['other', 'other-project'], ['future', 'studio-test', 2]]) {
    commit(...args)
    fails('build')
    fails('deploy', v1)
    await records('v1:AB')
  }
  await stop()
  commit('restored')
  const db = join(dataDir, 'business.json')
  rmSync(db)
  fails('start')
  assert.ok(!existsSync(db))
})

test('官网无需口令，启动中断释放锁并回收子进程，离线失败不改指针', async t => {
  const { cli, build, env, start, boot, stop, fails } = await fixture(t)
  const version = build('static')
  const password = env.STUDIO_STAFF_PASSWORD
  env.STUDIO_STAFF_PASSWORD = ''
  const { dataDir } = cli('deploy', version)
  const hold = join(dataDir, 'hold-start')
  writeFileSync(hold, '')
  await boot()
  await waitFor(join(dataDir, 'starting'))
  const pid = Number(readFileSync(join(dataDir, 'starting')))
  await stop()
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  assert.ok(!existsSync(join(env.STUDIO_RELEASE_DIR, 'operation.lock')))
  rmSync(hold)
  env.STUDIO_STAFF_PASSWORD = password
  for (const version of ['unhealthy', 'late']) fails('deploy', build(version))
  env.STUDIO_STAFF_PASSWORD = ''
  assert.equal(cli('status').current, version)
  const addr = env.STUDIO_ADDR
  env.STUDIO_ADDR = '0.0.0.0:8080'
  fails('start')
  env.STUDIO_ADDR = addr
  await start('static:')
  assert.ok(!existsSync(join(dataDir, 'business.json')))
})

test('拒绝无提交、脏工作树和非法参数', async t => {
  const { git, write, commit, fails, env } = await fixture(t)
  fails('build')
  commit('v1')
  fails('unknown')
  fails('list', 'extra')
  const dir = env.STUDIO_RELEASE_DIR
  env.STUDIO_RELEASE_DIR = join(git('rev-parse', '--show-toplevel'), '.published')
  fails('build')
  assert.ok(!existsSync(env.STUDIO_RELEASE_DIR))
  env.STUDIO_RELEASE_DIR = dir
  write('extra', '未跟踪')
  fails('build')
  git('add', 'extra')
  fails('build')
  commit('v2')
  write('version', 'v3')
  fails('build')
})

test('运维：域名与反代上游均不可注入，监控不跟随跳转、不把 HTTP 200 当作健康', async t => {
  for (const invalid of [null, 12, '127.0.0.1', '192.168.1.1:80', 'host', '*.example.org',
    'api.localhost', 'https://example.org', 'foo.example.org.', 'a..org', 'a-.com', '-a.com',
    'x.org\n}', 'test.org:8080', 'test.org#foo', 'a'.repeat(64) + '.org', 'test.org/foo']) {
    assert.throws(() => proxyConfig(invalid, '127.0.0.1:8080'), /域名/)
  }
  for (const address of ['0.0.0.0:80', 'localhost:80', '127.0.0.1:0', '127.0.0.1:65536', '127.0.0.1:80\n}']) {
    assert.throws(() => proxyConfig('site.example.org', address), /端口/)
    assert.throws(() => health(address), /端口/)
  }
  let value = 'ok', redirects = 0
  const server = createServer((req, res) => {
    if (req.url !== '/healthz') redirects++
    if (value === 'redirect') return res.writeHead(302, { location: '/other' }).end()
    if (value === 'bad') return res.writeHead(500).end('{"ok":true}')
    if (value === 'long') return res.end('x'.repeat(4097))
    res.end(value === 'ok' ? '{"ok":true}' : '{"ok":"true"}')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const address = '127.0.0.1:' + server.address().port
  assert.equal((await health(address)).ok, true)
  let revision = 0
  const changing = monitor(async () => ({ running: true, address, revision: revision++ }), () => '读取失败')
  const mixed = await changing()
  assert.equal(mixed.last.ok, false)
  assert.match(mixed.last.message, /采样期间/)
  for (value of ['redirect', 'bad', 'long', 'false']) assert.equal((await health(address)).ok, false)
  assert.equal(redirects, 0)
  let failed = false
  const sample = monitor(async () => {
    if (failed) throw Error('私有状态')
    return { running: false, address }
  }, () => '读取失败')
  for (let i = 0; i < 65; i++) await sample()
  failed = true
  const summary = await sample()
  assert.equal(summary.samples.length, 60)
  assert.equal(summary.state, null)
  assert.equal(summary.last.ok, false)
  assert.equal(summary.last.message, '读取失败')
})

test('运维：GitHub 默认关闭；拒绝未授权 origin、重写、多地址与任意参数', async t => {
  const f = await fixture(t)
  f.commit('v1')
  for (const args of [['--allow-push'], ['--github=../repo'], ['--github=https://github.com/org/repo'],
    ['--github=org/repo', '--force'], ['--github=org/repo', '--allow-push', '--all']]) {
    assert.throws(() => permission(args))
  }
  const policy = permission(['--github=org/repo'])
  assert.equal(permission([]), null)
  const deny = async () => assert.fail('未授权时不应启动 Git')
  await assert.rejects(github(f.cwd, null, deny).inspect(), /未授权/)
  await assert.rejects(github(f.cwd, policy, deny).push({}), /未授权/)
  // 独立仓库未设置 origin，真实 CLI 必须在本地阻止。绝不为测试添加远端。
  await assert.rejects(github(f.cwd, policy).inspect(), /origin/)
  const url = 'git@github.com:org/repo.git'
  const invalid = ['file:///tmp', 'https://user:pass@github.com/org/repo', 'git@github.com:org/other',
    'git@github.com.example.org:org/repo.git', url + '\n' + url, 'ext::arbitrary', url + '?x=1']
  for (const bad of invalid) {
    for (const field of ['raw', 'fetch', 'push']) {
      const commands = []
      const stub = async (cwd, args) => {
        commands.push(args[0])
        if (args[0] === 'rev-parse') return f.git(...args)
        const mode = args[0] === 'config' ? 'raw' : args.includes('--push') ? 'push' : 'fetch'
        return mode === field ? bad : url
      }
      await assert.rejects(github(f.cwd, policy, stub).inspect(), /地址|origin/)
      assert.ok(commands.every(name => ['config', 'remote', 'rev-parse'].includes(name)))
    }
  }
})

test('运维：模拟 GitHub 同名分支，快进二次核对、单一固定 refspec、推后复核', async t => {
  const f = await fixture(t)
  const first = f.commit('v1')
  const second = f.commit('v2')
  const policy = permission(['--github=org/repo', '--allow-push'])
  let url = 'git@github.com:org/repo.git'
  let remote = first, branch = 'main', head = second, update = true
  const pushes = []
  // 网络调用只在内存中模拟，真实 Git 仅用于读取夹具和离线祖先关系校验。
  const stub = async (cwd, args, transfer) => {
    const [command] = args
    if (command === 'config' || command === 'remote') return url
    if (command === 'symbolic-ref') return 'refs/heads/' + branch
    if (command === 'rev-parse') return args.includes('--verify') ? head : f.git(...args)
    if (command === 'check-ref-format') return f.git(...args)
    assert.notEqual(cwd, f.cwd)
    if (command === 'merge-base') {
      return execFileSync('git', args, {
        cwd, env: { ...f.env, GIT_ALLOW_PROTOCOL: '', GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(transfer.objects) },
        stdio: 'ignore',
      })
    }
    if (command === 'ls-remote') {
      assert.deepEqual(args, ['ls-remote', '--refs', '--heads', url, 'refs/heads/' + branch])
      return remote ? remote + '\trefs/heads/' + branch : ''
    }
    assert.equal(command, 'push')
    pushes.push(args)
    if (update) remote = head
    return ''
  }
  const client = github(f.cwd, policy, stub)
  const checked = await client.inspect()
  assert.ok(checked.canPush)
  assert.equal(pushes.length, 0)
  branch = 'other'
  await assert.rejects(client.push(checked), /变化/)
  branch = 'main'
  head = first
  await assert.rejects(client.push(checked), /变化/)
  head = second
  remote = null
  assert.equal((await client.inspect()).canPush, false)
  await assert.rejects(client.push(checked), /变化/)
  remote = 'f'.repeat(40)
  assert.equal((await client.inspect()).canPush, false)
  remote = first
  url = 'https://github.com/org/repo'
  assert.equal((await client.inspect()).canPush, false)
  url = 'git@github.com:org/repo.git'
  assert.equal(pushes.length, 0)
  update = false
  await assert.rejects(client.push(checked), /无法确认/)
  update = true
  assert.equal((await client.push(checked)).remote, second)
  assert.ok(pushes.length === 2)
  for (const args of pushes) {
    assert.deepEqual(args, ['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', url, second + ':refs/heads/main'])
  }
  assert.equal((await client.inspect()).canPush, false)
})

async function consoleClient(t, { cwd, env }) {
  cpSync(new URL('./ops', import.meta.url), join(cwd, 'ops'), { recursive: true })
  mkdirSync(join(cwd, 'node_modules'))
  for (const name of ['vue', 'naive-ui']) {
    const directory = dirname(fileURLToPath(import.meta.resolve(name + '/package.json')))
    symlinkSync(directory, join(cwd, 'node_modules', name))
  }
  const child = spawn(process.execPath, ['release.mjs', 'ops'], { cwd, env })
  const lines = createInterface({ input: child.stdout })
  const abort = AbortSignal.timeout(8000)
  const started = Promise.race([
    once(lines, 'line', { signal: abort }),
    once(child, 'exit').then(() => { throw new Error('控制台未启动：' + child.stderr.read()) }),
  ])
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit')
      child.kill('SIGTERM')
      await done
    }
    lines.close()
  })
  const { url } = JSON.parse((await started)[0])
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  const origin = new URL(url).origin
  // 夹具的同步 Go 构建会暂停测试进程的事件循环，不能复用可能已经超时的连接。
  let headers = { origin, 'content-type': 'application/json', connection: 'close' }
  async function post(path, body = {}, status = 200, override = {}) {
    const res = await fetch(url + 'api/' + path, {
      signal: AbortSignal.timeout(15_000), headers: { ...headers, ...override }, method: 'POST', body: JSON.stringify(body),
    }).catch(cause => { throw new Error(path + ' 请求失败，控制台退出码：' + child.exitCode, { cause }) })
    const text = await res.text()
    assert.ok(!text.includes(env.STUDIO_STAFF_PASSWORD) && !text.includes(env.STUDIO_RELEASE_DIR))
    assert.equal(res.status, status, path + ': ' + (JSON.parse(text).error ?? '非预期响应'))
    return JSON.parse(text)
  }
  async function pair() {
    const { id: ticket, code } = await post('pair')
    assert.deepEqual(await post('session', { ticket }), { waiting: true })
    const approved = once(lines, 'line', { signal: AbortSignal.timeout(3000) })
    child.stdin.write(code + '\n')
    await approved
    const session = await post('session', { ticket })
    headers = { ...headers, 'x-studio-session': session.id, 'x-studio-csrf': session.csrf }
    await post('session', { ticket }, 401)
    return headers
  }
  return { url, post, pair }
}

test('运维：仅回环同源、终端配对、单会话和 CSRF，拒绝任意命令与路径', async t => {
  const f = await fixture(t)
  f.commit('v1')
  const { post, url, pair } = await consoleClient(t, f)
  const index = await fetch(url)
  assert.match(index.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.match(await index.text(), /本机运维/)
  for (const path of ['ops/server.mjs', 'release.mjs', 'delivery.json', '.git/config', 'api/status']) {
    assert.equal((await fetch(url + path)).status, 404)
  }
  await new Promise((resolve, reject) => {
    request(url, { headers: { host: 'attacker.invalid' } }, res => {
      res.resume()
      if (res.statusCode !== 403) reject(new Error('应拒绝其他 Host'))
      resolve()
    }).on('error', reject).end()
  })
  await post('status', {}, 401)
  await post('pair', {}, 403, { origin: 'null' })
  await post('pair', {}, 403, { 'sec-fetch-site': 'cross-site' })
  await post('pair', {}, 400, { 'content-type': 'text/plain' })
  await post('pair', { large: 'x'.repeat(2048) }, 400)
  const previous = await pair()
  await post('status', {}, 403, { 'x-studio-csrf': '' })
  await post('status', {}, 403, { origin: 'http://localhost:5182' })
  await post('status', {}, 403, { 'x-forwarded-host': 'attacker.invalid' })
  await pair()
  await post('status', {}, 401, previous)
  await post('github', {}, 403)
  await post('github', { path: '/tmp' }, 400)
  await post('prepare', { action: 'build', commit: 'HEAD', revision: '' }, 400)
  await post('confirm', { ticket: '伪造' }, 409)
  await post('exec', { command: 'pwd' }, 404)
  const { state, policy, last } = await post('refresh')
  assert.equal(policy, null)
  assert.equal(state.current, null)
  assert.equal(last.ok, null)
  assert.ok(!existsSync(f.env.STUDIO_RELEASE_DIR))
  assert.ok(!('dataDir' in state))
  const config = await post('domain', { domain: 'Site.Example.org' })
  assert.equal(config.name, 'site.example.org')
  assert.ok(config.text.includes('reverse_proxy ' + f.env.STUDIO_ADDR))
  await post('domain', { domain: 'localhost' }, 400)
  await post('domain', { domain: 'site.example.org', address: '127.0.0.1:22' }, 400)
})

test('运维：实际发布、监控、在线切换与回退，拒绝失效确认和不健康版本', async t => {
  const f = await fixture(t)
  f.commit('initial')
  const { post, pair } = await consoleClient(t, f)
  await pair()
  const first = f.build('v1')
  const second = f.build('v2')
  async function prepare(action, commit, status = 200) {
    const { state } = await post('refresh')
    assert.deepEqual(state.history, f.cli('list').history)
    assert.equal(state.current, f.cli('status').current)
    return post('prepare', { action, commit, revision: state.revision }, status)
  }
  const confirm = ({ ticket }, status = 200) => post('confirm', { ticket }, status)
  await prepare('rollback', first, 409)
  const initial = await prepare('deploy', first)
  assert.equal(f.cli('status').current, null)
  const stopped = await confirm(initial)
  assert.equal(stopped.state.current, first)
  assert.equal(stopped.last.ok, null)
  await confirm(initial, 409)
  const beforeStart = await prepare('deploy', second)
  await f.start('v1:')
  await confirm(beforeStart, 409)
  await f.records('v1:订单', '订单')
  const online = await post('refresh')
  assert.equal(online.last.ok, true)
  assert.equal(online.last.status, 200)
  assert.equal(online.state.address, f.env.STUDIO_ADDR)
  assert.ok(online.last.ms >= 0)
  assert.ok(online.samples.length > 1)
  const stale = await prepare('deploy', second)
  f.cli('deploy', second)
  f.cli('rollback', first)
  await confirm(stale, 409)
  await f.records('v1:订单')
  const next = await confirm(await prepare('deploy', second))
  assert.equal(next.state.current, second)
  assert.equal(next.last.ok, true)
  await f.records('v2:订单')
  const broken = f.build('unhealthy')
  await confirm(await prepare('deploy', broken), 409)
  assert.equal(f.cli('status').current, second)
  await prepare('rollback', broken, 409)
  await f.records('v2:订单')
  const result = await confirm(await prepare('rollback', first))
  assert.equal(result.state.current, first)
  assert.equal(result.state.history.at(-1).action, 'rollback')
  assert.equal(result.last.ok, true)
  await f.records('v1:订单')
  await f.stop()
  assert.equal((await post('refresh')).last.ok, null)
})
