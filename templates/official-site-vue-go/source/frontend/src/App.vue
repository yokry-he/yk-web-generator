<script setup lang="ts">
import SiteHeader from './components/SiteHeader.vue'
import { pageNavItems } from './data/siteContent.ts'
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
