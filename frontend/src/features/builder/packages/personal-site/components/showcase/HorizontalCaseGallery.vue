<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeAccessibleImageSource, safeRoute } from './content'

interface CaseItem { id: string; slug: string; title: string; summary: string; image: string; imageAlt: string; year: string }
const props = withDefaults(defineProps<{ heading?: string; cases?: CaseItem[] }>(), { heading: '', cases: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const safeCases = computed(() => props.cases.map((item) => ({ ...item, route: safeRoute(`/projects/${encodeURIComponent(item.slug)}`), imageSource: safeAccessibleImageSource(item.image, item.imageAlt) })))
const hasContent = computed(() => hasTitle.value || props.cases.length > 0)
</script>

<template>
  <section class="case-gallery" data-showcase-component="horizontal-case-gallery" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Horizontal case gallery'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="case-gallery__heading">{{ heading }}</h2>
      <div v-if="safeCases.length > 0" class="case-gallery__track" role="list" aria-label="Case studies">
        <article v-for="item in safeCases" :key="item.id" class="case-gallery__case" role="listitem">
          <img v-if="item.imageSource" class="case-gallery__image" :src="item.imageSource" :alt="item.imageAlt" width="1200" height="800" loading="lazy" decoding="async">
          <p class="case-gallery__year">{{ item.year }}</p>
          <h3 class="case-gallery__title"><a v-if="item.route" class="case-gallery__link" :href="item.route">{{ item.title }}</a><span v-else>{{ item.title }}</span></h3>
          <p class="case-gallery__summary">{{ item.summary }}</p>
        </article>
      </div>
      <p v-else class="case-gallery__empty" data-empty-state>Add a case study to begin the gallery.</p>
    </template>
    <p v-else class="case-gallery__empty" data-empty-state>Add a case study to begin the gallery.</p>
  </section>
</template>

<style scoped>
.case-gallery { padding-block: clamp(3rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.case-gallery__heading { max-width: 14ch; margin: 0 0 2.5rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.25rem, 5vw, 4.5rem); letter-spacing: -.05em; overflow-wrap: anywhere; }
.case-gallery__track { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(18rem, 70vw); gap: var(--personal-card-gap, 1rem); padding: .25rem .25rem 1.5rem; overflow-x: auto; overscroll-behavior-inline: contain; scroll-snap-type: inline mandatory; scrollbar-color: var(--personal-color-accent, #1769e0) var(--personal-color-surface, #f2f4f7); }
.case-gallery__case { scroll-snap-align: start; min-width: 0; }
.case-gallery__image { display: block; width: 100%; height: auto; aspect-ratio: 3 / 2; border-radius: var(--personal-image-radius, 1rem); background: var(--personal-color-surface, #f2f4f7); object-fit: cover; filter: var(--personal-image-filter, none); }
.case-gallery__year { margin: 1rem 0 .5rem; color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .78rem; }
.case-gallery__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.5rem, 3vw, 2.5rem); overflow-wrap: anywhere; }
.case-gallery__link { color: inherit; text-decoration: none; }
.case-gallery__link:hover { color: var(--personal-color-accent, #1769e0); }
.case-gallery__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.case-gallery__summary { max-width: 48ch; margin: .75rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.55; overflow-wrap: anywhere; }
.case-gallery__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .case-gallery { padding-inline: var(--personal-space-md, 1rem); } .case-gallery__track { grid-auto-columns: minmax(17rem, 88vw); } }
</style>
