<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import {
  NConfigProvider,
  NMessageProvider,
  NButton,
  NSpin,
  NDialogProvider,
  zhCN,
  enUS,
  jaJP,
  darkTheme,
  type GlobalThemeOverrides,
} from 'naive-ui'
import { usePreferredDark, usePreferredReducedMotion } from '@vueuse/core'
import { applyLook } from './appearance/preferences'
import { look, ready, bootError, recoverProject, downloadProject } from './studio'
import { signIn } from './repository'
import Workspace from './Workspace.vue'
function retry() {
  location.reload()
}

const reduced = usePreferredReducedMotion()
const systemDark = usePreferredDark()
const locale = computed(() => ({ 'zh-CN': zhCN, en: enUS, ja: jaJP })[look.value.lang])
const dark = computed(() => (look.value.mode === 'system' ? systemDark.value : look.value.mode === 'dark'))
// 先更新根节点，再读取原生控件和浮层共享的颜色。
watchEffect(
  () => {
    applyLook(look.value, reduced.value === 'reduce', dark.value)
  },
  { flush: 'sync' },
)
const overrides = computed<GlobalThemeOverrides>(() => {
  // Naive UI 会在 JS 中混色，组件主题必须传入实际色值。
  const tokens = getComputedStyle(document.documentElement)
  const color = (key: string) => tokens.getPropertyValue('--' + key).trim()
  const primary = color('accent')
  const hover = color('accent-hover') || primary
  return {
    common: {
      primaryColor: primary,
      primaryColorHover: hover,
      primaryColorPressed: hover,
      primaryColorSuppl: primary,
      fontFamily: 'var(--font)',
      borderRadius: color('radius'),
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
    Tooltip: {
      color: color('tooltip-surface'),
      textColor: color('tooltip-text'),
      boxShadow: dark.value
        ? '0 4px 14px #0004'
        : '0 3px 12px ' + primary + '20, 0 1px 3px ' + primary + '14',
    },
    Dropdown: {
      color: color('menu-surface'),
      optionColorHover: color('tooltip-surface'),
      optionTextColorHover: color('tooltip-text'),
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
  <NConfigProvider :locale="locale" :theme="dark ? darkTheme : null" :theme-overrides="overrides">
    <main v-if="!ready" class="welcome">
      <template v-if="bootError">
        <h2 role="alert">{{ $t(bootError) }}</h2>
        <NButton v-if="recoverProject" @click="downloadProject(recoverProject)">{{
          $t('downloadUnsaved')
        }}</NButton>
        <NButton type="primary" @click="retry">{{ $t('retry') }}</NButton>
        <NButton v-if="bootError === 'expired'" @click="signIn">{{ $t('login') }}</NButton>
        <a href="/projects">{{ $t('legacy') }}</a>
      </template>
      <NSpin v-else :description="$t('loading')" />
    </main>
    <NMessageProvider
      v-else
      :max="1"
      closable
      keep-alive-on-hover
      placement="bottom"
      container-class="studio-messages"
      ><NDialogProvider><Workspace /></NDialogProvider
    ></NMessageProvider>
  </NConfigProvider>
</template>
