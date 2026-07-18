import type { AuthSessionResponse, OTPRequestInput, OTPRequestResponse, OTPVerifyInput, PasswordLoginInput, PublicAuthConfig } from './types'

export const LEGACY_AUTH_STORAGE_KEY = 'yk-platform-token'

export class AuthApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AuthApiError'
  }
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const keys = Object.keys(value)
  return required.every((key) => Object.hasOwn(value, key)) &&
    keys.every((key) => required.includes(key) || optional.includes(key))
}

function isPublicSession(value: unknown): value is AuthSessionResponse {
  if (!isRecord(value) || !isRecord(value.user) || !isRecord(value.role)) return false
  if (!hasOnlyKeys(value, ['user', 'role', 'permissions', 'expiresAt', 'csrfToken'])) return false
  if (!hasOnlyKeys(value.user, ['id', 'displayName', 'status'], ['createdAt', 'updatedAt'])) return false
  if (!hasOnlyKeys(value.role, ['id', 'name'])) return false
  if (!Array.isArray(value.permissions) || !value.permissions.every((permission) =>
    isRecord(permission) && hasOnlyKeys(permission, ['code']) &&
      typeof permission.code === 'string' && permission.code !== ''
  )) return false
  const createdAtValid = value.user.createdAt === undefined ||
    typeof value.user.createdAt === 'string' && !Number.isNaN(Date.parse(value.user.createdAt))
  const updatedAtValid = value.user.updatedAt === undefined ||
    typeof value.user.updatedAt === 'string' && !Number.isNaN(Date.parse(value.user.updatedAt))
  return typeof value.user.id === 'string' && value.user.id !== '' &&
    typeof value.user.displayName === 'string' &&
    (value.user.status === 'active' || value.user.status === 'disabled') &&
    typeof value.role.id === 'string' && value.role.id !== '' &&
    typeof value.role.name === 'string' && value.role.name !== '' &&
    createdAtValid && updatedAtValid &&
    typeof value.expiresAt === 'string' && !Number.isNaN(Date.parse(value.expiresAt)) &&
    typeof value.csrfToken === 'string' && value.csrfToken !== ''
}

function isPublicAuthConfig(value: unknown): value is PublicAuthConfig {
  if (!isRecord(value) || !hasOnlyKeys(value, ['providers', 'session']) ||
    !isRecord(value.providers) || !isRecord(value.session)) return false
  const providers = value.providers
  const session = value.session
  if (!hasOnlyKeys(providers, ['password', 'email', 'sms', 'google', 'github']) ||
    !hasOnlyKeys(session, ['cookie', 'csrfHeader'])) return false
  return ['password', 'email', 'sms', 'google', 'github'].every((provider) =>
    typeof providers[provider] === 'boolean'
  ) && session.cookie === true && session.csrfHeader === 'X-CSRF-Token'
}

function isOTPRequestResponse(value: unknown): value is OTPRequestResponse {
	return isRecord(value) && hasOnlyKeys(value, ['status', 'challengeId', 'retryAfterSeconds', 'message']) &&
		value.status === 'accepted' && typeof value.challengeId === 'string' && value.challengeId !== '' &&
		typeof value.retryAfterSeconds === 'number' && Number.isInteger(value.retryAfterSeconds) && value.retryAfterSeconds > 0 && value.retryAfterSeconds <= 24 * 60 * 60 &&
		typeof value.message === 'string' && value.message !== ''
}

async function decodeError(response: Response): Promise<AuthApiError> {
  const body = await response.json().catch(() => undefined)
  let error: Record<string, unknown> | undefined
  if (isRecord(body) && hasOnlyKeys(body, ['code', 'message'])) {
    error = body
  } else if (isRecord(body) && hasOnlyKeys(body, ['error']) && isRecord(body.error) &&
    hasOnlyKeys(body.error, ['code', 'message'])) {
    error = body.error
  }
  if (typeof error?.code !== 'string' || error.code === '' ||
    typeof error.message !== 'string' || error.message === '') {
    return new AuthApiError(response.status, 'invalid_error_response', 'Authentication request failed.')
  }
  return new AuthApiError(response.status, error.code, error.message)
}

async function decodeSession(response: Response): Promise<AuthSessionResponse> {
  if (!response.ok) throw await decodeError(response)
  const body = await response.json().catch(() => undefined)
  if (!isPublicSession(body)) {
    throw new AuthApiError(response.status, 'invalid_session_response', 'Authentication returned an invalid session.')
  }
  return body
}

export async function fetchAuthConfig(fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<PublicAuthConfig> {
  const response = await fetcher('/api/auth/config', {
    method: 'GET',
    credentials: 'include',
    signal,
  })
  if (!response.ok) throw await decodeError(response)
  const body = await response.json().catch(() => undefined)
  if (!isPublicAuthConfig(body)) {
    throw new AuthApiError(response.status, 'invalid_auth_config_response', 'Authentication configuration is invalid.')
  }
  return body
}

export async function passwordLogin(
  input: PasswordLoginInput,
  fetcher: Fetcher = fetch,
  signal?: AbortSignal,
): Promise<AuthSessionResponse> {
  return decodeSession(await fetcher('/api/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contact: input.contact, password: input.password }),
    signal,
  }))
}

export async function requestOTP(
	input: OTPRequestInput,
	fetcher: Fetcher = fetch,
	signal?: AbortSignal,
): Promise<OTPRequestResponse> {
	const response = await fetcher('/api/auth/otp/request', {
		method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ provider: input.provider, target: input.target }), signal,
	})
	if (!response.ok) throw await decodeError(response)
	const body = await response.json().catch(() => undefined)
	if (!isOTPRequestResponse(body)) {
		throw new AuthApiError(response.status, 'invalid_otp_response', 'Authentication returned an invalid verification challenge.')
	}
	return body
}

export async function verifyOTP(
	input: OTPVerifyInput,
	fetcher: Fetcher = fetch,
	signal?: AbortSignal,
): Promise<AuthSessionResponse> {
	return decodeSession(await fetcher('/api/auth/otp/verify', {
		method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ provider: input.provider, target: input.target, challengeId: input.challengeId, code: input.code }), signal,
	}))
}

export async function fetchPublicSession(fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<AuthSessionResponse> {
  return decodeSession(await fetcher('/api/auth/session', {
    method: 'GET',
    credentials: 'include',
    signal,
  }))
}

export async function logoutSession(csrfToken: string, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<void> {
  const response = await fetcher('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-CSRF-Token': csrfToken },
    signal,
  })
  if (!response.ok) throw await decodeError(response)
}

export async function exchangeLegacySession(token: string, fetcher: Fetcher = fetch, signal?: AbortSignal): Promise<AuthSessionResponse> {
  return decodeSession(await fetcher('/api/auth/exchange', {
    method: 'POST',
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
    signal,
  }))
}
