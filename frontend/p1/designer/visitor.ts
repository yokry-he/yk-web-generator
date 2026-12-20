import type { Component, InjectionKey } from 'vue'

// 仅由独立工程入口注入，不能由项目 JSON、预览地址或用户输入切换。
export const liveSite: InjectionKey<Component> = Symbol('liveSite')

export class VisitorError extends Error {
  constructor(
    message: string,
    readonly fieldId?: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

export async function request<T>(path: string, signal: AbortSignal, body?: object, key?: string): Promise<T> {
  const headers = new Headers()
  if (body) headers.set('Content-Type', 'application/json')
  if ((path === 'forms' || path === 'forms/session') && import.meta.env.STUDIO_FORM_SCHEMA)
    headers.set('X-Studio-Form-Schema', import.meta.env.STUDIO_FORM_SCHEMA)
  if (key) headers.set('Idempotency-Key', key)
  const response = await fetch('/api/' + path, {
    credentials: 'same-origin',
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  })
  const result = await response.json()
  if (!response.ok) {
    if (response.status < 500 && typeof result?.message === 'string') {
      throw new VisitorError(result.message, result.fieldId, result.code)
    }
    throw new Error('服务不可用')
  }
  return result
}

// 成功后清除；响应丢失时，同一份请求体重试沿用原键。
export function retryKey() {
  let previous: string | undefined
  let key = ''
  return (value?: object) => {
    const next = JSON.stringify(value)
    if (next !== previous) key = next ? crypto.randomUUID() : ''
    previous = next
    return key
  }
}

// 仅在启用本人查询的表单提交时建立会话，多个表单共用一次进行中的初始化。
let session: Promise<void> | undefined
export function prepareFormSession() {
  if (!session) {
    const start = () => request<void>('forms/session', new AbortController().signal, {})
    const prepare = async () => {
      if (navigator.locks) await navigator.locks.request('studio-form-session', start)
      else await start()
    }
    session = prepare().finally(() => {
      session = undefined
    })
  }
  return session
}
