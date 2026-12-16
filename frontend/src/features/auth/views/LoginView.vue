<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { motion, useReducedMotion } from 'motion-v'
import { NButton, NConfigProvider, NSelect, darkTheme } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { AuthApiError, fetchAuthConfig, passwordLogin, requestOTP, verifyOTP } from '../api'
import OAuthButtons from '../components/OAuthButtons.vue'
import OTPLoginForm from '../components/OTPLoginForm.vue'
import PasswordLoginForm from '../components/PasswordLoginForm.vue'
import { readLoginAppearance, defaultLoginAppearance, type LoginAppearance } from '../appearancePublication'
import { builtInLoginVisuals, defaultLoginVisual, loginThemeStyle, loginThemeOverrides, type LoginVisualID } from '../brandAssets'
import LoginBrandVisual from '../components/LoginBrandVisual.vue'
import { resolveSafeRedirect } from '../redirect'
import { authSession, DEFAULT_AUTH_TIMEOUT_MS, validateAuthTimeout } from '../session'
import type { OTPRequestInput, OTPVerifyInput, PasswordLoginInput, PublicAuthConfig } from '../types'
import { isLanguageId, languages, setI18nLanguage, type LanguageId } from '../../../i18n'
import '../styles/login.css'

type LoginMode = 'password' | 'otp'

const props = withDefaults(defineProps<{ loginTimeoutMs?: number }>(), { loginTimeoutMs: DEFAULT_AUTH_TIMEOUT_MS })

const { t, locale: i18nLocale } = useI18n()
const route = useRoute()
const router = useRouter()
const reducedMotion = useReducedMotion()
const publication = ref<LoginAppearance | null>(null)
const catalog = new Map(builtInLoginVisuals.map(theme => [theme.id, theme]))
const selectedID = ref<LoginVisualID>(defaultLoginVisual)
const visual = computed(() => catalog.get(selectedID.value)!)
const enabledVisuals = computed(() => (publication.value?.enabledIds ?? []).map(id => catalog.get(id)!))
const transparencyOverride = ref<number>()
const glassTransparency = computed({
  get: () => transparencyOverride.value ?? visual.value.tokens.glassTransparency,
  set: (value: number) => { transparencyOverride.value = value },
})
const loginMode = ref<LoginMode>('password')
const passwordBusy = ref(false)
const otpRequestBusy = ref(false)
const otpVerifyBusy = ref(false)
const busy = computed(() => passwordBusy.value || otpRequestBusy.value || otpVerifyBusy.value)
const errorCode = ref('')
const form = ref<InstanceType<typeof PasswordLoginForm> | null>(null)
const otpForm = ref<InstanceType<typeof OTPLoginForm> | null>(null)
const authConfig = ref<PublicAuthConfig | null>(null)
const configController = new AbortController()
let loginController: AbortController | null = null
let otpRequestController: AbortController | null = null
let loginTimer: ReturnType<typeof setTimeout> | undefined
let otpRequestTimer: ReturnType<typeof setTimeout> | undefined
let attempt = 0
let otpRequestAttempt = 0
let mounted = true
const languageOptions = languages.map((language) => ({ label: language.nativeName, value: language.id }))
const activeLanguage = computed(() => i18nLocale.value as LanguageId)

const errorMessage = computed(() => {
  switch (errorCode.value) {
    case 'invalid_credentials': return t('loginErrorInvalidCredentials')
    case 'rate_limited': return t('loginErrorRateLimited')
    case 'csrf_rejected': return t('loginErrorCsrf')
    case 'otp_invalid': return t('loginErrorOtpInvalid')
    case 'otp_expired': return t('loginErrorOtpExpired')
    case 'otp_consumed': return t('loginErrorOtpConsumed')
    case 'otp_attempts_exhausted': return t('loginErrorOtpAttemptsExhausted')
    case 'provider_unavailable': return t('loginErrorProviderUnavailable')
    case 'authentication_failed':
    case 'invalid_session_response':
    case 'invalid_error_response':
    case 'network_error': return t('loginErrorGeneric')
    default: return errorCode.value === '' ? '' : t('loginErrorGeneric')
  }
})

