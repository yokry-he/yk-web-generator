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
  <section class="split-hero" data-showcase-component="split-hero" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Split hero'">
    <div v-if="hasContent" class="split-hero__frame">
      <div class="split-hero__copy">
        <h1 v-if="hasTitle" :id="titleId" class="split-hero__heading">{{ heading }}</h1>
        <p v-if="summary.trim()" class="split-hero__summary">{{ summary }}</p>
        <a v-if="ctaRoute" class="split-hero__link" :href="ctaRoute">{{ cta.label }}</a>
      </div>
      <img v-if="imageSource" class="split-hero__image" :src="imageSource" :alt="imageAlt" width="1200" height="900" decoding="async">
    </div>
    <p v-else class="split-hero__empty" data-empty-state>Add content to build the split introduction.</p>
  </section>
</template>

<style scoped>
.split-hero { padding-block: clamp(2rem, 5vw, 5rem); color: var(--personal-color-text, #17191f); }
.split-hero__frame { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); min-height: clamp(22rem, 44cqi, 35rem); border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: var(--personal-radius-card, 1rem); overflow: hidden; background: var(--personal-color-surface, #f2f4f7); }
.split-hero__copy { display: flex; flex-direction: column; justify-content: center; padding: clamp(2rem, 4cqi, 4rem); }
.split-hero__heading { max-width: 19em; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 4.6cqi, 4.25rem); line-height: 1.13; letter-spacing: -.055em; overflow-wrap: anywhere; }
.split-hero__summary { max-width: 48ch; margin: 1.5rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.65; overflow-wrap: anywhere; }
.split-hero__link { box-sizing: border-box; align-self: flex-start; max-width: 100%; margin-top: 2rem; padding: .75rem 1rem; overflow-wrap: anywhere; border-radius: var(--personal-radius-control, .5rem); background: var(--personal-color-accent, #1769e0); color: var(--personal-color-canvas, #f7f8fa); font-weight: 700; text-decoration: none; white-space: normal; }
.split-hero__link:hover { transform: translateY(-1px); }
.split-hero__link:active { transform: translateY(1px); }
.split-hero__link:focus-visible { outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.split-hero__image { display: block; width: 100%; height: 100%; min-height: 22rem; object-fit: cover; filter: var(--personal-image-filter, none); background: var(--personal-color-elevated, #e7eaf0); }
.split-hero__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@container site-page (max-width: 45rem) { .split-hero { padding-inline: var(--personal-space-md, 1rem); } .split-hero__frame { grid-template-columns: 1fr; min-height: auto; } .split-hero__copy { padding: 2rem; } .split-hero__image { min-height: 18rem; } }
</style>
