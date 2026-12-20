import { execFile } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { OpsError } from './monitor.mjs'

const execute = promisify(execFile)
const sha = /^[0-9a-f]{40}$/

export function permission(args) {
  if (!args.length) return null
  const repo = args[0].match(/^--github=([a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99})$/)?.[1]
  if (!repo || repo.endsWith('.git') || repo.includes('..') || repo.endsWith('.') ||
    args.length > 2 || (args.length === 2 && args[1] !== '--allow-push')) {
    throw new OpsError('用法：node release.mjs ops [--github=OWNER/REPO [--allow-push]]')
  }
  return { repo, allowPush: args.length === 2 }
}

// Git 只接收固定 argv；不继承凭据、代理、用户命令、仓库覆盖变量或发布环境。
async function git(cwd, args, remote) {
  const env = {
    PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1', GIT_ALLOW_PROTOCOL: remote?.protocol ?? '',
    GIT_CEILING_DIRECTORIES: join(cwd, '..'),
  }
  if (remote) {
    env.GIT_ALTERNATE_OBJECT_DIRECTORIES = JSON.stringify(remote.objects)
    if (remote.protocol === 'ssh') {
      env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK
      env.GIT_SSH_COMMAND = 'ssh -F /dev/null -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=8'
    }
  }
  try {
    const { stdout } = await execute('git', [
      '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'http.followRedirects=false',
      ...args,
    ], { cwd, env, timeout: 20_000, maxBuffer: 8192 })
    return stdout.replace(/\n$/, '')
  } catch {
    throw new OpsError(remote ? 'GitHub 核对失败，请检查访问权限、网络及 SSH 主机密钥' : '无法核对本地分支与 origin，请检查独立仓库、提交和远端配置')
  }
}

function validateUrl(url, repo) {
  for (const prefix of ['git@github.com:', 'ssh://git@github.com/', 'https://github.com/']) {
    if (url === prefix + repo || url === prefix + repo + '.git') return prefix.startsWith('https') ? 'https' : 'ssh'
  }
  throw new OpsError('origin 必须唯一且与明确授权的 GitHub 仓库完全一致')
}

async function local(root, policy, run) {
  const dir = join(root, '.git')
  const objects = join(dir, 'objects')
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ||
      !lstatSync(objects, { throwIfNoEntry: false })?.isDirectory() ||
      realpathSync(await run(root, ['rev-parse', '--show-toplevel'])) !== root ||
      await run(root, ['rev-parse', '--absolute-git-dir']) !== dir) {
    throw new OpsError('仅支持当前独立工程根目录的普通 Git 仓库')
  }
  const url = await run(root, ['config', '--local', '--no-includes', '--get-all', 'remote.origin.url'])
  const protocol = validateUrl(url, policy.repo)
  const fetch = await run(root, ['remote', 'get-url', '--all', 'origin'])
  const push = await run(root, ['remote', 'get-url', '--push', '--all', 'origin'])
  if (fetch !== url || push !== url) throw new OpsError('拒绝多个地址、重写地址或不同的推送地址')
  const ref = await run(root, ['symbolic-ref', '--quiet', 'HEAD'])
  if (!/^refs\/heads\/[a-zA-Z0-9_][a-zA-Z0-9_./-]{0,199}$/.test(ref) || ref.includes('..')) {
    throw new OpsError('仅支持普通 ASCII 本地分支')
  }
  await run(root, ['check-ref-format', ref])
  const head = await run(root, ['rev-parse', '--verify', ref + '^{commit}'])
  if (!sha.test(head)) throw new OpsError('GitHub 分支提交无效')
  return { ref, head, url, protocol, objects }
}

// 传输在一次性裸目录中完成，仅借用已审阅的本地对象。隔离仓库级别的
// credential.helper、insteadOf、hooks、pushOptions 等，不改 origin、索引或跟踪分支。
export function github(root, policy, run = git) {
  async function inspect(expected) {
    if (!policy || (expected && !policy.allowPush)) throw new OpsError('启动时未授权此 GitHub 操作', 403)
    const { ref, head, url, protocol, objects } = await local(root, policy, run)
    const branch = ref.slice('refs/heads/'.length)
    const temp = mkdtempSync(join(tmpdir(), 'studio-refs-'))
    try {
      mkdirSync(join(temp, 'refs'))
      mkdirSync(join(temp, 'objects'))
      writeFileSync(join(temp, 'HEAD'), 'ref: refs/heads/unused\n')
      const transfer = args => run(temp, args, { protocol, objects })
      async function remoteHead() {
        const line = await transfer(['ls-remote', '--refs', '--heads', url, ref])
        if (!line) return null
        const [hash, name, ...extra] = line.split('\t')
        if (name !== ref || extra.length || !sha.test(hash)) throw new OpsError('远端分支响应无效')
        return hash
      }
      const remote = await remoteHead()
      const result = { branch, head, remote, protocol, canPush: false }
      if (expected && (branch !== expected.branch || head !== expected.head || remote !== expected.remote ||
        protocol !== expected.protocol)) throw new OpsError('本地或远端分支已变化，请重新核对')
      if (remote && remote !== head) {
        try {
          await transfer(['merge-base', '--is-ancestor', remote, head])
          result.canPush = policy.allowPush && protocol === 'ssh'
        } catch {
          result.diverged = true
        }
      }
      if (!expected) return result
      if (!result.canPush) throw new OpsError('仅允许快进更新已存在的同名 SSH 分支')
      try {
        await transfer(['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', url, head + ':' + ref])
        if (await remoteHead() !== head) throw new OpsError('远端提交不一致')
      } catch {
        throw new OpsError('无法确认推送结果，请重新核对 GitHub 分支，不会自动重试')
      }
      return { ...result, remote: head, canPush: false }
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }
  return { inspect: () => inspect(), push: expected => inspect(expected) }
}
