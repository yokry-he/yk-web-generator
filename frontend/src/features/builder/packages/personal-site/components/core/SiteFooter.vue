<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

interface FooterLink { label: string; to: string }
const props = withDefaults(defineProps<{ copyright?: string; links?: FooterLink[] }>(), { copyright: '', links: () => [] })
const hasContent = computed(() => props.copyright.trim() !== '' || props.links.length > 0)
const links = computed(() => props.links.map((item) => ({ ...item, to: item.to.startsWith('/') && !item.to.startsWith('//') ? item.to : '/' })))
</script>

<template>
  <footer class="personal-site-footer" data-core-component="site-footer" data-static-fallback>
    <template v-if="hasContent">
      <p class="personal-site-footer__copyright">{{ copyright }}</p>
      <nav class="personal-site-footer__links" aria-label="Footer navigation">
        <RouterLink v-for="item in links" :key="`${item.label}:${item.to}`" class="personal-site-footer__link" :to="item.to">{{ item.label }}</RouterLink>
      </nav>
    </template>
    <p v-else class="personal-site-footer__empty" data-empty-state>Add footer credits or useful links.</p>
  </footer>
</template>

<style scoped>
.personal-site-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--personal-space-md, 1rem); padding-block: var(--personal-space-lg, 2rem); border-top: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.personal-site-footer__copyright { margin: 0; }
.personal-site-footer__links { display: flex; flex-wrap: wrap; gap: 1rem; }
.personal-site-footer__link { color: inherit; text-decoration: none; }
.personal-site-footer__link:hover { color: var(--personal-color-text, #17191f); text-decoration: underline; text-underline-offset: .3em; }
.personal-site-footer__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.personal-site-footer__empty { margin: 0; }
.personal-site-footer__copyright, .personal-site-footer__link, .personal-site-footer__empty { overflow-wrap: anywhere; }
@media (max-width: 39.99rem) { .personal-site-footer { align-items: flex-start; flex-direction: column; } }
</style>
