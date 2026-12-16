<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeAccessibleImageSource, safeRoute } from './content'

interface Cta { label: string; to: string }
const props = withDefaults(defineProps<{ heading?: string; summary?: string; cta?: Cta; image?: string; imageAlt?: string }>(), {
  heading: '', summary: '', cta: () => ({ label: '', to: '' }), image: '', imageAlt: '',
})
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const imageSource = computed(() => safeAccessibleImageSource(props.image, props.imageAlt))
const ctaRoute = computed(() => props.cta.label.trim() === '' ? undefined : safeRoute(props.cta.to))
const hasContent = computed(() => hasTitle.value || props.summary.trim() !== '' || imageSource.value !== undefined || ctaRoute.value !== undefined)
</script>

<template>
  <section class="editorial-hero" data-showcase-component="editorial-hero" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Editorial hero'">
    <template v-if="hasContent">
      <div class="editorial-hero__copy">
        <h1 v-if="hasTitle" :id="titleId" class="editorial-hero__heading">{{ heading }}</h1>
        <p v-if="summary.trim()" class="editorial-hero__summary">{{ summary }}</p>
        <a v-if="ctaRoute" class="editorial-hero__link" :href="ctaRoute">{{ cta.label }}</a>
      </div>
      <figure v-if="imageSource" class="editorial-hero__figure">
        <img class="editorial-hero__image" :src="imageSource" :alt="imageAlt" width="1200" height="900" decoding="async">
      </figure>
    </template>
    <p v-else class="editorial-hero__empty" data-empty-state>Add a headline, introduction, or project image.</p>
  </section>
</template>

<style scoped>
.editorial-hero { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(15rem, .65fr); gap: clamp(2rem, 7vw, 7rem); align-items: end; min-height: min(48rem, 100dvh); padding-block: clamp(3rem, 9vw, 7rem); color: var(--personal-color-text, #17191f); }
.editorial-hero__copy { align-self: center; }
.editorial-hero__heading { max-width: 19em; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 4.6cqi, 4.25rem); line-height: 1.13; letter-spacing: -.065em; overflow-wrap: anywhere; }
.editorial-hero__summary { max-width: 52ch; margin: 2rem 0 0; color: var(--personal-color-muted, #5f6570); font-size: clamp(1rem, 1.8vw, 1.25rem); line-height: 1.6; overflow-wrap: anywhere; }
.editorial-hero__link { box-sizing: border-box; display: inline-block; max-width: 100%; margin-top: 2rem; padding-block: .45rem; overflow-wrap: anywhere; border-bottom: 2px solid var(--personal-color-accent, #1769e0); color: inherit; font-weight: 700; text-decoration: none; white-space: normal; }
.editorial-hero__link:hover { color: var(--personal-color-accent, #1769e0); }
.editorial-hero__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 4px; }
.editorial-hero__figure { margin: 0 0 4vw; }
.editorial-hero__image { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; border-radius: var(--personal-image-radius, 1rem); background: var(--personal-color-surface, #f2f4f7); object-fit: cover; filter: var(--personal-image-filter, none); }
.editorial-hero__empty { margin: auto 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@container site-page (max-width: 45rem) { .editorial-hero { grid-template-columns: 1fr; min-height: auto; padding-inline: var(--personal-space-md, 1rem); } .editorial-hero__heading { font-size: clamp(1.85rem, 6.2cqi, 2.9rem); } .editorial-hero__figure { margin: 0; } }
</style>
