<script setup lang="ts">
import type { NavItem } from '../data/siteContent.ts'

defineProps<{
  items: NavItem[]
}>()
</script>

<template>
  <nav class="section-nav" aria-label="页面内导航">
    <span class="section-nav-trigger" aria-hidden="true">⌖</span>
    <div class="section-nav-panel">
      <a v-for="item in items" :key="item.href" :href="item.href">
        <span aria-hidden="true"></span>
        {{ item.label }}
      </a>
    </div>
  </nav>
</template>
