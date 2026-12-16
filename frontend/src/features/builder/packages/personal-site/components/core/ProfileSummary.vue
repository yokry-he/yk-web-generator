<script setup lang="ts">
import { packageImage } from '../../runtime/image'
import { computed, useId } from 'vue'

const props = withDefaults(defineProps<{ name?: string; role?: string; summary?: string; avatar?: string; avatarAlt?: string }>(), { name: '', role: '', summary: '', avatar: '', avatarAlt: '' })
const hasContent = computed(() => [props.name, props.role, props.summary].some((value) => value.trim() !== ''))
const hasTitle = computed(() => props.name.trim() !== '')
const titleId = useId()
</script>

<template>
  <section class="profile-summary" data-core-component="profile-summary" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Profile summary'">
    <template v-if="hasContent">
      <img v-if="avatar" class="profile-summary__avatar" :src="packageImage(avatar)" :alt="avatarAlt">
      <div class="profile-summary__content">
        <p v-if="role" class="profile-summary__role">{{ role }}</p>
        <h1 v-if="hasTitle" :id="titleId" class="profile-summary__name">{{ name }}</h1>
        <p class="profile-summary__summary">{{ summary }}</p>
      </div>
    </template>
    <p v-else class="profile-summary__empty" data-empty-state>Add your name, role, and a concise introduction.</p>
  </section>
</template>

<style scoped>
.profile-summary { display: grid; grid-template-columns: minmax(6rem, 9rem) minmax(0, 1fr); align-items: end; gap: clamp(1.25rem, 4vw, 3rem); padding-block: clamp(2rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.profile-summary__avatar { width: 100%; aspect-ratio: 1; flex: 0 0 auto; border-radius: var(--personal-image-radius, 1rem); object-fit: cover; filter: var(--personal-image-filter, none); background: var(--personal-color-surface, #f2f4f7); }
.profile-summary__role { margin: 0 0 .55rem; color: var(--personal-color-accent, #1769e0); font-family: var(--personal-font-mono, monospace); font-size: .8rem; letter-spacing: .06em; }
.profile-summary__name { margin: 0; max-width: 12ch; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2.5rem, 8vw, 6.5rem); line-height: .92; letter-spacing: -.055em; }
.profile-summary__summary { max-width: 58ch; margin: 1.5rem 0 0; color: var(--personal-color-muted, #5f6570); font-size: clamp(1rem, 1.6vw, 1.25rem); line-height: 1.65; }
.profile-summary__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); border-radius: var(--personal-radius-card, 1rem); color: var(--personal-color-muted, #5f6570); }
.profile-summary__role, .profile-summary__name, .profile-summary__summary, .profile-summary__empty { overflow-wrap: anywhere; }
@media (max-width: 39.99rem) { .profile-summary { grid-template-columns: 5rem minmax(0, 1fr); align-items: start; } .profile-summary__name { font-size: clamp(2.25rem, 13vw, 4rem); } }
</style>
