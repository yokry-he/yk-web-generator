<script setup lang="ts">
import { computed } from 'vue'
import type { BuilderPage } from '../core/types'
const props = defineProps<{ pages: BuilderPage[]; current: BuilderPage }>()
const emit = defineEmits<{ navigate: [route: string] }>()
const links = computed(() => props.pages.filter(page => !page.routePath.includes(':')).sort((a, b) => a.sortOrder - b.sortOrder))
const needsNav = computed(() => {
  const nodes = [props.current.root]
  while (nodes.length) {
    const node = nodes.pop()!
    if (node.componentType === 'site-header') return false
    for (const group of Object.values(node.children)) nodes.push(...group)
  }
  return links.value.length > 1
})
</script>

<template>
  <nav v-if="needsNav" class="visitor-pages" aria-label="站点页面">
    <a v-for="page in links" :key="page.id" :href="'#' + page.routePath" :aria-current="page.id === current.id ? 'page' : undefined" @click.exact.prevent="emit('navigate', page.routePath)">{{ page.title }}</a>
  </nav>
</template>

<style scoped>
.visitor-pages { display:flex; flex-wrap:wrap; justify-content:center; gap:.125rem .6rem; padding:.5rem 1rem; background:Canvas; color:CanvasText; font: .875rem/1.5 system-ui,sans-serif; }
.visitor-pages a { padding:.5rem .25rem; color:inherit; text-decoration:none; }
.visitor-pages a:hover, .visitor-pages a[aria-current="page"] { text-decoration:underline; text-underline-offset:.3em; }
</style>
