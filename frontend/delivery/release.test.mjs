import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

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
  const root = mkdtempSync(join(tmpdir(), 'studio-release-'))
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
    STUDIO_RELEASE_DIR: join(root, 'releases'), STUDIO_ADDR: addr,
    STUDIO_STAFF_PASSWORD: randomBytes(24).toString('base64url') + 'Aa1!',
  }
  const options = /** @type {const} */ ({ cwd, env, encoding: 'utf8' })
  const git = (...args) => execFileSync('git', args, options).trim()
  const write = (name, value) => writeFileSync(join(cwd, name), value)
  mkdirSync(join(cwd, 'server'), { recursive: true })
  git('init', '-q', '--template=')
  git('config', '--local', 'user.name', '发布测试')
  git('config', '--local', 'user.email', 'release@example.invalid')
  copyFileSync(new URL('./release.mjs', import.meta.url), join(cwd, 'release.mjs'))
  write('.gitignore', '/server/dist/\n/.env\n')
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
  return { git, write, commit, env, cli, fails, build, start, boot, stop, deploy, records }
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
