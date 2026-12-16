<script setup lang="ts">
import { computed } from 'vue'
import { safeRoute } from '../showcase/content'

const props = defineProps<{ href: string; label: string }>()
const target = computed(() => {
  if (typeof props.href !== 'string') return undefined
  const href = props.href.trim()
  const route = safeRoute(href)
  if (route) return route
  if (/[\\\s\u0000-\u001f\u007f]/u.test(href)) return undefined
  if (/^mailto:[^@\s/?#]+@[^@\s/?#]+$/i.test(href) || /^tel:\+?[\d().-]+$/i.test(href)) return href
  if (!/^https?:\/\//i.test(href)) return undefined
  try {
    const url = new URL(href)
    return url.username || url.password ? undefined : url.href
  } catch { return undefined }
})
</script>

<template>
  <a v-if="target" :href="target" class="personal-button" data-personal-primitive data-static-fallback>{{ label }}</a>
  <span v-else class="personal-button personal-button--disabled" data-personal-primitive data-static-fallback>{{ label }}</span>
</template>

<style scoped>
.personal-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  justify-self: start;
  box-sizing: border-box;
  min-block-size: 2.75rem;
  max-inline-size: 100%;
  padding: .6rem 1.2rem;
  border-radius: var(--personal-radius-card, .75rem);
  background: var(--personal-color-text, #18212a);
  color: var(--personal-color-canvas, #fff);
  font: inherit;
  font-weight: 600;
  line-height: 1.35;
  text-decoration: none;
  overflow-wrap: anywhere;
}
.personal-button:hover { text-decoration: underline; text-underline-offset: .2em; }
.personal-button:focus-visible { outline: 3px solid var(--personal-color-accent, #2874be); outline-offset: 3px; }
.personal-button--disabled { background: var(--personal-color-surface, #f4f6f4); color: var(--personal-color-text); }
</style>
