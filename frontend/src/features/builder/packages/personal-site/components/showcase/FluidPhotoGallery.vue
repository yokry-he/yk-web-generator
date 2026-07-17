<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeImageSource } from './content'

interface Photo { id: string; src: string; alt: string; width: number; height: number; caption: string }
const props = withDefaults(defineProps<{ heading?: string; summary?: string; items?: Photo[] }>(), { heading: '', summary: '', items: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const safeItems = computed(() => props.items.flatMap((item) => {
  const source = safeImageSource(item.src)
  if (source === undefined || item.width <= 0 || item.height <= 0 || item.alt.trim() === '') return []
  return [{ ...item, source }]
}))
const hasContent = computed(() => hasTitle.value || props.summary.trim() !== '' || props.items.length > 0)
</script>

<template>
  <section class="fluid-gallery" data-showcase-component="fluid-photo-gallery" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Fluid photo gallery'">
    <template v-if="hasContent">
      <header class="fluid-gallery__header">
        <h2 v-if="hasTitle" :id="titleId" class="fluid-gallery__heading">{{ heading }}</h2>
        <p v-if="summary.trim()" class="fluid-gallery__summary">{{ summary }}</p>
      </header>
      <div v-if="safeItems.length > 0" class="fluid-gallery__columns">
        <figure v-for="item in safeItems" :key="item.id" class="fluid-gallery__item">
          <img class="fluid-gallery__image" :src="item.source" :alt="item.alt" :width="item.width" :height="item.height" loading="lazy" decoding="async">
          <figcaption v-if="item.caption.trim()" class="fluid-gallery__caption">{{ item.caption }}</figcaption>
        </figure>
      </div>
      <p v-else class="fluid-gallery__empty" data-empty-state>Add a safe image with dimensions and useful alternative text.</p>
    </template>
    <p v-else class="fluid-gallery__empty" data-empty-state>Add a safe image with dimensions and useful alternative text.</p>
  </section>
</template>

<style scoped>
.fluid-gallery { padding-block: clamp(3rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.fluid-gallery__header { max-width: 58rem; margin-bottom: 3rem; }
.fluid-gallery__heading { max-width: 16ch; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.4rem, 6vw, 5rem); line-height: 1; letter-spacing: -.055em; overflow-wrap: anywhere; }
.fluid-gallery__summary { max-width: 52ch; margin: 1.25rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.6; overflow-wrap: anywhere; }
.fluid-gallery__columns { columns: 3 16rem; column-gap: var(--personal-card-gap, 1rem); }
.fluid-gallery__item { break-inside: avoid; margin: 0 0 var(--personal-card-gap, 1rem); }
.fluid-gallery__image { display: block; width: 100%; height: auto; border-radius: var(--personal-image-radius, 1rem); background: var(--personal-color-surface, #f2f4f7); filter: var(--personal-image-filter, none); }
.fluid-gallery__caption { max-width: 44ch; margin-top: .7rem; color: var(--personal-color-muted, #5f6570); font-size: .84rem; line-height: 1.5; overflow-wrap: anywhere; }
.fluid-gallery__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .fluid-gallery { padding-inline: var(--personal-space-md, 1rem); } .fluid-gallery__columns { columns: 1; } }
</style>
