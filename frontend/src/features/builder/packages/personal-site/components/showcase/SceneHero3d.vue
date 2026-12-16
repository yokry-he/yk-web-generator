<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeAccessibleImageSource } from './content'

interface Hotspot { id: string; label: string; detail: string }
const props = withDefaults(defineProps<{ heading?: string; summary?: string; poster?: string; posterAlt?: string; hotspots?: Hotspot[] }>(), {
  heading: '', summary: '', poster: '', posterAlt: '', hotspots: () => [],
})
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const posterSource = computed(() => safeAccessibleImageSource(props.poster, props.posterAlt))
const hasContent = computed(() => hasTitle.value || props.summary.trim() !== '' || posterSource.value !== undefined || props.hotspots.length > 0)
</script>

<template>
  <section class="scene-hero" data-showcase-component="scene-hero-3d" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Scene hero 3D'">
    <template v-if="hasContent">
      <header class="scene-hero__header">
        <h1 v-if="hasTitle" :id="titleId" class="scene-hero__heading">{{ heading }}</h1>
        <p v-if="summary.trim()" class="scene-hero__summary">{{ summary }}</p>
      </header>
      <figure class="scene-hero__poster">
        <img v-if="posterSource" class="scene-hero__image" :src="posterSource" :alt="posterAlt" width="1600" height="900" decoding="async">
        <div v-else class="scene-hero__grid" aria-hidden="true"></div>
        <figcaption v-if="hotspots.length > 0" class="scene-hero__legend" role="region" aria-label="Scene details" tabindex="0">
          <dl class="scene-hero__hotspots">
            <div v-for="hotspot in hotspots" :key="hotspot.id" class="scene-hero__hotspot">
              <dt class="scene-hero__term">{{ hotspot.label }}</dt>
              <dd class="scene-hero__detail">{{ hotspot.detail }}</dd>
            </div>
          </dl>
        </figcaption>
      </figure>
    </template>
    <p v-else class="scene-hero__empty" data-empty-state>Add a scene poster and a plain-language introduction.</p>
  </section>
</template>

<style scoped>
.scene-hero { position: relative; min-height: min(50rem, 100dvh); padding: clamp(2rem, 6vw, 5rem); border-radius: var(--personal-radius-card, 1rem); overflow: hidden; background: var(--personal-color-surface, #f2f4f7); color: var(--personal-color-text, #17191f); }
.scene-hero__header { position: relative; max-width: 54rem; margin-bottom: 2rem; }
.scene-hero__heading { max-width: 19em; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 4.6cqi, 4.25rem); line-height: 1.13; letter-spacing: -.055em; overflow-wrap: anywhere; }
.scene-hero__summary { max-width: 55ch; margin: 1.5rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.6; overflow-wrap: anywhere; }
.scene-hero__poster { position: relative; min-height: 22rem; margin: 0; border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: var(--personal-image-radius, 1rem); overflow: hidden; background: var(--personal-color-elevated, #e7eaf0); }
.scene-hero__image { display: block; width: 100%; height: clamp(22rem, 48vw, 38rem); object-fit: cover; opacity: .8; filter: var(--personal-image-filter, none); }
.scene-hero__grid { min-height: 28rem; background: linear-gradient(var(--personal-color-border, #4b505c) 1px, transparent 1px), linear-gradient(90deg, var(--personal-color-border, #4b505c) 1px, transparent 1px); background-size: 3rem 3rem; }
.scene-hero__legend { position: static; padding: 1rem; overflow-y: auto; border-radius: var(--personal-radius-control, .5rem); background: var(--personal-color-surface, #f2f4f7); background: color-mix(in srgb, var(--personal-color-surface, #f2f4f7) 92%, transparent); }
.scene-hero__legend:focus-visible { outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: -4px; }
.scene-hero__hotspots { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; margin: 0; }
.scene-hero__hotspot { min-width: 0; }
.scene-hero__term { font-weight: 750; overflow-wrap: anywhere; }
.scene-hero__detail { margin: .3rem 0 0; color: var(--personal-color-muted, #5f6570); font-size: .82rem; line-height: 1.45; overflow-wrap: anywhere; }
.scene-hero__empty { margin: auto 0; color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@container site-page (min-width: 64rem) { .scene-hero__legend { position: absolute; right: 1rem; bottom: 1rem; left: 1rem; max-height: calc(100% - 2rem); } }
@container site-page (max-width: 45rem) { .scene-hero { min-height: auto; padding: 1.25rem; border-radius: 0; } .scene-hero__hotspots { grid-template-columns: 1fr; } .scene-hero__image { height: 20rem; } }
</style>
