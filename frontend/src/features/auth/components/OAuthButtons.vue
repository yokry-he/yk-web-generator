<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  googleConfigured: boolean
  githubConfigured: boolean
}>()

const { t } = useI18n()
const providerStatus = computed(() => ({
  google: props.googleConfigured ? t('loginProviderPending') : t('loginProviderNeedsAdmin'),
  github: props.githubConfigured ? t('loginProviderPending') : t('loginProviderNeedsAdmin'),
}))
</script>

<template>
  <section class="auth-oauth" aria-labelledby="login-oauth-heading">
    <div class="auth-oauth__divider">
      <span id="login-oauth-heading" class="auth-oauth__divider-label">{{ t('loginOtherMethods') }}</span>
    </div>
    <div class="auth-oauth__actions">
      <div v-for="provider in ['google', 'github'] as const" :key="provider" class="auth-oauth__provider">
        <NButton
          class="auth-oauth__button"
          :data-provider="provider"
          size="large"
          block
          disabled
          :aria-describedby="`login-${provider}-status`"
        >
          {{ provider === 'google' ? t('loginGoogle') : t('loginGithub') }}
        </NButton>
        <p :id="`login-${provider}-status`" class="auth-oauth__status" :data-provider-status="provider">
          {{ providerStatus[provider] }}
        </p>
      </div>
    </div>
  </section>
</template>
