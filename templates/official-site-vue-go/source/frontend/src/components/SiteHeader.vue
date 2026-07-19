<script setup lang="ts">
import type { NavItem } from '../data/siteContent.ts'

defineProps<{
  pageNavItems: NavItem[]
}>()
</script>

<template>
  <header class="site-header">
    <div class="site-header-inner">
      <RouterLink class="brand" to="/" aria-label="$M{brand.name} 首页">
        <span aria-hidden="true">YK</span>
        <strong>$M{brand.name}</strong>
      </RouterLink>
      <nav class="nav" aria-label="页面切换导航">
        <RouterLink v-for="item in pageNavItems" :key="item.href" :to="item.href">{{ item.label }}</RouterLink>
      </nav>
      <a class="header-cta" href="mailto:$M{brand.contactEmail}">$M{brand.primaryCta}</a>
    </div>
  </header>
</template>
