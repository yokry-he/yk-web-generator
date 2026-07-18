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
  AuthTransitionReason,
} from './types'

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
export interface ApplicationRequestSource {
  request(input: string, init?: RequestInit): Promise<Response>
}
export const DEFAULT_AUTH_TIMEOUT_MS = 8_000
export const MIN_AUTH_TIMEOUT_MS = 100
export const MAX_AUTH_TIMEOUT_MS = 30_000
const APPLICATION_URL_BASE = 'http://yk-application.invalid'
const applicationAPIPathPattern = /^\/api(?:\/[A-Za-z0-9_-]+)+$/
const apiPathSegmentPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** Matches the shared backend VARCHAR(64) repository identity contract. */
export function apiPathSegment(value: string): string {
  if (typeof value !== 'string' || !apiPathSegmentPattern.test(value)) {
    throw new TypeError('Value must be a valid API path segment.')
  }
  return value
}

export function validateAuthTimeout(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs < MIN_AUTH_TIMEOUT_MS || timeoutMs > MAX_AUTH_TIMEOUT_MS) {
    throw new RangeError(`Authentication timeout must be between ${MIN_AUTH_TIMEOUT_MS} and ${MAX_AUTH_TIMEOUT_MS} milliseconds.`)
  }
  return timeoutMs
}

function isApplicationAPIPath(input: unknown): input is string {
  if (typeof input !== 'string' || input.includes('#')) {
    return false
  }
  const queryIndex = input.indexOf('?')
  const rawPathname = queryIndex === -1 ? input : input.slice(0, queryIndex)
  // Validate the wire pathname before URL normalization. A strict segment
  // alphabet rejects dot segments and every raw, encoded, or repeatedly
  // encoded separator without trying to out-decode the browser and server.
  if (!applicationAPIPathPattern.test(rawPathname)) return false
  try {
    const url = new URL(input, APPLICATION_URL_BASE)
    return url.origin === APPLICATION_URL_BASE &&
      url.username === '' && url.password === '' && url.hash === '' &&
      url.pathname === rawPathname && url.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

function publicSession(response: AuthSessionResponse): PublicSession {
  return {
    user: { ...response.user },
    role: { ...response.role },
    permissions: response.permissions.map((permission) => ({ ...permission })),
    expiresAt: response.expiresAt,
  }
}

export function createAuthSessionSource(options: { fetcher?: Fetcher; timeoutMs?: number } = {}) {
  const fetcher: Fetcher = options.fetcher ?? ((input, init) => fetch(input, init))
  const timeoutMs = validateAuthTimeout(options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS)
  const mutableState = shallowRef<AuthSessionState>({ status: 'unknown', session: null, csrfToken: '', reason: null })
  let restoreInFlight: Promise<PublicSession | null> | null = null
  let sessionEpoch = 0

  function bounded<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController()
    const timeoutError = new AuthApiError(0, 'session_unavailable', 'Authentication session is temporarily unavailable.')
    let timedOut = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    const timeoutResult = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        timedOut = true
        reject(timeoutError)
        controller.abort()
      }, timeoutMs)
    })
    let operationResult: Promise<T>
    try {
      operationResult = operation(controller.signal).catch((error: unknown) => {
        if (timedOut && error instanceof DOMException && error.name === 'AbortError') throw timeoutError
        throw error
      })
    } catch (error) {
      operationResult = Promise.reject(error)
    }
    return Promise.race([operationResult, timeoutResult]).finally(() => {
      if (timeout !== undefined) clearTimeout(timeout)
    })
  }

  function accept(response: AuthSessionResponse): PublicSession {
    const session = publicSession(response)
    sessionEpoch += 1
    mutableState.value = { status: 'authenticated', session, csrfToken: response.csrfToken, reason: null }
    return session
  }

  function clear(reason: AuthTransitionReason | null = null): void {
    const state = mutableState.value
    if (state.status === 'anonymous' && (state.reason ?? null) === reason) return
    sessionEpoch += 1
    mutableState.value = { status: 'anonymous', session: null, csrfToken: '', reason }
  }

  function restore(): Promise<PublicSession | null> {
    if (mutableState.value.status === 'authenticated') return Promise.resolve(mutableState.value.session)
    if (mutableState.value.status === 'anonymous') return Promise.resolve(null)
    if (restoreInFlight !== null) return restoreInFlight
    mutableState.value = { status: 'restoring', session: null, csrfToken: '', reason: null }
    const capturedEpoch = sessionEpoch
    restoreInFlight = bounded((signal) => fetchPublicSession(fetcher, signal))
      .then((response) => {
        if (sessionEpoch !== capturedEpoch) return mutableState.value.session
        return accept(response)
      })
      .catch((error: unknown) => {
        if (sessionEpoch !== capturedEpoch) return mutableState.value.session
        if (error instanceof AuthApiError && error.status === 401 && error.code === 'unauthorized') {
          clear()
          return null
        }
        mutableState.value = { status: 'unknown', session: null, csrfToken: '', reason: null }
        throw error
      })
      .finally(() => { restoreInFlight = null })
    return restoreInFlight
  }

  async function request(input: string, init: RequestInit = {}): Promise<Response> {
    if (!isApplicationAPIPath(input)) {
      throw new TypeError('Application requests require a same-origin /api/ path.')
    }
    const capturedEpoch = sessionEpoch
    const method = (init.method ?? 'GET').toUpperCase()
    const headers = new Headers(init.headers)
    headers.delete('Authorization')
    headers.delete('X-CSRF-Token')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && mutableState.value.csrfToken !== '') {
      headers.set('X-CSRF-Token', mutableState.value.csrfToken)
    }
    const response = await fetcher(input, { ...init, credentials: 'include', headers })
    if (response.status === 401 && sessionEpoch === capturedEpoch) clear()
    return response
  }

  async function logout(): Promise<void> {
    const csrfToken = mutableState.value.csrfToken
    const capturedEpoch = sessionEpoch
    try {
      if (csrfToken !== '') await bounded((signal) => logoutSession(csrfToken, fetcher, signal))
      if (sessionEpoch === capturedEpoch) clear()
    } catch (error) {
      if (sessionEpoch === capturedEpoch) clear('logout_unconfirmed')
      throw new AuthApiError(
        error instanceof AuthApiError ? error.status : 0,
        'logout_unconfirmed',
        'Sign out could not be confirmed. Please sign in again.',
      )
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
    const capturedEpoch = sessionEpoch
    try {
      const cookieSession = await bounded((signal) => fetchPublicSession(fetcher, signal))
      if (sessionEpoch !== capturedEpoch) return mutableState.value.session
      return accept(cookieSession)
    } catch (error) {
      if (sessionEpoch !== capturedEpoch) return mutableState.value.session
      if (!(error instanceof AuthApiError) || error.status !== 401 || error.code !== 'unauthorized') throw error
    }
    try {
      const migratedSession = await bounded((signal) => exchangeLegacySession(token, fetcher, signal))
      if (sessionEpoch !== capturedEpoch) return mutableState.value.session
      return accept(migratedSession)
    } catch (error) {
      if (sessionEpoch !== capturedEpoch) return mutableState.value.session
      throw error
    }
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
