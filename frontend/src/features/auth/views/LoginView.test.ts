// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { NSelect } from 'naive-ui'
import { motion } from 'motion-v'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AuthApiError, fetchAuthConfig, passwordLogin, requestOTP, verifyOTP } from '../api'
import { builtInLoginVisuals, defaultLoginVisual } from '../brandAssets'
import { defaultLoginAppearance, readLoginAppearance } from '../appearancePublication'
import { authSession } from '../session'
import LoginView from './LoginView.vue'
import enLocale from '../../../i18n/locales/en.json'
import jaLocale from '../../../i18n/locales/ja.json'
import zhCNLocale from '../../../i18n/locales/zh-CN.json'

vi.mock('../appearancePublication', async (importOriginal) => ({
  ...await importOriginal<typeof import('../appearancePublication')>(), readLoginAppearance: vi.fn(),
}))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return { ...actual, fetchAuthConfig: vi.fn(), passwordLogin: vi.fn(), requestOTP: vi.fn(), verifyOTP: vi.fn() }
})

const messages = {
  ...enLocale,
  loginBrandAlt: 'YK Web Generator creative workspace',
  loginProductName: 'YK Web Generator',
  loginWelcome: 'Build your next personal site',
  loginSubtitle: 'Sign in to continue creating.',
  loginMethodLabel: 'Sign-in method',
  loginPasswordTab: 'Password',
  loginOtpTab: 'Verification code',
  loginAccountLabel: 'Email or phone',
  loginAccountPlaceholder: 'Enter your email or phone',
  password: 'Password',
  loginPasswordPlaceholder: 'Enter your password',
  loginShowPassword: 'Show password',
  loginHidePassword: 'Hide password',
  loginForgotPasswordPending: 'Password recovery will be available soon',
  loginSubmit: 'Sign in',
  loginSubmitting: 'Signing in',
  loginLanguageLabel: 'Language',
  loginValidationBothRequired: 'Enter your account and password.',
  loginValidationAccountRequired: 'Enter your email or phone.',
  loginValidationPasswordRequired: 'Enter your password.',
  loginEmailOtp: 'Email verification code',
  loginSmsOtp: 'SMS verification code',
  loginOtpProviderLabel: 'Verification channel',
  loginOtpEmailLabel: 'Email address',
  loginOtpPhoneLabel: 'Phone number',
  loginOtpEmailPlaceholder: "name{'@'}example.com",
  loginOtpPhonePlaceholder: '+86 138 0013 8000',
  loginOtpCodeLabel: 'Verification code',
  loginOtpCodePlaceholder: '6-digit code',
  loginOtpSend: 'Send code',
  loginOtpSending: 'Sending',
  loginOtpResendIn: 'Resend in {seconds}s',
  loginOtpSubmit: 'Verify and sign in',
  loginOtpVerifying: 'Verifying',
  loginOtpTargetRequired: 'Enter your email address.',
  loginOtpTargetRequiredPhone: 'Enter your phone number.',
  loginOtpCodeRequired: 'Enter the 6-digit code.',
  loginOtpCodeInvalid: 'Enter a 6-digit code.',
  loginOtpSent: 'A verification code was sent.',
  loginOtherMethods: 'Other sign-in methods',
  loginGoogle: 'Continue with Google',
  loginGithub: 'Continue with GitHub',
  loginProviderNeedsAdmin: 'Requires administrator setup',
  loginProviderPending: 'Secure OAuth sign-in will be available soon',
  loginFirstVerificationNotice: 'Your first successful verification creates an account.',
  loginLegalNotice: 'By continuing, you acknowledge the service terms and privacy policy.',
  loginVisualPicker: 'Choose a background',
  loginImageUnavailable: 'The illustration could not be loaded. Sign-in remains available.',
  loginErrorInvalidCredentials: 'The account or password is incorrect.',
  loginErrorRateLimited: 'Too many attempts. Please try again later.',
  loginErrorCsrf: 'Refresh this page and try again.',
  loginErrorOtpInvalid: 'The verification code is incorrect.',
  loginErrorOtpExpired: 'The verification code expired. Request a new code.',
  loginErrorOtpConsumed: 'This verification code was already used. Request a new code.',
  loginErrorOtpAttemptsExhausted: 'Too many incorrect codes. Request a new code.',
  loginErrorProviderUnavailable: 'The verification service is temporarily unavailable.',
  loginErrorGeneric: 'Sign-in is temporarily unavailable. Please try again.',
  loginSessionUnavailable: 'Your session could not be checked. You can still sign in.',
  loginLogoutUnconfirmed: 'Your previous sign-out could not be confirmed. Sign in again to continue.',
}

