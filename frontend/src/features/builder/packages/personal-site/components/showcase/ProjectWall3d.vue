<script setup lang="ts">
import { computed, useId } from 'vue'

import { safeAccessibleImageSource, safeProjectRoute } from './content'

interface Project { id: string; slug: string; title: string; summary: string; image: string; imageAlt: string; year: string }
const props = withDefaults(defineProps<{ heading?: string; projects?: Project[] }>(), { heading: '', projects: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const safeProjects = computed(() => props.projects.map((project) => ({
  ...project,
  route: safeProjectRoute(project.slug),
  imageSource: safeAccessibleImageSource(project.image, project.imageAlt),
})))
const hasContent = computed(() => hasTitle.value || props.projects.length > 0)
</script>

<template>
  <section class="project-wall" data-showcase-component="project-wall-3d" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Project wall 3D'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="project-wall__heading">{{ heading }}</h2>
      <ol v-if="safeProjects.length > 0" class="project-wall__grid">
        <li v-for="project in safeProjects" :key="project.id" class="project-wall__item">
          <article class="project-wall__card">
            <img v-if="project.imageSource" class="project-wall__image" :src="project.imageSource" :alt="project.imageAlt" width="1200" height="900" loading="lazy" decoding="async">
            <div class="project-wall__copy">
              <p class="project-wall__year">{{ project.year }}</p>
              <h3 class="project-wall__title"><a v-if="project.route" class="project-wall__link" :href="project.route">{{ project.title }}</a><span v-else>{{ project.title }}</span></h3>
              <p class="project-wall__summary">{{ project.summary }}</p>
            </div>
          </article>
        </li>
      </ol>
      <p v-else class="project-wall__empty" data-empty-state>Add projects to build the wall.</p>
    </template>
    <p v-else class="project-wall__empty" data-empty-state>Add projects to build the wall.</p>
  </section>
</template>

<style scoped>
.project-wall { padding-block: clamp(3rem, 8vw, 7rem); perspective: 80rem; color: var(--personal-color-text, #17191f); }
.project-wall__heading { max-width: 12ch; margin: 0 0 3rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.5rem, 6vw, 5.25rem); line-height: 1; letter-spacing: -.05em; overflow-wrap: anywhere; }
.project-wall__grid { display: grid; grid-template-columns: repeat(var(--personal-content-columns, 12), minmax(0, 1fr)); gap: clamp(1rem, 3vw, 2.5rem); margin: 0; padding: 0; list-style: none; transform: rotateX(2deg); transform-origin: center top; }
.project-wall__item { grid-column: var(--personal-item-column, span 5); }
.project-wall__item:nth-child(3n + 2) { grid-column: var(--personal-item-column, 7 / span 6); margin-top: clamp(3rem, 8vw, 8rem); }
.project-wall__item:nth-child(3n) { grid-column: var(--personal-item-column, 3 / span 6); }
.project-wall__card { border-radius: var(--personal-radius-card, 1rem); overflow: hidden; background: var(--personal-color-surface, #f2f4f7); box-shadow: var(--personal-shadow-card, 0 1rem 3rem rgb(15 23 42 / .12)); }
.project-wall__image { display: block; width: 100%; height: auto; aspect-ratio: 4 / 3; background: var(--personal-color-elevated, #e7eaf0); object-fit: cover; filter: var(--personal-image-filter, none); }
.project-wall__copy { padding: 1.25rem; }
.project-wall__year { margin: 0 0 .6rem; color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .78rem; }
.project-wall__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.4rem, 3vw, 2.2rem); overflow-wrap: anywhere; }
.project-wall__link { color: inherit; text-decoration: none; }
.project-wall__link:hover { color: var(--personal-color-accent, #1769e0); }
.project-wall__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.project-wall__summary { margin: .75rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.55; overflow-wrap: anywhere; }
.project-wall__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .project-wall { padding-inline: var(--personal-space-md, 1rem); perspective: none; } .project-wall__grid { grid-template-columns: 1fr; transform: none; } .project-wall__item, .project-wall__item:nth-child(3n + 2), .project-wall__item:nth-child(3n) { grid-column: 1; margin-top: 0; } }
</style>
