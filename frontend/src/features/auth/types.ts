export type AuthStatus = 'unknown' | 'restoring' | 'anonymous' | 'authenticated'
export type AuthTransitionReason = 'logout_unconfirmed'

export interface PublicAuthUser {
  id: string
  displayName: string
  status: 'active' | 'disabled'
  createdAt?: string
  updatedAt?: string
}

export interface PublicAuthRole {
  id: string
  name: string
}

export interface PublicAuthPermission {
  code: string
}

export interface PublicSession {
  user: PublicAuthUser
  role: PublicAuthRole
  permissions: readonly PublicAuthPermission[]
  expiresAt: string
}

export interface AuthSessionResponse extends PublicSession {
  csrfToken: string
}

export interface AuthSessionState {
  status: AuthStatus
  session: PublicSession | null
  csrfToken: string
  reason: AuthTransitionReason | null
}

export interface LegacyAuthStorage {
  getItem(key: string): string | null
  removeItem(key: string): void
}
