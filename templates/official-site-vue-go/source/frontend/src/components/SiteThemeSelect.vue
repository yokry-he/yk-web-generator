<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import { themes, values } from '../settings'

const storageKey = 'site-theme:' + values['brand.name']
const selected = ref(themes[0]?.id ?? '')
try {
  const saved = localStorage.getItem(storageKey)
  if (themes.some(theme => theme.id === saved)) selected.value = saved!
} catch { /* Storage may be unavailable in a preview. */ }

watchEffect(() => {
  for (const theme of themes) document.documentElement.classList.toggle('theme-' + theme.id, theme.id === selected.value)
  try { localStorage.setItem(storageKey, selected.value) } catch { /* Keep the in-memory choice. */ }
})
</script>

<template>
  <select v-if="themes.length > 1" v-model="selected" aria-label="配色主题" class="site-theme-select">
    <option v-for="theme in themes" :key="theme.id" :value="theme.id">{{ theme.label }}</option>
  </select>
</template>

<style scoped>
.site-theme-select { max-width: 10rem; padding: .4rem; border: 1px solid var(--line); border-radius: .5rem; color: var(--ink); background: var(--surface); }
</style>