// reason 提示只展示一次：捕获后从 URL 剥掉，避免刷新页面时陈旧错误反复出现
const routeReason = ref('')
const routeNotice = computed(() => {
  if (routeReason.value === 'session_unavailable') return t('loginSessionUnavailable')
  if (routeReason.value === 'logout_unconfirmed') return t('loginLogoutUnconfirmed')
  return ''
})

// 外观读取独立于认证，配置加载期间即可填写表单。
onMounted(async () => {
  let appearance: LoginAppearance
  try {
    appearance = await readLoginAppearance(configController.signal)
  } catch {
    appearance = defaultLoginAppearance()
  }
  if (!mounted) return
  selectedID.value = appearance.defaultId
  publication.value = appearance
})

onMounted(async () => {
  const initialReason = route.query.reason
  if (typeof initialReason === 'string' && initialReason !== '') {
    routeReason.value = initialReason
    const query = { ...route.query }
    delete query.reason
    void router.replace({ query })
  }
  try {
    authConfig.value = await fetchAuthConfig(undefined, configController.signal)
  } catch {
    authConfig.value = null
  }
})

onBeforeUnmount(() => {
  mounted = false
  attempt += 1
  configController.abort()
  loginController?.abort()
  otpRequestController?.abort()
  if (loginTimer !== undefined) clearTimeout(loginTimer)
  if (otpRequestTimer !== undefined) clearTimeout(otpRequestTimer)
})

function selectMode(mode: LoginMode) {
  if (busy.value || loginMode.value === mode) return
  loginMode.value = mode
  errorCode.value = ''
  form.value?.clearSecret()
  otpForm.value?.invalidateChallenge()
}

async function moveMode(event: KeyboardEvent, mode: LoginMode) {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  selectMode(mode)
  await nextTick()
  document.getElementById(`login-${mode}-tab`)?.focus()
}

async function submitPassword(input: PasswordLoginInput) {
  if (busy.value) return
  const capturedAuthState = authSession.state.value
  if (capturedAuthState.status !== 'anonymous' && capturedAuthState.status !== 'unknown') return
  const timeoutMs = validateAuthTimeout(props.loginTimeoutMs)
  const thisAttempt = ++attempt
  const controller = new AbortController()
  loginController?.abort()
  loginController = controller
  passwordBusy.value = true
  errorCode.value = ''
  let request: Promise<Awaited<ReturnType<typeof passwordLogin>>>
  try {
    request = passwordLogin(input, undefined, controller.signal)
  } catch (error) {
    request = Promise.reject(error)
  }
  input.password = ''
  form.value?.clearSecret()
  const timeout = new Promise<never>((_resolve, reject) => {
    loginTimer = setTimeout(() => {
      controller.abort()
      reject(new AuthApiError(0, 'network_error', 'Authentication request timed out.'))
    }, timeoutMs)
  })
  try {
    const response = await Promise.race([request, timeout])
    if (!mounted || attempt !== thisAttempt || authSession.state.value !== capturedAuthState) return
    authSession.accept(response)
    await router.replace(resolveSafeRedirect(route.query.redirect))
  } catch (error: unknown) {
    if (!mounted || attempt !== thisAttempt) return
    errorCode.value = error instanceof AuthApiError ? error.code : 'network_error'
    await nextTick()
  } finally {
    if (loginTimer !== undefined) {
      clearTimeout(loginTimer)
      loginTimer = undefined
    }
    if (attempt === thisAttempt) {
      loginController = null
      if (mounted) passwordBusy.value = false
    }
  }
}

