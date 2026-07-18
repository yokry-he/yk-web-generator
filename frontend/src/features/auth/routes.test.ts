// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { describe, expect, it, vi } from 'vitest'

import {
  installAuthenticatedSessionLossRedirect,
  installDefaultProtectedGuard,
  publicRouteNames,
} from './routes'
import type { AuthSessionState, PublicSession } from './types'

const authenticatedSession: PublicSession = {
  user: { id: 'user-1', displayName: 'YK', status: 'active' },
  role: { id: 'role-1', name: 'basic-creator' },
  permissions: [],
  expiresAt: '2026-07-18T12:00:00Z',
}

function testRouter(source: {
  state: { value: AuthSessionState }
  restore: () => Promise<PublicSession | null>
}) {
  const protectedSetup = vi.fn()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/login', name: 'login', component: defineComponent(() => () => h('p', 'login')) },
      { path: '/projects', name: 'projects', component: defineComponent(() => { protectedSetup(); return () => h('p', 'projects') }) },
    ],
  })
  installDefaultProtectedGuard(router, source)
  return { router, protectedSetup }
}

describe('default-protected authentication routes', () => {
  it('has one public route definition source containing only login', () => {
    expect([...publicRouteNames]).toEqual(['login'])
  })

  it('does not mount a protected component until restore completes', async () => {
    let complete!: () => void
    const state = ref<AuthSessionState>({ status: 'unknown', session: null, csrfToken: '', reason: null })
    const restore = vi.fn(async () => {
      state.value = { status: 'restoring', session: null, csrfToken: '', reason: null }
      await new Promise<void>((resolve) => { complete = resolve })
      state.value = { status: 'authenticated', session: authenticatedSession, csrfToken: 'csrf-secret', reason: null }
      return authenticatedSession
    })
    const { router, protectedSetup } = testRouter({ state, restore })
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: [router] } })

    const navigation = router.push('/projects')
    await flushPromises()
    expect(protectedSetup).not.toHaveBeenCalled()
    complete()
    await navigation
    await flushPromises()
    expect(protectedSetup).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('sends anonymous visitors to login with the complete internal path', async () => {
    const state = ref<AuthSessionState>({ status: 'anonymous', session: null, csrfToken: '', reason: null })
    const { router } = testRouter({ state, restore: vi.fn() })
    await router.push('/projects?tab=mine#latest')
    expect(router.currentRoute.value.fullPath).toBe('/login?redirect=/projects?tab=mine%23latest')
  })

  it('returns authenticated login visitors only to a safe internal path', async () => {
    const state = ref<AuthSessionState>({ status: 'authenticated', session: authenticatedSession, csrfToken: 'csrf-secret', reason: null })
    const { router } = testRouter({ state, restore: vi.fn() })
    await router.push('/login?redirect=https://evil.example.test')
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('redirects one time when an authenticated business session becomes anonymous', async () => {
    const state = ref<AuthSessionState>({ status: 'authenticated', session: authenticatedSession, csrfToken: 'csrf-secret', reason: null })
    const { router } = testRouter({ state, restore: vi.fn() })
    await router.push('/projects?tab=mine')
    const replace = vi.spyOn(router, 'replace')
    installAuthenticatedSessionLossRedirect(router, { state, restore: vi.fn() })

    state.value = { status: 'anonymous', session: null, csrfToken: '', reason: null }
    state.value = { status: 'anonymous', session: null, csrfToken: '', reason: null }
    await nextTick()
    await flushPromises()

    expect(replace).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe('/login?redirect=/projects?tab=mine')
  })

  it('surfaces only the stable logout_unconfirmed reason after failed logout', async () => {
    const state = ref<AuthSessionState>({ status: 'authenticated', session: authenticatedSession, csrfToken: 'csrf-secret', reason: null })
    const { router } = testRouter({ state, restore: vi.fn() })
    await router.push('/projects?tab=mine')
    const replace = vi.spyOn(router, 'replace')
    installAuthenticatedSessionLossRedirect(router, { state, restore: vi.fn() })

    state.value = {
      status: 'anonymous',
      session: null,
      csrfToken: '',
      reason: 'logout_unconfirmed',
    }
    await nextTick()
    await flushPromises()

    expect(replace).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.query).toEqual({
      reason: 'logout_unconfirmed',
      redirect: '/projects?tab=mine',
    })
  })

  it('fails closed to a presentable login error without mounting protected content', async () => {
    const state = ref<AuthSessionState>({ status: 'unknown', session: null, csrfToken: '', reason: null })
    const restore = vi.fn(async () => { throw new Error('backend unavailable') })
    const { router, protectedSetup } = testRouter({ state, restore })

    await router.push('/projects?tab=mine')
    await flushPromises()

    expect(protectedSetup).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({
      reason: 'session_unavailable',
      redirect: '/projects?tab=mine',
    })
    expect(restore).toHaveBeenCalledTimes(1)
  })
})
