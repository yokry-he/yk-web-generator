<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

interface NavigationItem { label: string; to: string }
const props = withDefaults(defineProps<{ brand?: string; navItems?: NavigationItem[] }>(), { brand: '', navItems: () => [] })
const hasContent = computed(() => props.brand.trim() !== '' || props.navItems.length > 0)
const navigation = computed(() => props.navItems.map((item) => ({
  ...item,
  to: item.to.startsWith('/') && !item.to.startsWith('//') ? item.to : '/',
})))
</script>

<template>
  <header class="personal-site-header" data-core-component="site-header" data-static-fallback>
    <template v-if="hasContent">
      <RouterLink class="personal-site-header__brand" to="/">{{ brand }}</RouterLink>
      <nav class="personal-site-header__nav" aria-label="Primary navigation">
        <RouterLink v-for="item in navigation" :key="`${item.label}:${item.to}`" class="personal-site-header__link" :to="item.to">
          {{ item.label }}
        </RouterLink>
      </nav>
    </template>
    <p v-else class="personal-site-header__empty" data-empty-state>Add a brand name or navigation link.</p>
  </header>
</template>

<style scoped>
.personal-site-header { display: flex; align-items: center; justify-content: space-between; gap: var(--personal-space-md, 1rem); padding-block: var(--personal-space-md, 1rem); border-bottom: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); color: var(--personal-color-text, #17191f); }
.personal-site-header__brand { flex: 0 0 auto; color: inherit; font-family: var(--personal-font-display, sans-serif); font-size: 1.05rem; font-weight: 700; text-decoration: none; }
.personal-site-header__nav { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: clamp(.75rem, 2vw, 1.5rem); }
.personal-site-header__link { color: var(--personal-color-muted, #5f6570); text-decoration: none; text-underline-offset: .3em; }
.personal-site-header__link:hover { color: var(--personal-color-text, #17191f); text-decoration: underline; }
.personal-site-header__brand:focus-visible, .personal-site-header__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.personal-site-header__empty { margin: 0; color: var(--personal-color-muted, #5f6570); }
.personal-site-header__brand, .personal-site-header__link, .personal-site-header__empty { overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .personal-site-header { align-items: flex-start; flex-direction: column; } .personal-site-header__nav { justify-content: flex-start; } }
</style>
