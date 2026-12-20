import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

const fields = ['YK_STUDIO_AI_ENABLED', 'YK_STUDIO_AI_MODEL', 'YK_STUDIO_DEEPSEEK_API_KEY']

// 只给本机沙箱的 Go 子进程传递允许的配置，不修改 Vite 使用的 process.env。
export async function sandboxAIEnv(env = process.env, home = homedir()) {
  if (env.YK_DEV_ENV_FILE !== '.run/studio-sandbox.env') return {}
  let config
  try {
    config = parseEnv(await readFile(join(home, '.config', 'yk-studio', 'deepseek.env'), 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw new Error('无法读取本机 DeepSeek 配置，请检查文件权限和格式')
  }
  const result = {}
  for (const field of fields) {
    if (env[field] === undefined && config[field] !== undefined) result[field] = config[field]
  }
  return result
}
