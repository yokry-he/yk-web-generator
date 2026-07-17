<script setup lang="ts">
import { computed, useId } from 'vue'

interface CaseSection { heading: string; body: string }
const props = withDefaults(defineProps<{ title?: string; summary?: string; outcome?: string; sections?: CaseSection[] }>(), { title: '', summary: '', outcome: '', sections: () => [] })
const hasContent = computed(() => [props.title, props.summary, props.outcome].some((value) => value.trim() !== '') || props.sections.length > 0)
const hasTitle = computed(() => props.title.trim() !== '')
const titleId = useId()
</script>

<template>
  <article class="case-study" data-core-component="case-study" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Case study'">
    <template v-if="hasContent">
      <header class="case-study__header">
        <h1 v-if="hasTitle" :id="titleId" class="case-study__title">{{ title }}</h1>
        <p class="case-study__summary">{{ summary }}</p>
      </header>
      <p v-if="outcome" class="case-study__outcome"><strong>Outcome</strong><span>{{ outcome }}</span></p>
      <div class="case-study__sections">
        <section v-for="section in sections" :key="section.heading" class="case-study__section">
          <h2 class="case-study__section-title">{{ section.heading }}</h2>
          <p class="case-study__section-body">{{ section.body }}</p>
        </section>
      </div>
    </template>
    <p v-else class="case-study__empty" data-empty-state>Add the problem, approach, and outcome behind this project.</p>
  </article>
</template>

<style scoped>
.case-study { max-width: var(--personal-container-content, 72rem); padding-block: clamp(2.5rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.case-study__header { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(18rem, .8fr); align-items: end; gap: clamp(2rem, 6vw, 6rem); }
.case-study__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(3rem, 8vw, 7rem); line-height: .9; letter-spacing: -.06em; }
.case-study__summary { max-width: 48ch; margin: 0; color: var(--personal-color-muted, #5f6570); font-size: 1.1rem; line-height: 1.7; }
.case-study__outcome { display: grid; grid-template-columns: 8rem minmax(0, 1fr); gap: 1rem; margin: clamp(3rem, 8vw, 7rem) 0 0; padding: 1.5rem; background: var(--personal-color-accent, #1769e0); color: var(--personal-color-canvas, #fff); border-radius: var(--personal-radius-card, 1rem); }
.case-study__sections { margin-top: clamp(3rem, 7vw, 6rem); }
.case-study__section { display: grid; grid-template-columns: minmax(8rem, .4fr) minmax(0, 1fr); gap: 2rem; padding-block: 2rem; border-top: 1px solid var(--personal-color-border, #d7d9df); }
.case-study__section-title, .case-study__section-body { margin: 0; }
.case-study__section-title { font-family: var(--personal-font-display, sans-serif); font-size: 1.2rem; }
.case-study__section-body { max-width: 62ch; color: var(--personal-color-muted, #5f6570); line-height: 1.75; }
.case-study__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.case-study__title, .case-study__summary, .case-study__outcome, .case-study__section-title, .case-study__section-body, .case-study__empty { overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .case-study__header, .case-study__section { grid-template-columns: 1fr; } .case-study__outcome { grid-template-columns: 1fr; } }
</style>
