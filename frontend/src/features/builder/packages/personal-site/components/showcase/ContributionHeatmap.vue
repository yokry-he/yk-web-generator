<script setup lang="ts">
import { computed, useId } from 'vue'

interface Week { id: string; label: string; count: number }
const props = withDefaults(defineProps<{ heading?: string; summary?: string; weeks?: Week[] }>(), { heading: '', summary: '', weeks: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const hasContent = computed(() => hasTitle.value || props.summary.trim() !== '' || props.weeks.length > 0)
const level = (count: number) => count <= 0 ? 'none' : count <= 3 ? 'low' : count <= 7 ? 'medium' : 'high'
</script>

<template>
  <section class="contribution-map" data-showcase-component="contribution-heatmap" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Contribution heatmap'">
    <template v-if="hasContent">
      <div class="contribution-map__copy">
        <h2 v-if="hasTitle" :id="titleId" class="contribution-map__heading">{{ heading }}</h2>
        <p v-if="summary.trim()" class="contribution-map__summary">{{ summary }}</p>
      </div>
      <figure v-if="weeks.length > 0" class="contribution-map__figure">
        <ol class="contribution-map__weeks" aria-label="Contribution counts by week">
          <li v-for="week in weeks" :key="week.id" class="contribution-map__week" :data-level="level(week.count)">
            <span class="contribution-map__visible-count" aria-hidden="true">{{ week.count }}</span>
            <span class="contribution-map__screen-reader">{{ week.label }}</span>
          </li>
        </ol>
        <figcaption class="contribution-map__caption">Each cell includes its exact count and week label for screen readers.</figcaption>
      </figure>
      <p v-else class="contribution-map__empty" data-empty-state>Add weekly contribution counts.</p>
    </template>
    <p v-else class="contribution-map__empty" data-empty-state>Add weekly contribution counts.</p>
  </section>
</template>

<style scoped>
.contribution-map { display: grid; grid-template-columns: minmax(14rem, .7fr) minmax(0, 1.3fr); gap: clamp(2rem, 8vw, 7rem); align-items: center; padding-block: clamp(3rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.contribution-map__heading { max-width: 12ch; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.3rem, 5vw, 4.4rem); line-height: 1; letter-spacing: -.05em; overflow-wrap: anywhere; }
.contribution-map__summary { max-width: 46ch; margin: 1.25rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.6; overflow-wrap: anywhere; }
.contribution-map__figure { margin: 0; }
.contribution-map__weeks { display: grid; grid-template-columns: repeat(auto-fit, minmax(3rem, 1fr)); gap: .6rem; margin: 0; padding: 0; list-style: none; }
.contribution-map__week { display: grid; place-items: center; min-height: 3rem; border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: var(--personal-radius-control, .5rem); background: var(--personal-color-canvas, #f7f8fa); }
.contribution-map__week[data-level="low"] { background: color-mix(in srgb, var(--personal-color-accent, #1769e0) 18%, var(--personal-color-canvas, #f7f8fa)); }
.contribution-map__week[data-level="medium"] { background: color-mix(in srgb, var(--personal-color-accent, #1769e0) 42%, var(--personal-color-canvas, #f7f8fa)); }
.contribution-map__week[data-level="high"] { background: var(--personal-color-accent, #1769e0); color: var(--personal-color-canvas, #f7f8fa); }
.contribution-map__visible-count { font-family: var(--personal-font-mono, monospace); font-size: .78rem; font-weight: 700; }
.contribution-map__screen-reader { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.contribution-map__caption { margin-top: 1rem; color: var(--personal-color-muted, #5f6570); font-size: .8rem; line-height: 1.5; overflow-wrap: anywhere; }
.contribution-map__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .contribution-map { grid-template-columns: 1fr; padding-inline: var(--personal-space-md, 1rem); } .contribution-map__weeks { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
</style>