async function requestVerificationCode(input: OTPRequestInput) {
  if (busy.value) return
  const timeoutMs = validateAuthTimeout(props.loginTimeoutMs)
  const thisAttempt = ++otpRequestAttempt
  const controller = new AbortController()
  otpRequestController?.abort()
  otpRequestController = controller
  otpRequestBusy.value = true
  errorCode.value = ''
  let request: Promise<Awaited<ReturnType<typeof requestOTP>>>
  try {
    request = requestOTP(input, undefined, controller.signal)
  } catch (error) {
    request = Promise.reject(error)
  }
  const timeout = new Promise<never>((_resolve, reject) => {
    otpRequestTimer = setTimeout(() => {
      controller.abort()
      reject(new AuthApiError(0, 'network_error', 'Verification request timed out.'))
    }, timeoutMs)
  })
  try {
    const response = await Promise.race([request, timeout])
    if (!mounted || otpRequestAttempt !== thisAttempt || loginMode.value !== 'otp') return
    otpForm.value?.acceptChallenge(response)
  } catch (error: unknown) {
    if (!mounted || otpRequestAttempt !== thisAttempt) return
    otpForm.value?.clearSecret()
    errorCode.value = error instanceof AuthApiError ? error.code : 'network_error'
    await nextTick()
  } finally {
    if (otpRequestTimer !== undefined) {
      clearTimeout(otpRequestTimer)
      otpRequestTimer = undefined
    }
    if (otpRequestAttempt === thisAttempt) {
      otpRequestController = null
      if (mounted) otpRequestBusy.value = false
    }
  }
}

async function submitVerificationCode(input: OTPVerifyInput) {
  if (busy.value) return
  const capturedAuthState = authSession.state.value
  if (capturedAuthState.status !== 'anonymous' && capturedAuthState.status !== 'unknown') return
  const timeoutMs = validateAuthTimeout(props.loginTimeoutMs)
  const thisAttempt = ++attempt
  const controller = new AbortController()
  loginController?.abort()
  loginController = controller
  otpVerifyBusy.value = true
  errorCode.value = ''
  let request: Promise<Awaited<ReturnType<typeof verifyOTP>>>
  try {
    request = verifyOTP(input, undefined, controller.signal)
  } catch (error) {
    request = Promise.reject(error)
  }
  input.code = ''
  otpForm.value?.clearSecret()
  const timeout = new Promise<never>((_resolve, reject) => {
    loginTimer = setTimeout(() => {
      controller.abort()
      reject(new AuthApiError(0, 'network_error', 'Verification request timed out.'))
    }, timeoutMs)
  })
  try {
    const response = await Promise.race([request, timeout])
    if (!mounted || attempt !== thisAttempt || authSession.state.value !== capturedAuthState) return
    authSession.accept(response)
    await router.replace(resolveSafeRedirect(route.query.redirect))
  } catch (error: unknown) {
    if (!mounted || attempt !== thisAttempt) return
    const code = error instanceof AuthApiError ? error.code : 'network_error'
    if (['otp_expired', 'otp_consumed', 'otp_attempts_exhausted'].includes(code)) {
      otpForm.value?.invalidateChallenge()
    } else {
      otpForm.value?.clearSecret()
    }
    errorCode.value = code
    await nextTick()
  } finally {
    if (loginTimer !== undefined) {
      clearTimeout(loginTimer)
      loginTimer = undefined
    }
    if (attempt === thisAttempt) {
      loginController = null
      if (mounted) otpVerifyBusy.value = false
    }
  }
}

function selectLanguage(language: LanguageId) {
  if (!isLanguageId(language)) return
  i18nLocale.value = language
  setI18nLanguage(language, { persist: true })
}
</script>

