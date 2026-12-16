import { AuthApiError } from './api'
import { builtInLoginVisuals, defaultLoginVisual, type LoginVisualID } from './brandAssets'
import { authSession } from './session'

export interface LoginAppearance {
  enabledIds: LoginVisualID[]
  defaultId: LoginVisualID
  revision: number
}

export function defaultLoginAppearance(): LoginAppearance {
  return { enabledIds: builtInLoginVisuals.map(theme => theme.id), defaultId: defaultLoginVisual, revision: 0 }
}

const knownIds = new Set<string>(builtInLoginVisuals.map(theme => theme.id))

async function decode(response: Response): Promise<LoginAppearance> {
  if (!response.ok) throw new AuthApiError(response.status, 'appearance_request_failed', '登录外观请求失败')
  const data = await response.json()
  if (!data || !Array.isArray(data.enabledIds) || !data.enabledIds.length ||
    !data.enabledIds.every((id: unknown) => typeof id === 'string' && knownIds.has(id)) ||
    new Set(data.enabledIds).size !== data.enabledIds.length || !data.enabledIds.includes(data.defaultId) ||
    !Number.isSafeInteger(data.revision) || data.revision < 0) {
    throw new AuthApiError(response.status, 'invalid_login_appearance', '登录外观配置无效')
  }
  return { enabledIds: data.enabledIds, defaultId: data.defaultId, revision: data.revision }
}

async function appearanceRequest(operation: (signal: AbortSignal) => Promise<Response>, timeoutMs: number, signal?: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, timeoutMs)
  try {
    return await decode(await operation(controller.signal))
  } catch (error) {
    if (error instanceof AuthApiError) throw error
    throw new AuthApiError(0, 'appearance_unavailable', '暂时无法读取登录外观响应')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function readLoginAppearance(signal?: AbortSignal): Promise<LoginAppearance> {
  return appearanceRequest(requestSignal => fetch('/api/auth/login-appearance', {
    credentials: 'omit', cache: 'no-store', signal: requestSignal,
  }), 3000, signal)
}

export function publishLoginAppearance(value: LoginAppearance): Promise<LoginAppearance> {
  return appearanceRequest(signal => authSession.request('/api/settings/login-appearance', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), signal,
  }), 8000)
}
