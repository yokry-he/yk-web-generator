// 只引导本机专用沙箱。启动后保留 MySQL，不启动工作台，也不接管其他实例。
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, lstatSync, mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseEnv } from 'node:util'

const root = resolve(import.meta.dirname, '../..')
const dir = resolve(root, '.run')
const file = resolve(dir, 'studio-sandbox.env')
const lock = resolve(dir, 'studio-sandbox.lock')
const name = 'yk-studio-r1'
const image = 'mysql:8.4'
const label = 'dev.yk.studio.sandbox.r1'
const host = '127.0.0.1'
const port = '13318'
const hex = (size) => randomBytes(size).toString('hex')
const encode = (env) =>
  Object.entries(env)
    .map(([key, value]) => key + '=' + value + '\n')
    .join('')
let stage = '检查本地运行目录'

function requireSafe(ok) {
  if (!ok) throw new Error('拒绝继续')
}

// 不继承外部 Docker context、数据库配置或 Go 执行参数，不把命令行、子进程输出或异常转发到终端。
function run(command, args, env = {}, input, timeout = 120000) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: homedir(), TMPDIR: process.env.TMPDIR, ...env },
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    input,
    timeout,
  })
  requireSafe(!result.error && result.status === 0)
  return result.stdout.trim()
}

function localDocker() {
  const socket = ['/var/run/docker.sock', resolve(homedir(), '.docker/run/docker.sock')].find((path) =>
    statSync(path, { throwIfNoEntry: false })?.isSocket(),
  )
  requireSafe(socket)
  return (args, env, input, timeout) =>
    run('docker', ['--host', 'unix://' + socket, 'container', ...args], env, input, timeout)
}

function checkPort(ports) {
  const published = Object.entries(ports).filter(([, bindings]) => bindings?.length)
  const bindings = ports['3306/tcp']
  requireSafe(
    published.length === 1 &&
      bindings?.length === 1 &&
      bindings[0].HostIp === host &&
      bindings[0].HostPort === port,
  )
}