<template>
  <main
    class="auth-login"
    :class="{ 'auth-login--reduced-motion': reducedMotion }"
    :style="loginThemeStyle(visual)"
    :data-theme="visual.mode"
  >
    <NConfigProvider abstract preflight-style-disabled :theme="visual.mode === 'dark' ? darkTheme : null" :theme-overrides="loginThemeOverrides(visual)">
    <div class="auth-login__layout" data-testid="login-layout">
      <section class="auth-login__form-panel" data-testid="login-form-panel" aria-labelledby="login-heading">
        <motion.div
          class="auth-login__form-inner"
          :style="{ '--auth-fill': (100 - glassTransparency) + '%' }"
          :initial="reducedMotion ? false : { opacity: 0, y: 8 }"
          :animate="{ opacity: 1, y: 0 }"
          :transition="reducedMotion ? { duration: 0 } : { duration: 0.28, ease: [0.16, 1, 0.3, 1] }"
        >
          <header class="auth-login__header">
            <div class="auth-login__topline">
              <div class="auth-login__brand" :aria-label="t('loginBrandAlt')">
                <span class="auth-login__brand-mark" aria-hidden="true">YK</span>
                <span class="auth-login__brand-name">{{ t('loginProductName') }}</span>
              </div>
              <NSelect
                class="auth-login__language"
                data-testid="login-language"
                size="small"
                :value="activeLanguage"
                :options="languageOptions"
                :aria-label="t('loginLanguageLabel')"
                @update:value="selectLanguage"
              />
            </div>
            <h1 id="login-heading" class="auth-login__title">{{ t('loginWelcome') }}</h1>
            <p class="auth-login__subtitle">{{ t('loginSubtitle') }}</p>
          </header>

          <div
            v-if="routeNotice"
            class="auth-login__route-notice"
            data-testid="login-route-notice"
            role="status"
          >
            {{ routeNotice }}
          </div>

          <div class="auth-login__tabs" role="tablist" :aria-label="t('loginMethodLabel')">
            <NButton
              id="login-password-tab"
              class="auth-login__tab"
              :class="{ 'auth-login__tab--active': loginMode === 'password' }"
              role="tab"
              attr-type="button"
              :bordered="false"
              :aria-selected="loginMode === 'password'"
              aria-controls="login-password-panel"
              :tabindex="loginMode === 'password' ? 0 : -1"
              @click="selectMode('password')"
              @keydown="moveMode($event, 'otp')"
            >
              {{ t('loginPasswordTab') }}
            </NButton>
            <NButton
              id="login-otp-tab"
              class="auth-login__tab"
              :class="{ 'auth-login__tab--active': loginMode === 'otp' }"
              role="tab"
              attr-type="button"
              :bordered="false"
              :aria-selected="loginMode === 'otp'"
              aria-controls="login-otp-panel"
              :tabindex="loginMode === 'otp' ? 0 : -1"
              @click="selectMode('otp')"
              @keydown="moveMode($event, 'password')"
            >
              {{ t('loginOtpTab') }}
            </NButton>
          </div>

          <section
            v-show="loginMode === 'password'"
            id="login-password-panel"
            class="auth-login__tab-panel"
            role="tabpanel"
            aria-labelledby="login-password-tab"
          >
            <PasswordLoginForm
              ref="form"
              :busy="passwordBusy"
              :error-message="loginMode === 'password' ? errorMessage : ''"
              @submit="submitPassword"
            />
          </section>

          <section
            v-show="loginMode === 'otp'"
            id="login-otp-panel"
            class="auth-login__otp-panel"
            role="tabpanel"
            aria-labelledby="login-otp-tab"
          >
            <OTPLoginForm
              ref="otpForm"
              :email-enabled="authConfig?.providers.email ?? false"
              :sms-enabled="authConfig?.providers.sms ?? false"
              :request-busy="otpRequestBusy"
              :verify-busy="otpVerifyBusy"
              :error-message="loginMode === 'otp' ? errorMessage : ''"
              @request="requestVerificationCode"
              @verify="submitVerificationCode"
            />
          </section>

          <p class="auth-login__account-note">{{ t('loginFirstVerificationNotice') }}</p>

          <OAuthButtons
            :google-configured="authConfig?.providers.google ?? false"
            :github-configured="authConfig?.providers.github ?? false"
          />

          <footer class="auth-login__legal">
            <p class="auth-login__legal-line">{{ t('loginLegalNotice') }}</p>
          </footer>
        </motion.div>
      </section>

      <LoginBrandVisual v-if="publication" :visuals="enabledVisuals" :initial-id="publication.defaultId" v-model:transparency="glassTransparency" :reduced-motion="reducedMotion" :selected="visual" @select="selectedID = $event" />
    </div>
    </NConfigProvider>
  </main>
</template>
