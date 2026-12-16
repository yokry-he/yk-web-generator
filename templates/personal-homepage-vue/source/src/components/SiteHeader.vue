<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SiteThemeSelect from './SiteThemeSelect.vue'
import type { Profile, ThemeMode } from '../types'

defineProps<{
  profile: Profile
  themeLabel: string
  themeMode: ThemeMode
}>()

defineEmits<{
  toggleTheme: []
}>()

const route = useRoute()
const menuOpen = ref(false)
const menuButton = ref<HTMLButtonElement | null>(null)
watch(() => route.fullPath, () => { menuOpen.value = false })
function closeMenu() {
  if (!menuOpen.value) return
  menuOpen.value = false
  void nextTick(() => menuButton.value?.focus())
}
const navItems = [
  { label: '首页', to: '/' },
  { label: '简历', to: '/resume' },
  { label: '项目', to: '/projects' },
  { label: '视觉手记', to: '/gallery' },
  { label: '联系', to: '/#contact' },
]
</script>

<template>
  <header class="site-header" @keydown.esc="closeMenu">
    <RouterLink class="brand-mark" to="/" :aria-label="`${profile.name} 主页`">
      <span class="brand-dot" aria-hidden="true"></span>
      <span>{{ profile.name }}</span>
    </RouterLink>

    <button ref="menuButton" class="portfolio-menu-toggle" aria-controls="portfolio-nav" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">{{ menuOpen ? '关闭菜单' : '菜单' }}</button>
    <nav id="portfolio-nav" class="site-nav" aria-label="主导航" :class="{ 'is-open': menuOpen }">
      <RouterLink v-for="item in navItems" :key="item.to" :to="item.to" :class="{ current: route.fullPath === item.to }" @click="menuOpen = false">{{ item.label }}</RouterLink>
    </nav>
    <SiteThemeSelect />

    <button class="icon-button" type="button" :aria-label="themeLabel" @click="$emit('toggleTheme')">
      <span aria-hidden="true">{{ themeMode === 'light' ? '●' : '○' }}</span>
    </button>
  </header>
</template>
