<script setup lang="ts">
import { computed, useId } from 'vue'

interface Entry { id: string; period: string; role: string; company: string; summary: string }
const props = withDefaults(defineProps<{ heading?: string; entries?: Entry[] }>(), { heading: '', entries: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const hasContent = computed(() => hasTitle.value || props.entries.length > 0)
</script>

<template>
  <section class="career-timeline" data-showcase-component="interactive-career-timeline" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Interactive career timeline'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="career-timeline__heading">{{ heading }}</h2>
      <ol v-if="entries.length > 0" class="career-timeline__entries">
        <li v-for="entry in entries" :key="entry.id" class="career-timeline__entry">
          <span class="career-timeline__period">{{ entry.period }}</span>
          <details class="career-timeline__details" open>
            <summary class="career-timeline__summary-line">
              <span class="career-timeline__role">{{ entry.role }}</span>
              <span class="career-timeline__company">{{ entry.company }}</span>
            </summary>
            <p class="career-timeline__description">{{ entry.summary }}</p>
          </details>
        </li>
      </ol>
      <p v-else class="career-timeline__empty" data-empty-state>Add a role to begin the timeline.</p>
    </template>
    <p v-else class="career-timeline__empty" data-empty-state>Add a role to begin the timeline.</p>
  </section>
</template>

<style scoped>
.career-timeline { padding-block: clamp(3rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.career-timeline__heading { position: sticky; top: 1rem; max-width: 10ch; margin: 0 0 3rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.4rem, 5vw, 4.5rem); line-height: 1; letter-spacing: -.05em; overflow-wrap: anywhere; }
.career-timeline__entries { display: grid; grid-template-columns: minmax(8rem, .35fr) minmax(0, 1fr); margin: 0 0 0 min(22vw, 18rem); padding: 0; list-style: none; border-top: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); }
.career-timeline__entry { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; gap: 1.25rem; padding-block: 1.5rem; border-bottom: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); }
.career-timeline__period { padding-top: .2rem; color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .8rem; overflow-wrap: anywhere; }
.career-timeline__details { min-width: 0; }
.career-timeline__summary-line { cursor: pointer; list-style-position: outside; }
.career-timeline__summary-line:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 4px; }
.career-timeline__role { display: block; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.3rem, 3vw, 2rem); font-weight: 700; overflow-wrap: anywhere; }
.career-timeline__company { display: block; margin-top: .2rem; color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
.career-timeline__description { max-width: 58ch; margin: 1rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.6; overflow-wrap: anywhere; }
.career-timeline__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .career-timeline { padding-inline: var(--personal-space-md, 1rem); } .career-timeline__heading { position: static; } .career-timeline__entries { grid-template-columns: 1fr; margin-left: 0; } .career-timeline__entry { display: block; } .career-timeline__details { margin-top: .75rem; } }
</style>
