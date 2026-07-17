<script setup lang="ts">
import { computed, useId } from 'vue'
import { RouterLink } from 'vue-router'

interface Project { slug: string; title: string; summary: string; year: string }
const props = withDefaults(defineProps<{ heading?: string; projects?: Project[] }>(), { heading: '', projects: () => [] })
const hasContent = computed(() => props.heading.trim() !== '' || props.projects.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
const projectRoute = (slug: string) => `/projects/${encodeURIComponent(slug)}`
</script>

<template>
  <section class="project-list" data-core-component="project-list" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Project list'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="project-list__heading">{{ heading }}</h2>
      <ol v-if="projects.length > 0" class="project-list__items">
        <li v-for="project in projects" :key="project.slug" class="project-list__item">
          <RouterLink class="project-list__link" :to="projectRoute(project.slug)">
            <span class="project-list__year">{{ project.year }}</span>
            <h3 class="project-list__title">{{ project.title }}</h3>
            <span class="project-list__summary">{{ project.summary }}</span>
          </RouterLink>
        </li>
      </ol>
      <p v-else class="project-list__empty" data-empty-state>Add a project to begin your selected-work list.</p>
    </template>
    <p v-else class="project-list__empty" data-empty-state>Add a project to begin your selected-work list.</p>
  </section>
</template>

<style scoped>
.project-list { padding-block: clamp(2.5rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.project-list__heading { max-width: 14ch; margin: 0 0 clamp(2rem, 5vw, 4rem); font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 5vw, 4.5rem); line-height: 1; letter-spacing: -.045em; }
.project-list__items { margin: 0; padding: 0; list-style: none; border-top: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); }
.project-list__item { border-bottom: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); }
.project-list__link { display: grid; grid-template-columns: 5rem minmax(10rem, .9fr) minmax(14rem, 1.1fr); gap: 1.25rem; align-items: baseline; padding-block: 1.5rem; color: inherit; text-decoration: none; transition: padding-inline var(--personal-motion-duration, 180ms) ease, background-color var(--personal-motion-duration, 180ms) ease; }
.project-list__link:hover { padding-inline: 1rem; background: var(--personal-color-surface, #f2f4f7); }
.project-list__link:focus-visible { outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.project-list__year { color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .78rem; }
.project-list__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.25rem, 2.5vw, 2rem); font-weight: 650; }
.project-list__summary { color: var(--personal-color-muted, #5f6570); line-height: 1.55; }
.project-list__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.project-list__heading, .project-list__year, .project-list__title, .project-list__summary, .project-list__empty { overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .project-list__link { grid-template-columns: 4rem minmax(0, 1fr); } .project-list__summary { grid-column: 2; } }
</style>
