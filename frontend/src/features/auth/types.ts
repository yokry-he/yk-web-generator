export type AuthStatus = 'unknown' | 'restoring' | 'anonymous' | 'authenticated'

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
}

export interface LegacyAuthStorage {
  getItem(key: string): string | null
  removeItem(key: string): void
}
