import { authSession } from '../../src/features/auth/session'
import { accountMode } from '../repository'
import { writeLocally } from './localWriting'
import { inspectContext, requestBody } from './generationPreflight'
import type { CreationTask } from './creationPlan'

export type Usage = { input: number; output: number }
type Request = { prompt: string; signal: AbortSignal; constraint?: object; progress: (length: number) => void }
export type Provider = (request: Request) => Promise<{ json: string; usage?: Usage }>

const endpoint = '/api/studio/ai'
export class ProposalError extends Error {}
const incomplete = () => new ProposalError('未收到完整提案，请重新生成')

export const localProvider: Provider = async ({ prompt, signal, constraint }) => ({
  json: await writeLocally(prompt, signal, constraint),
})

function requireAccount(owner: string) {
  if (!accountMode || !owner || authSession.state.value.session?.user.id !== owner)
    throw new ProposalError('登录状态已变更，请重新打开创作面板')
}

// 创作任务都只需要结构化文本。仅展示服务端实际开放的现行型号，过滤历史别名。
const jsonModels = ['deepseek-flash', 'deepseek-v4-pro'] as const
export type StudioModel = (typeof jsonModels)[number]
export function modelChoices(data: { enabled?: unknown; model?: unknown; models?: unknown } | null) {
  if (data?.enabled !== true) return
  // 旧服务只返回 model，不识别 POST 的 model 字段。
  const available = data.models === undefined ? [data.model] : data.models
  if (!Array.isArray(available)) return
  const models = jsonModels.filter((id) => available.includes(id))
  const preferred = models.find((id) => id === data.model)
  if (!preferred) return
  return { preferred, models, selectable: data.models !== undefined }
}

// 仅记住当前页面、当前账号各任务的选择，不保存请求、授权或提案。
let activeOwner = ''
export type ProposalTask = CreationTask | 'blueprint' | 'blueprintPages' | 'theme' | 'audit'
let choices: Partial<Record<ProposalTask, StudioModel>> = {}
export function taskModels(owner: string) {
  if (owner !== activeOwner) {
    activeOwner = owner
    choices = {}
  }
  return choices
}

export async function remoteModels(owner: string, signal: AbortSignal) {
  requireAccount(owner)
  const res = await authSession.request(endpoint, {
    headers: { 'X-Studio-Account': owner },
    signal,
    cache: 'no-store',
    redirect: 'error',
  })
  if (!res.ok) throw new ProposalError('暂时无法获取模型状态')
  const data = await res.json()
  requireAccount(owner)
  return modelChoices(data)
}

export function remoteProvider(owner: string, model?: StudioModel): Provider {
  return async ({ prompt, signal, progress }) => {
    requireAccount(owner)
    const { issue } = inspectContext(prompt, model)
    if (issue) throw new ProposalError(issue)
    const res = await authSession.request(endpoint, {
      method: 'POST',
      signal,
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Account': owner },
      body: requestBody(prompt, model),
    })
    if (!res.ok) {
      const errors: Record<number, string> = {
        400: '模型或请求无效，请重新选择模型并检查请求',
        401: '请重新登录',
        403: '会话或编辑权限已变更，请刷新工作台',
        408: '上传超时，请检查网络后重试',
        413: '请求过长，请缩小参考范围',
        429: '请求过于频繁，请稍后重试',
        503: '远端模型暂不可用',
        504: '生成超时，请稍后重试或手动导入提案',
      }
      throw new ProposalError(errors[res.status] || '生成失败，可重试或切换到本机')
    }
    if (!res.body || !res.headers.get('Content-Type')?.startsWith('application/x-ndjson')) throw incomplete()
    const result = await readStream(res.body, signal, progress)
    requireAccount(owner)
    return result
  }
}

// 只在收到明确的结束帧后才交付提案，断流时不使用已收到的部分 JSON。
export async function readStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  progress: Request['progress'],
) {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let json = '',
    buffer = '',
    bytes = 0
  const stop = () => {
    void reader.cancel().catch(() => undefined)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      bytes += value?.length ?? 0
      if (bytes > 1024 * 1024) throw incomplete()
      const lines = (buffer + decoder.decode(value, { stream: !done })).split('\n')
      buffer = done ? '' : lines.pop()!
      if (buffer.length > 192000) throw incomplete()
      for (const line of lines) {
        if (!line.trim()) continue
        let frame
        try {
          frame = JSON.parse(line)
        } catch {
          throw incomplete()
        }
        if (!frame || frame.error || typeof frame !== 'object') throw incomplete()
        if (frame.done === true) {
          if (!json.trim() || 'delta' in frame) throw incomplete()
          const { input, output } = frame.usage ?? {}
          const usage =
            Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0
              ? { input, output }
              : undefined
          return { json, usage }
        }
        if (typeof frame.delta !== 'string') throw incomplete()
        json += frame.delta
        if (json.length > 48000) throw incomplete()
      }
      if (done) throw incomplete()
      progress(json.length)
    }
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
    reader.releaseLock()
  }
}
