<script setup lang="ts">
import { computed, ref } from 'vue'
import { useElementSize, useMediaQuery } from '@vueuse/core'
import { NButton, NConfigProvider, NInput, NRadioButton, NRadioGroup, darkTheme } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { loginThemeCopy, loginThemeOverrides, loginThemeStyle, type BuiltInLoginVisual } from '../brandAssets'
import '../styles/login.css'

const props = defineProps<{ visual: BuiltInLoginVisual }>()
const { t, locale } = useI18n()
const narrow = useMediaQuery('(max-width: 620px)')
const device = ref<'desktop' | 'phone'>(narrow.value ? 'phone' : 'desktop')
const state = ref<'normal' | 'focus' | 'error'>('normal')
const viewport = ref<HTMLElement | null>(null)
const { width } = useElementSize(viewport)
const canvasWidth = computed(() => device.value === 'phone' ? 390 : 1080)
const scale = computed(() => width.value > 0 ? width.value / canvasWidth.value : 1)
const states = ['normal', 'focus', 'error'] as const
const devices = ['desktop', 'phone'] as const
const theme = computed(() => loginThemeOverrides(props.visual))
</script>

<template>
  <section class="login-preview" :aria-label="t('loginAppearance.preview')">
    <header class="login-preview__toolbar">
      <h3 class="login-preview__label">{{ t('loginAppearance.preview') }}</h3>
      <NRadioGroup v-model:value="device" role="radiogroup" name="appearance-device" size="small" :aria-label="t('loginAppearance.device')">
        <NRadioButton v-for="option in devices" :key="option" :value="option">{{ t(`loginAppearance.${option}`) }}</NRadioButton>
      </NRadioGroup>
      <NRadioGroup v-model:value="state" role="radiogroup" name="appearance-state" size="small" :aria-label="t('loginAppearance.formState')">
        <NRadioButton v-for="option in states" :key="option" :value="option">{{ t(`loginAppearance.${option}`) }}</NRadioButton>
      </NRadioGroup>
    </header>
    <div class="login-preview__workspace">
      <div ref="viewport" :data-device="device" class="login-preview__viewport"
        role="img" :aria-label="t('loginAppearance.previewLabel', { name: loginThemeCopy(visual, locale).name, device: t(`loginAppearance.${device}`), state: t(`loginAppearance.${state}`) })">
        <!-- 预览使用静态示例值并隔离焦点；切换字段状态不会发起认证或触发密码管理器。 -->
        <div class="auth-login login-preview__page" inert :data-theme="visual.mode" :data-state="state"
          :style="[loginThemeStyle(visual), { width: canvasWidth + 'px', zoom: scale }]">
          <NConfigProvider abstract preflight-style-disabled :theme-overrides="null" :theme="null">
          <NConfigProvider abstract preflight-style-disabled :theme="visual.mode === 'dark' ? darkTheme : null" :theme-overrides="theme">
            <picture class="auth-brand-visual__media">
              <source :srcset="visual.sources.webp" :sizes="device === 'phone' ? '390px' : '80vw'" type="image/webp">
              <img class="auth-brand-visual__image" :src="visual.fallback" :srcset="visual.sources.jpeg" :sizes="device === 'phone' ? '390px' : '80vw'"
                :style="{ objectPosition: `${visual.focus.x * 100}% ${visual.focus.y * 100}%` }" alt="">
            </picture>
            <div class="auth-login__form-inner login-preview__card">
              <header class="auth-login__header">
                <div class="auth-login__brand"><span class="auth-login__brand-mark">YK</span><span class="auth-login__brand-name">{{ t('loginProductName') }}</span></div>
                <h4 class="auth-login__title login-preview__title">{{ t('loginWelcome') }}</h4>
                <p class="auth-login__subtitle">{{ t('loginSubtitle') }}</p>
              </header>
              <div class="auth-password-form">
                <div v-if="state === 'error'" class="auth-password-form__error">{{ t('loginErrorInvalidCredentials') }}</div>
                <div class="auth-password-form__field">
                  <span class="auth-password-form__label">{{ t('loginAccountLabel') }}</span>
                  <NInput class="auth-password-form__input login-preview__input" :class="{ 'login-preview__input--focus': state === 'focus' }"
                    :status="state === 'error' ? 'error' : undefined" size="large" readonly value="creator@example.org"
                    :input-props="{ tabindex: -1, class: 'auth-login__native-input', 'aria-label': t('loginAccountLabel') }" />
                </div>
                <div class="auth-password-form__field">
                  <span class="auth-password-form__label">{{ t('password') }}</span>
                  <NInput class="auth-password-form__input" size="large" readonly value="••••••••"
                    :input-props="{ tabindex: -1, class: 'auth-login__native-input', 'aria-label': t('password') }" />
                </div>
                <NButton class="auth-login__submit" type="primary" block size="large" tabindex="-1">{{ t('loginSubmit') }}</NButton>
              </div>
            </div>
          </NConfigProvider>
          </NConfigProvider>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.login-preview { min-width: 0; border: 1px solid var(--line); border-radius: var(--wb-radius, 8px); overflow: hidden; }
.login-preview__toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 14px; }
.login-preview__label { margin: 0 auto 0 0; font-size: .95rem; }
.login-preview__workspace { padding: 12px; background: var(--surface-2); }
.login-preview__viewport { overflow: hidden; margin-inline: auto; max-width: 960px; border: 1px solid var(--line); border-radius: 6px; }
.login-preview__viewport[data-device="phone"] { max-width: 310px; }
.login-preview__page {
  isolation: isolate; position: relative; display: flex; align-items: center; justify-content: flex-end;
  box-sizing: border-box; min-height: 540px; padding: 30px 46px;
}
.login-preview__card { width: 440px; }
.login-preview__title { margin: 16px 0 0; }
.login-preview__input--focus { outline: 1px solid var(--auth-focus); outline-offset: -1px; box-shadow: 0 0 0 2px var(--auth-focus); }
.login-preview__viewport[data-device="phone"] .login-preview__page { min-height: 540px; justify-content: center; padding: 30px 18px; }
.login-preview__viewport[data-device="phone"] .login-preview__card { width: 100%; padding: 22px 16px; }
.login-preview__viewport[data-device="phone"] .login-preview__title { font-size: 28px; }
</style>
