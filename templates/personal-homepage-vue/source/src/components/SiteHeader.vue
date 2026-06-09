<script setup lang="ts">
import type { Profile, ThemeMode } from '../types'

defineProps<{
  profile: Profile
  themeLabel: string
  themeMode: ThemeMode
}>()

defineEmits<{
  toggleTheme: []
}>()

const navItems = [
  { label: '首页', to: '/' },
  { label: '简历', to: '/resume' },
  { label: '项目', to: '/projects' },
  { label: '照片墙', to: '/gallery' },
  { label: '联系', to: '/#contact' },
]
</script>

<template>
  <header class="site-header">
    <RouterLink class="brand-mark" to="/" :aria-label="`${profile.name} 主页`">
      <span class="brand-dot" aria-hidden="true"></span>
      <span>{{ profile.name }}</span>
    </RouterLink>

    <nav class="site-nav" aria-label="主导航">
      <RouterLink v-for="item in navItems" :key="item.to" :to="item.to">{{ item.label }}</RouterLink>
    </nav>

    <button class="icon-button" type="button" :aria-label="themeLabel" @click="$emit('toggleTheme')">
      <span aria-hidden="true">{{ themeMode === 'light' ? '●' : '○' }}</span>
    </button>
  </header>
</template>
