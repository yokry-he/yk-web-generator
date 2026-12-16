<script setup lang="ts">
import { packageImage } from '../../runtime/image'
import { computed, useId } from 'vue'

interface GalleryItem { id: string; src: string; alt: string; caption: string }
const props = withDefaults(defineProps<{ heading?: string; items?: GalleryItem[] }>(), { heading: '', items: () => [] })
const hasContent = computed(() => props.heading.trim() !== '' || props.items.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
</script>

<template>
  <section class="media-gallery" data-core-component="media-gallery" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Media gallery'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="media-gallery__heading">{{ heading }}</h2>
      <div v-if="items.length > 0" class="media-gallery__grid">
        <figure v-for="item in items" :key="item.id" class="media-gallery__item">
          <img class="media-gallery__image" :src="packageImage(item.src)" :alt="item.alt" loading="lazy" decoding="async">
          <figcaption v-if="item.caption" class="media-gallery__caption">{{ item.caption }}</figcaption>
        </figure>
      </div>
      <p v-else class="media-gallery__empty" data-empty-state>Add an image with meaningful alternative text.</p>
    </template>
    <p v-else class="media-gallery__empty" data-empty-state>Add an image with meaningful alternative text.</p>
  </section>
</template>

<style scoped>
.media-gallery { padding-block: clamp(2.5rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.media-gallery__heading { margin: 0 0 2.5rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 5vw, 4.25rem); letter-spacing: -.05em; }
.media-gallery__grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: var(--personal-card-gap, 1rem); }
.media-gallery__item { grid-column: span 7; margin: 0; }
.media-gallery__item:nth-child(2n) { grid-column: 8 / span 5; margin-top: clamp(2rem, 8vw, 7rem); }
.media-gallery__image { display: block; width: 100%; aspect-ratio: var(--personal-image-aspect-ratio, 4 / 3); border-radius: var(--personal-image-radius, 1rem); object-fit: cover; filter: var(--personal-image-filter, none); background: var(--personal-color-surface, #f2f4f7); }
.media-gallery__caption { max-width: 44ch; margin-top: .8rem; color: var(--personal-color-muted, #5f6570); font-size: .88rem; line-height: 1.5; }
.media-gallery__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.media-gallery__heading, .media-gallery__caption, .media-gallery__empty { overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .media-gallery__item, .media-gallery__item:nth-child(2n) { grid-column: 1 / -1; margin-top: 0; } }
</style>
