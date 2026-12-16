<script setup lang="ts">
import { watch } from 'vue'
import { useRoute } from 'vue-router'
import { values } from './settings'
import SiteHeader from './components/SiteHeader.vue'
import { pageNavItems } from './data/siteContent.ts'
const route = useRoute()
watch(() => route.path, path => {
  const label = route.name === 'case' ? values['case.title'] : pageNavItems.find(item => item.href === path)?.label
  document.title = path === '/' || !label ? values['brand.name'] : label + ' · ' + values['brand.name']
}, { immediate: true })
</script>

<template>
  <div class="site-shell">
    <a class="skip-link" href="#main">跳到主内容</a>
    <SiteHeader :page-nav-items="pageNavItems" />

    <main id="main">
      <RouterView />
    </main>
  </div>
</template>
