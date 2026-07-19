<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { useI18n } from 'vue-i18n'

const emit = defineEmits<{
  submit: [payload: { contact: string; password: string }]
}>()

const { t } = useI18n()
const contact = ref('admin@example.local')
const password = ref('YkEJS3BHaCX2j5bB#')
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
  password.value = ''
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
  password.value = ''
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
        :disabled="busy"
        :placeholder="t('loginAccountPlaceholder')"
        :input-props="{
          id: 'login-contact',
          name: 'contact',
          autocomplete: 'username',
          autocapitalize: 'none',
          spellcheck: 'false',
          required: true,
          'aria-invalid': contactInvalid ? 'true' : 'false',
          'aria-describedby': contactInvalid ? 'login-contact-error' : undefined,
        }"
        @update:value="contactInvalid = false"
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
        :type="passwordVisible ? 'text' : 'password'"
        :disabled="busy"
        :placeholder="t('loginPasswordPlaceholder')"
        :input-props="{
          id: 'login-password',
          name: 'password',
          autocomplete: 'current-password',
          required: true,
          'aria-invalid': passwordInvalid ? 'true' : 'false',
          'aria-describedby': passwordInvalid ? 'login-password-error' : undefined,
        }"
        @update:value="passwordInvalid = false"
      >
        <template #suffix>
          <NButton
            class="auth-password-form__visibility"
            data-testid="password-visibility"
            text
            attr-type="button"
            :disabled="busy"
            :aria-label="passwordVisible ? t('loginHidePassword') : t('loginShowPassword')"
            @click="passwordVisible = !passwordVisible"
          >
            {{ passwordVisible ? t('loginHidePassword') : t('loginShowPassword') }}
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
