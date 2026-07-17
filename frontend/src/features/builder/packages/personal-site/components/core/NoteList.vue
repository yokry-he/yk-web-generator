<script setup lang="ts">
import { computed, useId } from 'vue'
import { RouterLink } from 'vue-router'

interface Note { slug: string; title: string; excerpt: string; date: string }
const props = withDefaults(defineProps<{ heading?: string; notes?: Note[] }>(), { heading: '', notes: () => [] })
const hasContent = computed(() => props.heading.trim() !== '' || props.notes.length > 0)
const hasTitle = computed(() => props.heading.trim() !== '')
const titleId = useId()
const noteRoute = (slug: string) => ({ path: '/notes', query: { note: slug } })
const isISODate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
</script>

<template>
  <section class="note-list" data-core-component="note-list" data-static-fallback :aria-labelledby="hasTitle ? titleId : undefined" :aria-label="hasTitle ? undefined : 'Note list'">
    <template v-if="hasContent">
      <h2 v-if="hasTitle" :id="titleId" class="note-list__heading">{{ heading }}</h2>
      <ol v-if="notes.length > 0" class="note-list__items">
        <li v-for="note in notes" :key="note.slug" class="note-list__item">
          <article class="note-list__article">
            <time v-if="isISODate(note.date)" class="note-list__date" :datetime="note.date">{{ note.date }}</time>
            <span v-else class="note-list__date">{{ note.date }}</span>
            <div class="note-list__body">
              <h3 class="note-list__title"><RouterLink class="note-list__link" :to="noteRoute(note.slug)">{{ note.title }}</RouterLink></h3>
              <p class="note-list__excerpt">{{ note.excerpt }}</p>
            </div>
          </article>
        </li>
      </ol>
      <p v-else class="note-list__empty" data-empty-state>Add a note to share your working ideas.</p>
    </template>
    <p v-else class="note-list__empty" data-empty-state>Add a note to share your working ideas.</p>
  </section>
</template>

<style scoped>
.note-list { padding-block: clamp(2.5rem, 7vw, 6rem); color: var(--personal-color-text, #17191f); }
.note-list__heading { margin: 0 0 2.5rem; font-family: var(--personal-font-display, sans-serif); font-size: clamp(2rem, 5vw, 4.25rem); letter-spacing: -.05em; }
.note-list__items { margin: 0; padding: 0; list-style: none; }
.note-list__item { border-top: 1px solid var(--personal-color-border, #d7d9df); }
.note-list__article { display: grid; grid-template-columns: 8rem minmax(0, 1fr); gap: 1.5rem; padding-block: 1.75rem; }
.note-list__date { color: var(--personal-color-muted, #5f6570); font-family: var(--personal-font-mono, monospace); font-size: .78rem; }
.note-list__title { margin: 0; font-family: var(--personal-font-display, sans-serif); font-size: clamp(1.25rem, 2.5vw, 2rem); }
.note-list__link { color: inherit; text-decoration: none; }
.note-list__link:hover { color: var(--personal-color-accent, #1769e0); }
.note-list__link:focus-visible { border-radius: var(--personal-radius-control, .35rem); outline: 3px solid var(--personal-color-focus, #1769e0); outline-offset: 3px; }
.note-list__excerpt { max-width: 62ch; margin: .75rem 0 0; color: var(--personal-color-muted, #5f6570); line-height: 1.65; }
.note-list__empty { margin: 0; padding: 2rem; border: 1px dashed var(--personal-color-border, #d7d9df); color: var(--personal-color-muted, #5f6570); }
.note-list__heading, .note-list__date, .note-list__title, .note-list__excerpt, .note-list__empty { overflow-wrap: anywhere; }
@media (max-width: 39.99rem) { .note-list__article { grid-template-columns: 1fr; gap: .6rem; } }
</style>