const config = {
  providers: { password: true, email: false, sms: false, google: false, github: false },
  session: { cookie: true, csrfHeader: 'X-CSRF-Token' },
} as const

const session = {
  user: { id: 'user-1', displayName: 'Creator', status: 'active' as const },
  role: { id: 'role-1', name: 'basic-creator' },
  permissions: [{ code: 'builder.read' }],
  expiresAt: '2026-07-19T12:00:00Z',
  csrfToken: 'csrf-secret',
}

async function renderLogin(path = '/login', props: { loginTimeoutMs?: number } = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div>home</div>' } },
      { path: '/projects', name: 'projects', component: { template: '<div>projects</div>' } },
      { path: '/login', name: 'login', component: LoginView },
    ],
  })
  await router.push(path)
  await router.isReady()
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: messages } })
  const wrapper = mount(LoginView, { props, attachTo: document.body, global: { plugins: [router, i18n] } })
  await flushPromises()
  return { wrapper, router }
}

describe('standalone login view', () => {
  beforeEach(() => {
    authSession.clear()
    vi.mocked(readLoginAppearance).mockResolvedValue(defaultLoginAppearance())
    vi.mocked(fetchAuthConfig).mockResolvedValue(config)
    vi.mocked(passwordLogin).mockReset()
    vi.mocked(requestOTP).mockReset()
    vi.mocked(verifyOTP).mockReset()
    vi.spyOn(authSession, 'accept')
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('renders semantic tabs without the authenticated application shell', async () => {
    const { wrapper } = await renderLogin()
    expect(wrapper.find('[role="tablist"]').exists()).toBe(true)
    expect(wrapper.findAll('.auth-login__tabs [role="tab"]')).toHaveLength(2)
    expect(wrapper.find('.auth-login__tabs [role="tab"][aria-selected="true"]').text()).toBe('Password')
    expect(wrapper.find('.app-shell').exists()).toBe(false)
    expect(wrapper.find('form[aria-labelledby="login-password-tab"]').exists()).toBe(true)
    expect(wrapper.findAll('#login-contact')).toHaveLength(1)
    expect(wrapper.findAll('#login-password')).toHaveLength(1)
  })

  it('moves between login tabs with arrow keys', async () => {
    const { wrapper } = await renderLogin()
    await wrapper.get('#login-password-tab').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('#login-otp-tab').attributes('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('#login-otp-tab').element)

    await wrapper.get('#login-otp-tab').trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.get('#login-password-tab').attributes('aria-selected')).toBe('true')
  })

  it('keeps the form first in DOM order and exposes all configured keyboard-selectable visuals', async () => {
    const { wrapper } = await renderLogin()
    const layout = wrapper.get('[data-testid="login-layout"]')
    expect(layout.element.firstElementChild?.getAttribute('data-testid')).toBe('login-form-panel')
    expect(wrapper.findAll('[name="login-visual"]')).toHaveLength(builtInLoginVisuals.length)
    expect((wrapper.get('[name="login-visual"]:checked').element as HTMLInputElement).value).toBe(defaultLoginVisual)
    expect(wrapper.get('[data-testid="login-brand-image"]').attributes('sizes')).toBe(
      '100vw',
    )
    expect(wrapper.get('[data-testid="login-brand-image"]').attributes('fetchpriority')).toBe('high')

    const account = wrapper.get<HTMLInputElement>('input[name="contact"]')
    await account.setValue('creator@example.org')
    for (const { id, mode } of builtInLoginVisuals) {
      await wrapper.get(`[name="login-visual"][value="${id}"]`).setValue()
      expect(wrapper.get('.auth-login').attributes('data-theme')).toBe(mode)
      expect(wrapper.get('[data-testid="login-brand-image"]').attributes('src')).toContain(id)
      expect(account.element.value).toBe('creator@example.org')
    }
    expect((wrapper.get('[name="login-visual"]:checked').element as HTMLInputElement).value).toBe(builtInLoginVisuals.at(-1)!.id)
    expect(wrapper.get('[data-testid="login-brand-image"]').attributes('fetchpriority')).toBe(builtInLoginVisuals.at(-1)!.id === defaultLoginVisual ? 'high' : 'auto')
  })

  it('uses the published order and default while preserving input during a delayed read', async () => {
    let finish!: (value: ReturnType<typeof defaultLoginAppearance>) => void
    vi.mocked(readLoginAppearance).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { wrapper } = await renderLogin()
    const contact = wrapper.get<HTMLInputElement>('input[name="contact"]')
    await contact.setValue('artist@example.org')
    expect(wrapper.find('[name="login-visual"]').exists()).toBe(false)
    finish({ enabledIds: ['login-paper', 'login-forest'], defaultId: 'login-forest', revision: 2 })
    await flushPromises()
    expect(wrapper.findAll<HTMLInputElement>('[name="login-visual"]').map(radio => radio.element.value))
      .toEqual(['login-paper', 'login-forest'])
    expect(wrapper.get<HTMLInputElement>('[name="login-visual"]:checked').element.value).toBe('login-forest')
    await wrapper.get('[name="login-visual"][value="login-paper"]').setValue()
    expect(contact.element.value).toBe('artist@example.org')
  })

  it('keeps the built-in login available when appearance publication is unavailable', async () => {
    vi.mocked(readLoginAppearance).mockRejectedValueOnce(new Error('offline'))
    const { wrapper } = await renderLogin()
    expect(wrapper.get<HTMLInputElement>('[name="login-visual"]:checked').element.value).toBe(defaultLoginVisual)
    expect(wrapper.findAll('[name="login-visual"]')).toHaveLength(builtInLoginVisuals.length)
    expect(wrapper.find('#login-password').exists()).toBe(true)
  })

  it('adjusts the glass independently of the active theme and form draft', async () => {
    const { wrapper } = await renderLogin()
    const slider = wrapper.get<HTMLInputElement>('input[type="range"]')
    expect(slider.element.value).toBe('50')
    const contact = wrapper.get<HTMLInputElement>('input[name="contact"]')
    await contact.setValue('creator@example.org')
    await slider.setValue('75')
    await wrapper.get('[name="login-visual"][value="login-paper"]').setValue()
    expect(slider.element.value).toBe('75')
    expect(wrapper.get('.auth-login__form-inner').attributes('style')).toContain('--auth-fill: 25%')
    expect(contact.element.value).toBe('creator@example.org')
  })

  it('toggles password visibility while retaining autocomplete semantics', async () => {
    const { wrapper } = await renderLogin()
    const password = wrapper.get('input[name="password"]')
    expect(password.attributes('type')).toBe('password')
    expect(password.attributes('autocomplete')).toBe('current-password')

    await wrapper.get('[data-testid="password-visibility"]').trigger('click')
    expect(wrapper.get('input[name="password"]').attributes('type')).toBe('text')
    expect(wrapper.get('[data-testid="password-visibility"]').attributes('aria-label')).toBe('Hide password')
  })

  it('submits once, shows loading, accepts the cookie session, clears the password and safely redirects', async () => {
    let resolveLogin!: (value: typeof session) => void
    let payloadReference: { contact: string; password: string } | undefined
    let requestSnapshot: { contact: string; password: string } | undefined
    vi.mocked(passwordLogin).mockImplementationOnce((input) => {
      payloadReference = input
      requestSnapshot = { ...input }
      return new Promise((resolve) => { resolveLogin = resolve })
    })
    const { wrapper, router } = await renderLogin('/login?redirect=%2Fprojects%3Ftab%3Dmine')
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    const pendingSubmit = wrapper.get('form').trigger('submit')

    expect(requestSnapshot).toEqual({ contact: 'creator@example.com', password: 'secret-value' })
    expect(payloadReference?.password).toBe('')
    expect(passwordLogin).toHaveBeenCalledWith(
      { contact: 'creator@example.com', password: '' }, undefined, expect.any(AbortSignal),
    )
    await wrapper.vm.$nextTick()
    expect((wrapper.get('input[name="password"]').element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="login-submit"]').text()).toContain('Signing in')

    resolveLogin(session)
    await pendingSubmit
    await flushPromises()
    expect(authSession.accept).toHaveBeenCalledWith(session)
    expect((wrapper.get('input[name="password"]').element as HTMLInputElement).value).toBe('')
    expect(router.currentRoute.value.fullPath).toBe('/projects?tab=mine')
  })

  it('emits only one request when submit is triggered twice while pending', async () => {
    vi.mocked(passwordLogin).mockImplementation(() => new Promise(() => {}))
    const { wrapper } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    void wrapper.get('form').trigger('submit')
    void wrapper.get('form').trigger('submit')
    await wrapper.vm.$nextTick()
    expect(passwordLogin).toHaveBeenCalledTimes(1)
  })

  it('ignores a late response after unmount', async () => {
    let resolveLogin!: (value: typeof session) => void
    let payloadReference: { contact: string; password: string } | undefined
    vi.mocked(passwordLogin).mockImplementation((input) => {
      payloadReference = input
      return new Promise((resolve) => { resolveLogin = resolve })
    })
    const { wrapper, router } = await renderLogin()
    const replace = vi.spyOn(router, 'replace')
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    void wrapper.get('form').trigger('submit')
    await wrapper.vm.$nextTick()
    expect(payloadReference?.password).toBe('')
    wrapper.unmount()
    resolveLogin(session)
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not replace a newer authenticated session with a late login response', async () => {
    let resolveLogin!: (value: typeof session) => void
    vi.mocked(passwordLogin).mockImplementation(() => new Promise((resolve) => { resolveLogin = resolve }))
    const { wrapper, router } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    void wrapper.get('form').trigger('submit')
    await wrapper.vm.$nextTick()
    const newer = { ...session, user: { ...session.user, id: 'user-new' } }
    authSession.accept(newer)
    vi.mocked(authSession.accept).mockClear()
    resolveLogin(session)
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
    expect(authSession.state.value.session?.user.id).toBe('user-new')
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('rejects a late response after an anonymous-to-anonymous state transition', async () => {
    let resolveLogin!: (value: typeof session) => void
    vi.mocked(passwordLogin).mockImplementation(() => new Promise((resolve) => { resolveLogin = resolve }))
    const { wrapper, router } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    void wrapper.get('form').trigger('submit')
    await wrapper.vm.$nextTick()
    authSession.clear('logout_unconfirmed')
    resolveLogin(session)
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
    expect(authSession.state.value.status).toBe('anonymous')
    expect(authSession.state.value.reason).toBe('logout_unconfirmed')
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('erases the emitted payload even when the request function throws synchronously', async () => {
    let payloadReference: { contact: string; password: string } | undefined
    vi.mocked(passwordLogin).mockImplementation((input) => {
      payloadReference = input
      throw new TypeError('fetch construction failed')
    })
    const { wrapper } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(payloadReference?.password).toBe('')
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe('Sign-in is temporarily unavailable. Please try again.')
  })

  it('recovers after a bounded timeout and ignores a fetcher that resolves late', async () => {
    vi.useFakeTimers()
    let resolveLogin!: (value: typeof session) => void
    let payloadReference: { contact: string; password: string } | undefined
    vi.mocked(passwordLogin).mockImplementationOnce((input) => {
      payloadReference = input
      return new Promise((resolve) => { resolveLogin = resolve })
    })
    const { wrapper, router } = await renderLogin('/login', { loginTimeoutMs: 100 })
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    void wrapper.get('form').trigger('submit')
    await vi.advanceTimersByTimeAsync(100)
    expect(payloadReference?.password).toBe('')
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe('Sign-in is temporarily unavailable. Please try again.')
    expect(wrapper.get('[data-testid="login-submit"]').attributes('disabled')).toBeUndefined()
    vi.mocked(passwordLogin).mockResolvedValueOnce(session)
    await wrapper.get('input[name="password"]').setValue('new-secret')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(authSession.accept).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/')
    resolveLogin(session)
    await flushPromises()
    expect(authSession.accept).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/')
    vi.useRealTimers()
  })

  it('reports required fields, links errors and focuses the first invalid control', async () => {
    const { wrapper } = await renderLogin()
    // 登录框默认预填本地开发账号，先清空再验证空提交行为。
    await wrapper.get('#login-contact').setValue('')
    await wrapper.get('#login-password').setValue('')
    await wrapper.get('form').trigger('submit')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="login-error"]').text()).toBe('Enter your account and password.')
    expect(wrapper.get('#login-contact').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#login-contact').attributes('aria-describedby')).toBe('login-contact-error')
    expect(wrapper.get('#login-password').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('#login-contact').element)
    expect(passwordLogin).not.toHaveBeenCalled()
  })

  it('uses stable generic error copy, focuses the summary and clears only the secret', async () => {
    vi.mocked(passwordLogin).mockRejectedValue(new AuthApiError(401, 'invalid_credentials', 'server detail'))
    const { wrapper } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('wrong-secret')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const summary = wrapper.get('[data-testid="login-error"]')
    expect(summary.text()).toBe('The account or password is incorrect.')
    expect(document.activeElement).toBe(summary.element)
    expect((wrapper.get('input[name="contact"]').element as HTMLInputElement).value).toBe('creator@example.com')
    expect((wrapper.get('input[name="password"]').element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).not.toContain('server detail')
  })

  it('maps unknown server error codes to a stable generic message', async () => {
    vi.mocked(passwordLogin).mockRejectedValue(new AuthApiError(400, 'future_backend_code', 'private detail'))
    const { wrapper } = await renderLogin()
    await wrapper.get('input[name="contact"]').setValue('creator@example.com')
    await wrapper.get('input[name="password"]').setValue('secret-value')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[data-testid="login-error"]').text()).toBe(
      'Sign-in is temporarily unavailable. Please try again.',
    )
    expect(wrapper.text()).not.toContain('private detail')
  })

  it('shows disabled pending OTP and OAuth actions without fabricated provider links', async () => {
    const { wrapper } = await renderLogin()
    await wrapper.get('[role="tab"][aria-controls="login-otp-panel"]').trigger('click')
    expect(wrapper.get('#login-otp-panel').text()).toContain('Requires administrator setup')
    for (const provider of ['google', 'github']) {
      const button = wrapper.get(`[data-provider="${provider}"]`)
      expect(button.attributes('disabled')).toBeDefined()
      expect(button.attributes('href')).toBeUndefined()
      const status = wrapper.get(`#${button.attributes('aria-describedby')}`)
      expect(status.text()).toBe('Requires administrator setup')
    }
  })

  it('requests and verifies an email code, accepts the session and safely redirects', async () => {
    vi.mocked(fetchAuthConfig).mockResolvedValue({
      ...config,
      providers: { ...config.providers, email: true, google: true },
    })
    vi.mocked(requestOTP).mockResolvedValue({
      status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic',
    })
    let verificationSnapshot: Parameters<typeof verifyOTP>[0] | undefined
    vi.mocked(verifyOTP).mockImplementation((input) => {
      verificationSnapshot = { ...input }
      return Promise.resolve(session)
    })
    const { wrapper, router } = await renderLogin('/login?redirect=%2Fprojects')
    await wrapper.get('#login-otp-tab').trigger('click')
    await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
    await wrapper.get('[data-testid="otp-send"]').trigger('click')
    await flushPromises()
    expect(requestOTP).toHaveBeenCalledWith(
      { provider: 'email', target: 'creator@example.com' }, undefined, expect.any(AbortSignal),
    )
    expect(wrapper.get('[data-testid="otp-send"]').text()).toContain('60s')
    await wrapper.get('input[name="otp-code"]').setValue('123456')
    await wrapper.get('#login-otp-panel form').trigger('submit')
    await flushPromises()
    expect(verificationSnapshot).toEqual({
      provider: 'email', target: 'creator@example.com', challengeId: 'challenge-1', code: '123456',
    })
    expect(verifyOTP).toHaveBeenCalledWith(expect.objectContaining({ code: '' }), undefined, expect.any(AbortSignal))
    expect((wrapper.get('input[name="otp-code"]').element as HTMLInputElement).value).toBe('')
    expect(authSession.accept).toHaveBeenCalledWith(session)
    expect(router.currentRoute.value.path).toBe('/projects')
    expect(wrapper.get('[data-provider-status="google"]').text()).toContain('available soon')
    expect(wrapper.get('[data-provider-status="github"]').text()).toContain('Requires administrator setup')
  })

  it('maps OTP failures to stable copy, clears the secret and invalidates terminal challenges', async () => {
    vi.mocked(fetchAuthConfig).mockResolvedValue({
      ...config, providers: { ...config.providers, email: true },
    })
    vi.mocked(requestOTP).mockResolvedValue({
      status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic',
    })
    vi.mocked(verifyOTP).mockRejectedValue(new AuthApiError(410, 'otp_expired', 'private detail'))
    const { wrapper } = await renderLogin()
    await wrapper.get('#login-otp-tab').trigger('click')
    await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
    await wrapper.get('[data-testid="otp-send"]').trigger('click')
    await flushPromises()
    await wrapper.get('input[name="otp-code"]').setValue('123456')
    await wrapper.get('#login-otp-panel form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="otp-error"]').text()).toBe('The verification code expired. Request a new code.')
    expect((wrapper.get('input[name="otp-code"]').element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="otp-submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).not.toContain('private detail')
  })

  it('aborts an OTP request and ignores its late response after unmount', async () => {
    vi.mocked(fetchAuthConfig).mockResolvedValue({
      ...config, providers: { ...config.providers, email: true },
    })
    let requestSignal: AbortSignal | undefined
    let resolveRequest!: (value: Awaited<ReturnType<typeof requestOTP>>) => void
    vi.mocked(requestOTP).mockImplementation((_input, _fetcher, signal) => {
      requestSignal = signal
      return new Promise((resolve) => { resolveRequest = resolve })
    })
    const { wrapper } = await renderLogin()
    await wrapper.get('#login-otp-tab').trigger('click')
    await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
    void wrapper.get('[data-testid="otp-send"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(requestSignal?.aborted).toBe(false)
    wrapper.unmount()
    expect(requestSignal?.aborted).toBe(true)
    resolveRequest({ status: 'accepted', challengeId: 'late', retryAfterSeconds: 60, message: 'generic' })
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
  })

  it('clears the OTP payload, aborts verification and ignores a late session after unmount', async () => {
    vi.mocked(fetchAuthConfig).mockResolvedValue({
      ...config, providers: { ...config.providers, email: true },
    })
    vi.mocked(requestOTP).mockResolvedValue({
      status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic',
    })
    let verificationSignal: AbortSignal | undefined
    let payloadReference: Parameters<typeof verifyOTP>[0] | undefined
    let resolveVerification!: (value: typeof session) => void
    vi.mocked(verifyOTP).mockImplementation((input, _fetcher, signal) => {
      payloadReference = input
      verificationSignal = signal
      return new Promise((resolve) => { resolveVerification = resolve })
    })
    const { wrapper, router } = await renderLogin()
    const replace = vi.spyOn(router, 'replace')
    await wrapper.get('#login-otp-tab').trigger('click')
    await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
    await wrapper.get('[data-testid="otp-send"]').trigger('click')
    await flushPromises()
    await wrapper.get('input[name="otp-code"]').setValue('123456')
    void wrapper.get('#login-otp-panel form').trigger('submit')
    await wrapper.vm.$nextTick()
    expect(payloadReference?.code).toBe('')
    expect(verificationSignal?.aborted).toBe(false)
    wrapper.unmount()
    expect(verificationSignal?.aborted).toBe(true)
    resolveVerification(session)
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not replace a newer authenticated session with a late OTP verification', async () => {
    vi.mocked(fetchAuthConfig).mockResolvedValue({
      ...config, providers: { ...config.providers, email: true },
    })
    vi.mocked(requestOTP).mockResolvedValue({
      status: 'accepted', challengeId: 'challenge-1', retryAfterSeconds: 60, message: 'generic',
    })
    let resolveVerification!: (value: typeof session) => void
    vi.mocked(verifyOTP).mockImplementation(() => new Promise((resolve) => { resolveVerification = resolve }))
    const { wrapper, router } = await renderLogin()
    await wrapper.get('#login-otp-tab').trigger('click')
    await wrapper.get('input[name="otp-target"]').setValue('creator@example.com')
    await wrapper.get('[data-testid="otp-send"]').trigger('click')
    await flushPromises()
    await wrapper.get('input[name="otp-code"]').setValue('123456')
    void wrapper.get('#login-otp-panel form').trigger('submit')
    await wrapper.vm.$nextTick()
    const newer = { ...session, user: { ...session.user, id: 'user-new' } }
    authSession.accept(newer)
    vi.mocked(authSession.accept).mockClear()
    resolveVerification(session)
    await flushPromises()
    expect(authSession.accept).not.toHaveBeenCalled()
    expect(authSession.state.value.session?.user.id).toBe('user-new')
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('persists a non-sensitive language selection and updates the page language', async () => {
    const { wrapper } = await renderLogin()
    wrapper.getComponent(NSelect).vm.$emit('update:value', 'ja')
    await wrapper.vm.$nextTick()
    expect(window.localStorage.getItem('yk-generator-language')).toBe('ja')
    expect(document.documentElement.lang).toBe('ja-JP')
  })

  it.each([
    ['zh-CN', zhCNLocale.loginWelcome],
    ['en', enLocale.loginWelcome],
    ['ja', jaLocale.loginWelcome],
  ] as const)('mounts the real %s login locale', async (locale, heading) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/login', component: LoginView }],
    })
    await router.push('/login')
    await router.isReady()
    const localizedI18n = createI18n({
      legacy: false,
      locale,
      fallbackLocale: 'zh-CN',
      messages: { 'zh-CN': zhCNLocale, en: enLocale, ja: jaLocale },
    })
    const wrapper = mount(LoginView, { attachTo: document.body, global: { plugins: [router, localizedI18n] } })
    await flushPromises()
    expect(wrapper.get('#login-heading').text()).toBe(heading)
    wrapper.unmount()
  })

  it('keeps password sign-in available when config or imagery fails', async () => {
    vi.mocked(fetchAuthConfig).mockRejectedValue(new TypeError('network'))
    const { wrapper } = await renderLogin()
    const image = wrapper.get('[data-testid="login-brand-image"]')
    await image.trigger('error')

    expect(wrapper.find('form').exists()).toBe(true)
    expect(wrapper.get('[data-testid="login-visual-fallback"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="login-image-status"]').text()).toContain('Sign-in remains available')
    expect(wrapper.get('[data-provider="google"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-provider-status="google"]').text()).toBe('Requires administrator setup')
    await wrapper.get('#login-otp-tab').trigger('click')
    expect(wrapper.get('[data-provider="email"]').text()).toContain('Requires administrator setup')
  })

  it('aborts the public config request when the standalone page unmounts', async () => {
    let configSignal: AbortSignal | undefined
    vi.mocked(fetchAuthConfig).mockImplementation((_fetcher, signal) => {
      configSignal = signal
      return new Promise(() => {})
    })
    const { wrapper } = await renderLogin()
    expect(configSignal?.aborted).toBe(false)
    wrapper.unmount()
    expect(configSignal?.aborted).toBe(true)
  })

  it.each([
    ['session_unavailable', 'Your session could not be checked. You can still sign in.'],
    ['logout_unconfirmed', 'Your previous sign-out could not be confirmed. Sign in again to continue.'],
  ])('shows a safe route-state notice for %s', async (reason, message) => {
    const { wrapper } = await renderLogin(`/login?reason=${reason}`)
    expect(wrapper.get('[data-testid="login-route-notice"]').text()).toBe(message)
  })

  it('marks the page static when reduced motion is requested', async () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })
    const { wrapper } = await renderLogin()
    expect(wrapper.get('main').classes()).toContain('auth-login--reduced-motion')
    const motionElements = wrapper.findAllComponents(motion.div)
    expect(motionElements).toHaveLength(1)
    for (const element of motionElements) {
      expect(element.props('initial')).toBe(false)
      expect(element.props('transition')).toMatchObject({ duration: 0 })
    }
    window.matchMedia = original
  })
})