async function bootstrap() {
  stage = '检查本机 Docker 和沙箱归属'
  const docker = localDocker()
  const existing = docker(['ls', '-a', '--no-trunc', '--filter', 'name=^/' + name + '$', '--format', '{{.ID}}'])
  const info = lstatSync(file, { throwIfNoEntry: false })
  requireSafe(Boolean(info) === Boolean(existing))
  if (info) {
    requireSafe(
      info.isFile() && info.uid === process.getuid() && info.nlink === 1 && (info.mode & 0o777) === 0o600,
    )
  }

  const raw = info ? readFileSync(file, 'utf8') : ''
  const saved = parseEnv(raw)
  const token = info ? saved.MYSQL_DATABASE?.match(/^yk_studio_r1_([a-f0-9]{16})$/)?.[1] : hex(8)
  requireSafe(token)
  const mysql = {
    MYSQL_DATABASE: 'yk_studio_r1_' + token,
    MYSQL_USER: 'studio_' + token,
    MYSQL_PASSWORD: info ? saved.MYSQL_PASSWORD : hex(32),
  }
  const db = { MYSQL_HOST: host, MYSQL_PORT: port, ...mysql }
  const admin = {
    PLATFORM_ADMIN_EMAIL: 'studio-' + token + '@example.test',
    PLATFORM_ADMIN_PASSWORD: info ? saved.PLATFORM_ADMIN_PASSWORD : hex(32),
  }
  requireSafe([db.MYSQL_PASSWORD, admin.PLATFORM_ADMIN_PASSWORD].every((v) => /^[a-f0-9]{64}$/.test(v)))
  const config = encode({ ...db, ...admin })
  // 标签只含随机配置的摘要。复用时还要核对完整容器 ID，不能仅凭名字或通用标签认领。
  const marker = createHash('sha256').update(config).digest('hex')
  let id = existing
  if (!info) {
    stage = '创建独立 MySQL 容器'
    const env = { ...mysql, MYSQL_ROOT_PASSWORD: hex(32), MYSQL_ROOT_HOST: 'localhost' }
    id = docker(
      [
        'create',
        '--pull=never',
        '--name',
        name,
        '--network',
        'bridge',
        '--label',
        label + '=' + marker,
        '--publish',
        host + ':' + port + ':3306',
        ...Object.keys(env).flatMap((key) => ['--env', key]),
        image,
      ],
      env,
    )
  }
  requireSafe(/^[a-f0-9]{64}$/.test(id))
  const initial = config + encode({ STUDIO_SANDBOX_ID: id })
  const done = 'STUDIO_SANDBOX_READY=1\n'
  const ready = raw === initial + done
  stage = '校验沙箱凭证文件'
  if (!info) writeFileSync(file, initial, { flag: 'wx', mode: 0o600, flush: true })
  else requireSafe(raw === initial || ready)

  function inspect() {
    const [c] = JSON.parse(docker(['inspect', id]))
    requireSafe(
      c.Id === id &&
        c.Name === '/' + name &&
        c.Config.Image === image &&
        c.Config.Labels[label] === marker &&
        c.HostConfig.NetworkMode === 'bridge' &&
        !c.HostConfig.PublishAllPorts &&
        !c.HostConfig.AutoRemove,
    )
    // 仅允许镜像自己的匿名数据卷，不接受指定的旧数据卷或主机目录。
    requireSafe(
      !c.HostConfig.Binds?.length &&
        !c.HostConfig.Mounts?.length &&
        !c.HostConfig.VolumesFrom?.length &&
        c.Mounts.every((m) => m.Type === 'volume' && m.Destination === '/var/lib/mysql'),
    )
    for (const [key, value] of Object.entries(mysql)) {
      const entries = c.Config.Env.filter((entry) => entry.startsWith(key + '='))
      requireSafe(entries.length === 1 && entries[0] === key + '=' + value)
    }
    checkPort(c.HostConfig.PortBindings)
    if (c.State.Status === 'running') checkPort(c.NetworkSettings.Ports)
    return c.State.Status
  }

  stage = '检查容器身份及本机端口绑定'
  const state = inspect()
  if (state === 'created' || state === 'exited') docker(['start', id])
  requireSafe(inspect() === 'running')

  // 通过容器内 TCP 连接等待正式实例，避免把初始化阶段的临时 socket 当作就绪信号。
  const query = (sql) =>
    docker(
      [
        'exec',
        '-i',
        id,
        'sh',
        '-c',
        'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --no-defaults --protocol=TCP -h127.0.0.1 ' +
          '--connect-timeout=3 -u"$MYSQL_USER" -BN "$MYSQL_DATABASE"',
      ],
      undefined,
      sql + ';\n',
      6000,
    )
  stage = '等待沙箱 MySQL 就绪'
  const deadline = Date.now() + 120000
  for (;;) {
    let database
    try {
      database = query('SELECT DATABASE()')
    } catch {
      requireSafe(Date.now() < deadline && inspect() === 'running')
      await wait(1000)
      continue
    }
    requireSafe(database === db.MYSQL_DATABASE)
    break
  }

  function go(command, args, extra = {}) {
    requireSafe(inspect() === 'running')
    run('go', ['run', './backend/cmd/' + command, ...args], { ...db, ...extra, GOFLAGS: '-mod=readonly' })
  }
  // 就绪标记仅表示已引导管理员。旧沙箱通过身份校验后也需要补上新增的版本表。
  stage = '执行沙箱迁移 up --to 012'
  go('migrate', ['up', '--to', '012'])
  stage = '验证沙箱迁移 verify --to 012'
  go('migrate', ['verify', '--to', '012'])
  if (!ready) {
    // seed-admin 会重置已有账号。若首次执行中断在写入账号之后，只补就绪标记。
    stage = '首次引导沙箱管理员'
    const users = query(
      "SELECT COUNT(*), COUNT(IF(normalized_email = '" + admin.PLATFORM_ADMIN_EMAIL + "', 1, NULL)) FROM yk_users",
    )
    if (users === '0\t0') go('seed-admin', [], admin)
    else requireSafe(users === '1\t1')
    appendFileSync(file, done, { flush: true })
  }
}

try {
  requireSafe(!process.env.NODE_DEBUG)
  process.umask(0o077)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir)
  requireSafe(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o022))
  stage = '获取沙箱初始化锁'
  mkdirSync(lock)
  try {
    await bootstrap()
  } finally {
    rmdirSync(lock)
  }
  console.log('Studio 沙箱已就绪。登录配置保存在 .run/studio-sandbox.env。')
} catch {
  console.error('Studio 沙箱初始化停止：' + stage + '失败。未执行清理或重置。')
  process.exitCode = 1
}
