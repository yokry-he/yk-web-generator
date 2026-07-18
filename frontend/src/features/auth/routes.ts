import type { Router } from 'vue-router'
import { watch, type WatchStopHandle } from 'vue'

import { resolveSafeRedirect } from './redirect'
import type { AuthSessionState, PublicSession } from './types'

export const publicRouteNames = Object.freeze(['login'] as const)
const publicRouteNameSet: ReadonlySet<string> = new Set(publicRouteNames)

export function isPublicRouteName(routeName: unknown): boolean {
  return typeof routeName === 'string' && publicRouteNameSet.has(routeName)
}

export interface RouteAuthSource {
  state: { readonly value: AuthSessionState }
  restore(): Promise<PublicSession | null>
}

export function installDefaultProtectedGuard(router: Router, source: RouteAuthSource): void {
  router.beforeEach(async (to) => {
    const routeName = typeof to.name === 'string' ? to.name : ''
    const isPublic = isPublicRouteName(routeName)
    if (isPublic && to.query.reason === 'session_unavailable' && source.state.value.status === 'unknown') {
      return true
    }
    if (source.state.value.status === 'unknown' || source.state.value.status === 'restoring') {
      try {
        await source.restore()
      } catch {
        if (isPublic) return true
        return {
          name: 'login',
          query: { reason: 'session_unavailable', redirect: to.fullPath },
          replace: true,
        }
      }
    }
    if (source.state.value.status === 'authenticated') {
      if (routeName === 'login') return resolveSafeRedirect(to.query.redirect)
      return true
    }
    if (isPublic) return true
    const reason = source.state.value.reason === 'logout_unconfirmed'
      ? { reason: 'logout_unconfirmed' }
      : {}
    return { name: 'login', query: { ...reason, redirect: to.fullPath }, replace: true }
  })
}

export function installAuthenticatedSessionLossRedirect(
  router: Router,
  source: RouteAuthSource,
): WatchStopHandle {
  let redirecting = false
  return watch(
    () => source.state.value.status,
    (status, previousStatus) => {
      if (status !== 'anonymous' || previousStatus !== 'authenticated' || redirecting) return
      const current = router.currentRoute.value
      const routeName = typeof current.name === 'string' ? current.name : ''
      if (isPublicRouteName(routeName)) return
      redirecting = true
      const reason = source.state.value.reason === 'logout_unconfirmed'
        ? { reason: 'logout_unconfirmed' }
        : {}
      void router.replace({
        name: 'login',
        query: { ...reason, redirect: current.fullPath },
        replace: true,
      }).finally(() => { redirecting = false })
    },
  )
}
