<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import IconEye from '@arco-design/web-vue/es/icon/icon-eye'
import IconEyeInvisible from '@arco-design/web-vue/es/icon/icon-eye-invisible'
import { useI18n } from 'vue-i18n'

const emit = defineEmits<{
  submit: [payload: { contact: string; password: string }]
}>()

const { t } = useI18n()
// 本地开发预填的管理员凭证（由 seed-admin 生成，仅开发环境注入；生产构建中输入框为空）
const DEV_PREFILL_CONTACT = import.meta.env.DEV ? 'admin@example.local' : ''
const DEV_PREFILL_PASSWORD = import.meta.env.DEV ? 'YkEJS3BHaCX2j5bB#' : ''
const contact = ref(DEV_PREFILL_CONTACT)
const password = ref(DEV_PREFILL_PASSWORD)
const passwordEdited = ref(false)
const passwordVisible = ref(false)
const errorSummary = ref<HTMLElement | null>(null)
const contactInput = ref<{ focus: () => void } | null>(null)
const passwordInput = ref<{ focus: () => void } | null>(null)
const contactInvalid = ref(false)
const passwordInvalid = ref(false)
const submissionLocked = ref(false)

const props = defineProps<{
  busy: boolean
  errorMessage: string
}>()

watch(() => props.errorMessage, async (message) => {
  if (message === '') return
  // 用户手动改过密码时，失败后清空；否则恢复开发预填值，避免一次失败就丢失预填、无法重试
  password.value = passwordEdited.value ? '' : DEV_PREFILL_PASSWORD
  await nextTick()
  errorSummary.value?.focus()
})

watch(() => props.busy, (busy) => {
  if (!busy) submissionLocked.value = false
})

const validationSummary = computed(() => {
  if (contactInvalid.value && passwordInvalid.value) return t('loginValidationBothRequired')
  if (contactInvalid.value) return t('loginValidationAccountRequired')
  if (passwordInvalid.value) return t('loginValidationPasswordRequired')
  return ''
})

function submit() {
  if (props.busy || submissionLocked.value) return
  contactInvalid.value = contact.value.trim() === ''
  passwordInvalid.value = password.value === ''
  if (contactInvalid.value || passwordInvalid.value) {
    nextTick(() => (contactInvalid.value ? contactInput.value : passwordInput.value)?.focus())
    return
  }
  submissionLocked.value = true
  emit('submit', { contact: contact.value.trim(), password: password.value })
}

function clearSecret() {
  // 同上：未手动修改时恢复开发预填值，保证本地一键登录始终可用
  password.value = passwordEdited.value ? '' : DEV_PREFILL_PASSWORD
}

defineExpose({ clearSecret })
</script>

<template>
  <form
    class="auth-password-form"
    aria-labelledby="login-password-tab"
    novalidate
    @submit.prevent="submit"
  >
    <div
      v-if="errorMessage || validationSummary"
      ref="errorSummary"
      class="auth-password-form__error"
      data-testid="login-error"
      role="alert"
      aria-live="assertive"
      tabindex="-1"
    >
      {{ errorMessage || validationSummary }}
    </div>

    <div class="auth-password-form__field">
      <label class="auth-password-form__label" for="login-contact">{{ t('loginAccountLabel') }}</label>
      <NInput
        ref="contactInput"
        class="auth-password-form__input"
        v-model:value="contact"
        size="large"
        :theme-overrides="{ heightLarge: '44px' }"
        :status="contactInvalid ? 'error' : undefined"
        :disabled="busy"
        :placeholder="t('loginAccountPlaceholder')"
        :input-props="{
          class: 'auth-login__native-input',
          id: 'login-contact',
          name: 'contact',
          autocomplete: 'username',
          autocapitalize: 'none',
          spellcheck: 'false',
          required: true,
          'aria-invalid': contactInvalid ? 'true' : 'false',
          'aria-describedby': contactInvalid ? 'login-contact-error' : undefined,
        }"
        @update:value="contactInvalid = contactInvalid && !$event.trim()"
      />
      <p v-if="contactInvalid" id="login-contact-error" class="auth-password-form__field-error">
        {{ t('loginValidationAccountRequired') }}
      </p>
    </div>

    <div class="auth-password-form__field">
      <div class="auth-password-form__label-row">
        <label class="auth-password-form__label" for="login-password">{{ t('password') }}</label>
        <span class="auth-password-form__recovery-note">{{ t('loginForgotPasswordPending') }}</span>
      </div>
      <NInput
        ref="passwordInput"
        class="auth-password-form__input"
        v-model:value="password"
        size="large"
        :theme-overrides="{ heightLarge: '44px' }"
        :status="passwordInvalid ? 'error' : undefined"
        :type="passwordVisible ? 'text' : 'password'"
        :disabled="busy"
        :placeholder="t('loginPasswordPlaceholder')"
        :input-props="{
          class: 'auth-login__native-input',
          id: 'login-password',
          name: 'password',
          autocomplete: 'current-password',
          required: true,
          'aria-invalid': passwordInvalid ? 'true' : 'false',
          'aria-describedby': passwordInvalid ? 'login-password-error' : undefined,
        }"
        @update:value="passwordInvalid = false; passwordEdited = true"
      >
        <template #suffix>
          <NButton
            class="auth-password-form__visibility"
            data-testid="password-visibility"
            text
            attr-type="button"
            :disabled="busy"
            :aria-label="passwordVisible ? t('loginHidePassword') : t('loginShowPassword')"
            :title="passwordVisible ? t('loginHidePassword') : t('loginShowPassword')"
            @click="passwordVisible = !passwordVisible"
          >
            <component :is="passwordVisible ? IconEyeInvisible : IconEye" width="20" height="20" aria-hidden="true" />
          </NButton>
        </template>
      </NInput>
      <p v-if="passwordInvalid" id="login-password-error" class="auth-password-form__field-error">
        {{ t('loginValidationPasswordRequired') }}
      </p>
    </div>

    <NButton
      class="auth-login__submit"
      data-testid="login-submit"
      type="primary"
      attr-type="submit"
      size="large"
      block
      :loading="busy"
      :disabled="busy"
    >
      {{ busy ? t('loginSubmitting') : t('loginSubmit') }}
    </NButton>
  </form>
</template>
