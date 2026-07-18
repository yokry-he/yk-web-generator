import { readonly, shallowRef } from 'vue'

import {
  AuthApiError,
  LEGACY_AUTH_STORAGE_KEY,
  exchangeLegacySession,
  fetchPublicSession,
  logoutSession,
} from './api'
import type {
  AuthSessionResponse,
  AuthSessionState,
  LegacyAuthStorage,
  PublicSession,
} from './types'

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function publicSession(response: AuthSessionResponse): PublicSession {
  return {
    user: { ...response.user },
    role: { ...response.role },
    permissions: response.permissions.map((permission) => ({ ...permission })),
    expiresAt: response.expiresAt,
  }
}

export function createAuthSessionSource(options: { fetcher?: Fetcher } = {}) {
  const fetcher: Fetcher = options.fetcher ?? ((input, init) => fetch(input, init))
  const mutableState = shallowRef<AuthSessionState>({ status: 'unknown', session: null, csrfToken: '' })
  let restoreInFlight: Promise<PublicSession | null> | null = null

  function accept(response: AuthSessionResponse): PublicSession {
    const session = publicSession(response)
    mutableState.value = { status: 'authenticated', session, csrfToken: response.csrfToken }
    return session
  }

  function clear(): void {
    mutableState.value = { status: 'anonymous', session: null, csrfToken: '' }
  }

  function restore(): Promise<PublicSession | null> {
    if (mutableState.value.status === 'authenticated') return Promise.resolve(mutableState.value.session)
    if (mutableState.value.status === 'anonymous') return Promise.resolve(null)
    if (restoreInFlight !== null) return restoreInFlight
    mutableState.value = { status: 'restoring', session: null, csrfToken: '' }
    restoreInFlight = fetchPublicSession(fetcher)
      .then(accept)
      .catch((error: unknown) => {
        if (error instanceof AuthApiError && error.status === 401) {
          clear()
          return null
        }
        mutableState.value = { status: 'unknown', session: null, csrfToken: '' }
        throw error
      })
      .finally(() => { restoreInFlight = null })
    return restoreInFlight
  }

  async function request(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = new Headers(init.headers)
    headers.delete('Authorization')
    headers.delete('X-CSRF-Token')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && mutableState.value.csrfToken !== '') {
      headers.set('X-CSRF-Token', mutableState.value.csrfToken)
    }
    const response = await fetcher(input, { ...init, credentials: 'include', headers })
    if (response.status === 401) clear()
    return response
  }

  async function logout(): Promise<void> {
    const csrfToken = mutableState.value.csrfToken
    try {
      if (csrfToken !== '') await logoutSession(csrfToken, fetcher)
    } finally {
      clear()
    }
  }

  async function migrateLegacySession(storage: LegacyAuthStorage): Promise<PublicSession | null> {
    let token: string
    try {
      token = storage.getItem(LEGACY_AUTH_STORAGE_KEY)?.trim() ?? ''
      storage.removeItem(LEGACY_AUTH_STORAGE_KEY)
    } catch {
      return null
    }
    if (token === '') return null
    return accept(await exchangeLegacySession(token, fetcher))
  }

  return {
    state: readonly(mutableState),
    accept,
    clear,
    restore,
    request,
    logout,
    migrateLegacySession,
  }
}

export const authSession = createAuthSessionSource()

export function useAuthSession() {
  return authSession
}
