<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeAccessibleImageSource, safeRoute } from './content'

interface Project { id: string; slug: string; title: string; summary: string; image: string; imageAlt: string; year: string }
const props = withDefaults(defineProps<{ heading?: string; projects?: Project[] }>(), { heading: '', projects: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const safeProjects = computed(() => props.projects.map((project) => ({ ...project, route: safeRoute(`/projects/${encodeURIComponent(project.slug)}`), imageSource: safeAccessibleImageSource(project.image, project.imageAlt) })))
const hasContent = computed(() => hasTitle.value || props.projects.length > 0)
</script>

<template>
  <section class="bento-projects" data-showcase-component="bento-project-grid" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Bento project grid'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="bento-projects__heading">{{ heading }}</h2>
      <ol v-if="safeProjects.length > 0" class="bento-projects__grid">
        <li v-for="project in safeProjects" :key="project.id" class="bento-projects__item">
          <article class="bento-projects__card">
            <img v-if="project.imageSource" class="bento-projects__image" :src="project.imageSource" :alt="project.imageAlt" width="1200" height="900" loading="lazy" decoding="async">
            <div class="bento-projects__copy">
              <p class="bento-projects__year">{{ project.year }}</p>
              <h3 class="bento-projects__title"><a v-if="project.route" class="bento-projects__link" :href="project.route">{{ project.title }}</a><span v-else>{{ project.title }}</span></h3>
              <p class="bento-projects__summary">{{ project.summary }}</p>
            </div>
          </article>
        </li>
      </ol>
      <p v-else class="bento-projects__empty" data-empty-state>Add projects to create the bento grid.</p>
    </template>
    <p v-else class="bento-projects__empty" data-empty-state>Add projects to create the bento grid.</p>
  </section>
</template>

<style scoped>
.bento-projects { padding-block: clamp(3rem, 8vw, 7rem); color: var(--personal-color-text, #17191f); }
.bento-projects__heading { max-width: 14ch; margin: 0 0 3rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.5rem, 6vw, 5rem); letter-spacing: -.055em; overflow-wrap: anywhere; }
.bento-projects__grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-auto-flow: dense; gap: var(--personal-card-gap, 1rem); margin: 0; padding: 0; list-style: none; }
.bento-projects__item { grid-column: span 5; }
.bento-projects__item:nth-child(3n + 1) { grid-column: span 7; grid-row: span 2; }
.bento-projects__item:nth-child(3n) { grid-column: span 12; }
.bento-projects__card { height: 100%; border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: var(--personal-radius-card, 1rem); overflow: hidden; background: var(--personal-color-surface, #f2f4f7); }
.bento-projects__image { display: block; width: 100%; height: auto; aspect-ratio: 16 / 10; background: var(--personal-color-elevated, #e7eaf0); object-fit: cover; filter: var(--personal-image-filter, none); }
.bento-projects__item:nth-child(3n + 1) .bento-projects__image { aspect-ratio: 4 / 3; }
.bento-projects__copy { padding: clamp(1rem, 3vw, 2rem); }
.bento-projects__year { margin: 0 0 .5rem; color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .78rem; }
.bento-projects__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.4rem, 3vw, 2.4rem); overflow-wrap: anywhere; }
.bento-projects__link { color: inherit; text-decoration: none; }
.bento-projects__link:hover { color: var(--personal-color-accent, #1769e0); }
.bento-projects__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.bento-projects__summary { margin: .75rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.55; overflow-wrap: anywhere; }
.bento-projects__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .bento-projects { padding-inline: var(--personal-space-md, 1rem); } .bento-projects__grid { grid-template-columns: 1fr; } .bento-projects__item, .bento-projects__item:nth-child(3n + 1), .bento-projects__item:nth-child(3n) { grid-column: 1; grid-row: auto; } }
</style>
