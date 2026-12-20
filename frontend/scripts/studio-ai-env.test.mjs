// @vitest-environment node
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'
import { sandboxAIEnv } from './studio-ai-env.mjs'

test('仅登录沙箱读取本机配置，尊重外部开关且不透传额外字段', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'studio-env-'))
  t.onTestFinished(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, '.config', 'yk-studio')
  const env = { YK_DEV_ENV_FILE: '.run/studio-sandbox.env' }
  assert.deepEqual(await sandboxAIEnv(env, home), {})
  await mkdir(dir, { recursive: true })
  const sample = [
    'PORT=80',
    'VITE_SECRET=ignored',
    'YK_STUDIO_AI_ENABLED=1',
    'YK_STUDIO_AI_MODEL=deepseek-flash',
    'YK_STUDIO_DEEPSEEK_API_KEY=',
  ]
  await writeFile(join(dir, 'deepseek.env'), sample.join('\n'), { mode: 0o600 })
  assert.deepEqual(await sandboxAIEnv({}, home), {})
  assert.deepEqual(await sandboxAIEnv({ ...env, YK_STUDIO_AI_ENABLED: '0' }, home), {
    YK_STUDIO_AI_MODEL: 'deepseek-flash',
    YK_STUDIO_DEEPSEEK_API_KEY: '',
  })
  assert.equal((await sandboxAIEnv(env, home)).YK_STUDIO_AI_ENABLED, '1')
  assert.equal(env.YK_STUDIO_AI_ENABLED, undefined)
})
