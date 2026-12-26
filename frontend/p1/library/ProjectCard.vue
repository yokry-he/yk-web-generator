<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import Cover from '../Cover.vue'
import type { Cover as CoverKind } from '../studio'

defineProps<{
  to: RouteLocationRaw
  name: string
  cover: CoverKind
  subtitle: string
  linkLabel?: string
}>()
</script>

<template>
  <article class="gallery-tile">
    <RouterLink
      class="project-card gallery-link"
      :class="{ 'project-link': !!linkLabel }"
      :to="to"
      :aria-label="linkLabel"
      :title="name"
    >
      <Cover :name="name" :cover="cover" class="gallery-art" />
      <div class="gallery-caption" :class="{ 'with-actions': !!$slots.actions }">
        <strong class="truncate gallery-title">{{ name }}</strong>
        <span class="truncate gallery-subtitle">{{ subtitle }}</span>
      </div>
    </RouterLink>
    <div v-if="$slots.actions" class="gallery-actions"><slot name="actions" /></div>
  </article>
</template>

<style scoped>
.gallery-tile {
  --tile-row: var(--tile-meta-height, 4.2rem);
  position: relative;
  min-width: 0;
}
.gallery-link.project-card {
  display: block;
  overflow: visible;
  color: var(--ink);
  background: transparent;
  border: 0;
  box-shadow: none;
  transform: none;
  border-radius: var(--radius);
  transition: color 140ms;
}
.gallery-link .gallery-art {
  aspect-ratio: 1.73;
  box-shadow: var(--gallery-shadow, none);
  border-radius: var(--radius);
  outline: 1px solid color-mix(in srgb, var(--ink) 7%, transparent);
  outline-offset: -1px;
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 180ms;
}
.gallery-caption {
  opacity: var(--orbit-caption, 1);
  padding: 0 0.25rem;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  height: var(--tile-row);
  gap: 0.15rem;
}
.gallery-caption.with-actions {
  padding-inline-end: 2.8rem;
}
.gallery-title {
  font-size: var(--tile-title, 1.12rem);
  font-weight: 650;
  line-height: 1.4;
}
.gallery-subtitle {
  color: var(--muted);
  font-size: var(--tile-detail, 0.97rem);
  font-weight: 400;
}
.gallery-actions {
  opacity: var(--orbit-caption, 1);
  position: absolute;
  inset-inline-end: 0;
  inset-block-end: calc(var(--tile-row) / 2 - 0.65rem);
}
@media (hover: hover) and (pointer: fine) {
  .gallery-link:hover {
    color: var(--accent);
  }
  .gallery-link:hover .gallery-art {
    transform: translateY(-2px);
    box-shadow: var(--gallery-shadow, var(--shadow));
  }
}
</style>
