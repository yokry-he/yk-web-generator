<script setup lang="ts">
import { computed, useId } from 'vue'

interface SkillGroup { name: string; skills: string[] }
const props = withDefaults(defineProps<{ heading?: string; groups?: SkillGroup[] }>(), { heading: '', groups: () => [] })
const hasContent = computed(() => props.heading.trim() !== '' || props.groups.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
</script>

<template>
  <section class="skill-matrix" data-core-component="skill-matrix" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Skill matrix'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="skill-matrix__heading">{{ heading }}</h2>
      <div v-if="groups.length > 0" class="skill-matrix__groups">
        <section v-for="group in groups" :key="group.name" class="skill-matrix__group">
          <h3 class="skill-matrix__group-name">{{ group.name }}</h3>
          <ul class="skill-matrix__skills">
            <li v-for="skill in group.skills" :key="skill" class="skill-matrix__skill">{{ skill }}</li>
          </ul>
        </section>
      </div>
      <p v-else class="skill-matrix__empty" data-empty-state>Add a capability group and the skills inside it.</p>
    </template>
    <p v-else class="skill-matrix__empty" data-empty-state>Add a capability group and the skills inside it.</p>
  </section>
</template>

<style scoped>
.skill-matrix { padding-block: clamp(2.5rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.skill-matrix__heading { margin: 0 0 2.5rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 5vw, 4.25rem); letter-spacing: -.05em; }
.skill-matrix__groups { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--personal-card-gap, 1rem); }
.skill-matrix__group { min-width: 0; padding: var(--personal-card-padding, 1.5rem); border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: var(--personal-radius-card, 1rem); background: var(--personal-color-surface, #f2f4f7); box-shadow: var(--personal-shadow-card, none); }
.skill-matrix__group-name { margin: 0 0 1.5rem; font-family: var(--personal-font-display, sans-serif); font-size: 1.25rem; }
.skill-matrix__skills { display: flex; flex-wrap: wrap; gap: .55rem; margin: 0; padding: 0; list-style: none; }
.skill-matrix__skill { padding: .45rem .7rem; border-radius: var(--personal-radius-pill, 999px); background: var(--personal-color-elevated, #fff); color: var(--personal-color-muted, #5f6570); font-size: .88rem; }
.skill-matrix__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.skill-matrix__heading, .skill-matrix__group-name, .skill-matrix__skill, .skill-matrix__empty { overflow-wrap: anywhere; }
@media (max-width: 63.99rem) { .skill-matrix__groups { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 39.99rem) { .skill-matrix__groups { grid-template-columns: 1fr; } }
</style>
