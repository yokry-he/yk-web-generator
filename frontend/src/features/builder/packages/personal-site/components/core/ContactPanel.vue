<script setup lang="ts">
import { computed, useId } from 'vue'

interface ContactLink { label: string; href: string }
const props = withDefaults(defineProps<{ heading?: string; message?: string; links?: ContactLink[] }>(), { heading: '', message: '', links: () => [] })
const safeLinks = computed(() => props.links.flatMap((link) => {
  const href = link.href.trim()
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(href) || /^https:\/\/[^\s]+$/i.test(href)) return [{ ...link, href }]
  return []
}))
const hasContent = computed(() => [props.heading, props.message].some((value) => value.trim() !== '') || safeLinks.value.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
</script>

<template>
  <section class="contact-panel" data-core-component="contact-panel" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Contact panel'">
    <template v-if="hasContent">
      <div class="contact-panel__copy">
        <h2 v-if="hasTitle" :id="titleId" class="contact-panel__heading">{{ heading }}</h2>
        <p class="contact-panel__message">{{ message }}</p>
      </div>
      <ul v-if="safeLinks.length > 0" class="contact-panel__links">
        <li v-for="link in safeLinks" :key="`${link.label}:${link.href}`" class="contact-panel__item">
          <a class="contact-panel__link" :href="link.href" target="_blank" rel="noopener noreferrer">{{ link.label }}<span class="contact-panel__arrow" aria-hidden="true">↗</span></a>
        </li>
      </ul>
      <p v-else class="contact-panel__empty" data-empty-state>Add a safe email or HTTPS contact link.</p>
    </template>
    <p v-else class="contact-panel__empty" data-empty-state>Add a message and a safe contact link.</p>
  </section>
</template>

<style scoped>
.contact-panel { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(14rem, .8fr); gap: clamp(2rem, 8vw, 8rem); padding: clamp(2rem, 6vw, 5rem); border-radius: var(--personal-radius-card, 1rem); background: var(--personal-color-text, #17191f); color: var(--personal-color-canvas, #fff); }
.contact-panel__heading { max-width: 12ch; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.2rem, 5vw, 5rem); line-height: .95; letter-spacing: -.05em; }
.contact-panel__message { max-width: 52ch; margin: 1.5rem 0 0; color: var(--personal-color-surface, #e9edf2); line-height: 1.65; }
.contact-panel__links { align-self: end; margin: 0; padding: 0; list-style: none; border-top: 1px solid color-mix(in srgb, currentColor 25%, transparent); }
.contact-panel__item { border-bottom: 1px solid color-mix(in srgb, currentColor 25%, transparent); }
.contact-panel__link { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-block: 1rem; color: inherit; text-decoration: none; }
.contact-panel__link:hover { color: var(--personal-color-accent, #5aa0ff); }
.contact-panel__link:focus-visible { outline: 3px solid var(--personal-color-focus, #7bb2ff); outline-offset: 3px; }
.contact-panel__arrow { flex: 0 0 auto; width: 1.25rem; height: 1.25rem; font-size: 1.15rem; line-height: 1; }
.contact-panel__empty { grid-column: 1 / -1; margin: 0; color: var(--personal-color-surface, #e9edf2); }
.contact-panel__heading, .contact-panel__message, .contact-panel__link, .contact-panel__empty { overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .contact-panel { grid-template-columns: 1fr; } }
</style>
