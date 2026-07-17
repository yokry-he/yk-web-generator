<script setup lang="ts">
import { computed, useId } from 'vue'

interface Skill { id: string; name: string; group: string }
const props = withDefaults(defineProps<{ heading?: string; summary?: string; skills?: Skill[] }>(), { heading: '', summary: '', skills: () => [] })
const titleId = useId()
const hasTitle = computed(() => props.heading.trim() !== '')
const hasContent = computed(() => hasTitle.value || props.summary.trim() !== '' || props.skills.length > 0)
</script>

<template>
  <section class="skill-constellation" data-showcase-component="skill-constellation" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Skill constellation'">
    <template v-if="hasContent">
      <header class="skill-constellation__header">
        <h2 v-if="hasTitle" :id="titleId" class="skill-constellation__heading">{{ heading }}</h2>
        <p v-if="summary.trim()" class="skill-constellation__summary">{{ summary }}</p>
      </header>
      <ul v-if="skills.length > 0" class="skill-constellation__map" aria-label="Connected capabilities">
        <li v-for="skill in skills" :key="skill.id" class="skill-constellation__skill">
          <span class="skill-constellation__name">{{ skill.name }}</span>
          <span class="skill-constellation__group">{{ skill.group }}</span>
        </li>
      </ul>
      <p v-else class="skill-constellation__empty" data-empty-state>Add capabilities to draw the constellation.</p>
    </template>
    <p v-else class="skill-constellation__empty" data-empty-state>Add capabilities to draw the constellation.</p>
  </section>
</template>

<style scoped>
.skill-constellation { padding: clamp(2rem, 6vw, 5rem); border-radius: var(--personal-radius-card, 1rem); background: var(--personal-color-surface, #f2f4f7); color: var(--personal-color-text, #17191f); }
.skill-constellation__header { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 58rem; }
.skill-constellation__heading { max-width: 14ch; margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.25rem, 5vw, 4.5rem); line-height: 1; letter-spacing: -.05em; overflow-wrap: anywhere; }
.skill-constellation__summary { max-width: 54ch; margin: 1.25rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.6; overflow-wrap: anywhere; }
.skill-constellation__map { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: clamp(.75rem, 2vw, 1.5rem); margin: clamp(3rem, 8vw, 7rem) 0 0; padding: 0; list-style: none; }
.skill-constellation__skill { grid-column: span 2; min-width: 0; padding: 1.25rem; border: var(--personal-border-width, 1px) var(--personal-border-style, solid) var(--personal-color-border, #d7d9df); border-radius: 50%; aspect-ratio: 1; display: flex; flex-direction: column; justify-content: center; text-align: center; background: var(--personal-color-canvas, #f7f8fa); }
.skill-constellation__skill:nth-child(2n) { transform: translateY(-2rem); }
.skill-constellation__name { font-family: var(--personal-font-display, sans-serif); font-weight: 750; overflow-wrap: anywhere; }
.skill-constellation__group { margin-top: .4rem; color: var(--personal-color-muted, #5f6570); font-size: .76rem; overflow-wrap: anywhere; }
.skill-constellation__empty { margin: 2rem 0 0; padding: 1.5rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .skill-constellation { padding: 1.25rem; border-radius: 0; } .skill-constellation__map { grid-template-columns: repeat(2, minmax(0, 1fr)); } .skill-constellation__skill { grid-column: span 1; aspect-ratio: auto; min-height: 8rem; border-radius: var(--personal-radius-card, 1rem); } .skill-constellation__skill:nth-child(2n) { transform: none; } }
</style>
