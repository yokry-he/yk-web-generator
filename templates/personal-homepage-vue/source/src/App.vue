<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import SiteFooter from './components/SiteFooter.vue'
import SiteHeader from './components/SiteHeader.vue'
import { profile } from './data/profileContent'

type ThemeMode = 'light' | 'dark'
const themeStorageKey = 'personal-homepage-theme-v2'

const themeMode = ref<ThemeMode>('light')
const themeLabel = computed(() => (themeMode.value === 'light' ? '切换到暗色' : '切换到亮色'))

function applyTheme(mode: ThemeMode) {
  themeMode.value = mode
  document.documentElement.dataset.theme = mode
}

function toggleTheme() {
  const nextTheme = themeMode.value === 'light' ? 'dark' : 'light'
  applyTheme(nextTheme)
  window.localStorage.setItem(themeStorageKey, nextTheme)
}

onMounted(() => {
  const savedTheme = window.localStorage.getItem(themeStorageKey) as ThemeMode | null
  applyTheme(savedTheme ?? 'light')
})
</script>

<template>
  <a class="skip-link" href="#main">跳到主要内容</a>
  <SiteHeader
    :profile="profile"
    :theme-label="themeLabel"
    :theme-mode="themeMode"
    @toggle-theme="toggleTheme"
  />

  <main id="main">
    <RouterView />
  </main>

  <SiteFooter :profile="profile" />
</template>
