// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import en from '../../../i18n/locales/en.json'
import { fetchAuthConfig, passwordLogin } from '../api'
import { authSession } from '../session'
import LoginView from './LoginView.vue'

vi.mock('../appearancePublication', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../appearancePublication')>()
  return { ...actual, readLoginAppearance: async () => actual.defaultLoginAppearance() }
})

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return { ...actual, fetchAuthConfig: vi.fn(), passwordLogin: vi.fn() }
})

const config = {
  providers: { password: true, email: false, sms: false, google: false, github: false },
  session: { cookie: true, csrfHeader: 'X-CSRF-Token' },
} as const

const session = {
  user: { id: 'user-unknown', displayName: 'Creator', status: 'active' as const },
  role: { id: 'role-1', name: 'basic-creator' },
  permissions: [{ code: 'builder.read' }],
  expiresAt: '2026-07-19T12:00:00Z',
  csrfToken: 'csrf-secret',
}

describe('login after session restore outage', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('accepts a successful password response while the captured state remains unknown', async () => {
    expect(authSession.state.value.status).toBe('unknown')
    vi.mocked(fetchAuthConfig).mockResolvedValue(config)
    vi.mocked(passwordLogin).mockResolvedValue(session)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div>home</div>' } },
        { path: '/login', component: LoginView },
      ],
    })
    await router.push('/login?reason=session_unavailable')
    await router.isReady()
    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    const wrapper = mount(LoginView, { attachTo: document.body, global: { plugins: [router, i18n] } })
    await flushPromises()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(authSession.state.value.status).toBe('authenticated')
    expect(authSession.state.value.session?.user.id).toBe('user-unknown')
    expect(router.currentRoute.value.path).toBe('/')
  })
})
