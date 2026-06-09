<script setup lang="ts">
import type { Profile } from '../types'

defineProps<{
  profile: Profile
}>()
</script>

<template>
  <footer class="site-footer">
    <p>© 2026 {{ profile.name }}. Built with Vue 3, Vite and TypeScript.</p>
    <a href="#">回到顶部</a>
  </footer>
</template>
