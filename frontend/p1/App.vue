<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import {
  NConfigProvider,
  NMessageProvider,
  NButton,
  NSpin,
  NDialogProvider,
  zhCN,
  darkTheme,
  type GlobalThemeOverrides,
} from 'naive-ui'
import { usePreferredReducedMotion } from '@vueuse/core'
import { look, palettes, ready, bootError, recoverProject, downloadProject } from './studio'
import { signIn } from './repository'
import Workspace from './Workspace.vue'
function retry() {
  location.reload()
}

const reduced = usePreferredReducedMotion()
watchEffect(
  () => {
    const root = document.documentElement
    root.dataset.theme = look.value.style
    root.dataset.density = look.value.density
    root.dataset.motion = reduced.value === 'reduce' ? 'reduce' : look.value.motion
    root.style.setProperty('--accent', palettes[look.value.style])
  },
  { flush: 'sync' },
)
const dark = computed(() => look.value.style === 'ink')
const overrides = computed<GlobalThemeOverrides>(() => {
  const primary = palettes[look.value.style]
  // Naive UI 会在 JS 中混色，组件主题必须传入实际色值。
  const tokens = getComputedStyle(document.documentElement)
  const color = (key: string) => tokens.getPropertyValue('--' + key).trim()
  const hover = { paper: '#254bd1', mint: '#005d4e', coral: '#9e352b', ink: '#aec8ff' }[look.value.style]
  return {
    common: {
      primaryColor: primary,
      primaryColorHover: hover,
      primaryColorPressed: hover,
      primaryColorSuppl: primary,
      fontFamily: 'var(--font)',
      borderRadius: '8px',
      textColorBase: color('ink'),
      textColor1: color('ink'),
      textColor2: color('body'),
      textColor3: color('hint'),
      placeholderColor: color('hint'),
      borderColor: color('line'),
      cardColor: color('surface'),
      popoverColor: color('surface'),
      bodyColor: color('surface'),
    },
    Button: {
      fontWeight: 500,
      heightMedium: '36px',
      heightLarge: '40px',
      fontSizeLarge: '14px',
      textColorPrimary: dark.value ? '#111c30' : '#ffffff',
    },
    DataTable: {
      thColor: color('subtle'),
      thTextColor: color('muted'),
      thFontWeight: '500',
      fontSizeMedium: '14px',
      tdColor: color('surface'),
      tdColorHover: color('subtle'),
      borderColor: color('line'),
      tdPaddingMedium: look.value.density === 'compact' ? '6px 14px' : '12px 14px',
      thPaddingMedium: '10px 14px',
    },
  }
})
</script>
<template>
  <NConfigProvider :locale="zhCN" :theme="dark ? darkTheme : null" :theme-overrides="overrides">
    <main v-if="!ready" class="welcome">
      <template v-if="bootError">
        <h2 role="alert">{{ $t(bootError) }}</h2>
        <NButton v-if="recoverProject" @click="downloadProject(recoverProject)">下载未保存的副本</NButton>
        <NButton type="primary" @click="retry">{{ $t('retry') }}</NButton>
        <NButton v-if="bootError === 'expired'" @click="signIn">{{ $t('login') }}</NButton>
        <a href="/projects">{{ $t('legacy') }}</a>
      </template>
      <NSpin v-else :description="$t('loading')" />
    </main>
    <NMessageProvider v-else :max="1" placement="bottom" container-class="studio-messages"
      ><NDialogProvider><Workspace /></NDialogProvider
    ></NMessageProvider>
  </NConfigProvider>
</template>
