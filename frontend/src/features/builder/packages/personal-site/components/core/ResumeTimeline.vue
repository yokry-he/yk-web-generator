<script setup lang="ts">
import { computed, useId } from 'vue'

interface ResumeEntry { id: string; period: string; role: string; company: string; summary: string }
const props = withDefaults(defineProps<{ heading?: string; entries?: ResumeEntry[] }>(), { heading: '', entries: () => [] })
const hasContent = computed(() => props.heading.trim() !== '' || props.entries.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
</script>

<template>
  <section class="resume-timeline" data-core-component="resume-timeline" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Resume timeline'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="resume-timeline__heading">{{ heading }}</h2>
      <ol v-if="entries.length > 0" class="resume-timeline__entries">
        <li v-for="entry in entries" :key="entry.id" class="resume-timeline__entry">
          <span class="resume-timeline__period">{{ entry.period }}</span>
          <div class="resume-timeline__content">
            <h3 class="resume-timeline__role">{{ entry.role }}</h3>
            <p class="resume-timeline__company">{{ entry.company }}</p>
            <p class="resume-timeline__summary">{{ entry.summary }}</p>
          </div>
        </li>
      </ol>
      <p v-else class="resume-timeline__empty" data-empty-state>Add a role to build your experience timeline.</p>
    </template>
    <p v-else class="resume-timeline__empty" data-empty-state>Add a role to build your experience timeline.</p>
  </section>
</template>

<style scoped>
.resume-timeline { padding-block: clamp(2.5rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.resume-timeline__heading { margin: 0 0 2.5rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 4.5vw, 4rem); letter-spacing: -.045em; }
.resume-timeline__entries { margin: 0; padding: 0; list-style: none; }
.resume-timeline__entry { position: relative; display: grid; grid-template-columns: minmax(7rem, .32fr) minmax(0, 1fr); gap: clamp(1rem, 5vw, 5rem); padding: 0 0 3rem 1.25rem; border-left: 1px solid var(--personal-color-border, #d7d9df); }
.resume-timeline__entry::before { position: absolute; top: .35rem; left: -.38rem; width: .7rem; height: .7rem; border: .18rem solid var(--personal-color-canvas, #fff); border-radius: 50%; background: var(--personal-color-accent, #1769e0); box-shadow: 0 0 0 1px var(--personal-color-accent, #1769e0); content: ''; }
.resume-timeline__period { color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .8rem; }
.resume-timeline__role { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.25rem, 2.5vw, 2rem); }
.resume-timeline__company { margin: .35rem 0 0; color: var(--personal-color-accent, #1769e0); font-weight: 650; }
.resume-timeline__summary { max-width: 58ch; margin: 1rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.65; }
.resume-timeline__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.resume-timeline__heading, .resume-timeline__period, .resume-timeline__role, .resume-timeline__company, .resume-timeline__summary, .resume-timeline__empty { overflow-wrap: anywhere; }
@media (max-width: 39.99rem) { .resume-timeline__entry { grid-template-columns: 1fr; gap: .65rem; } }
</style>
