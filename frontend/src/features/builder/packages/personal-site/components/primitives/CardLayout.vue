<script setup lang="ts">
defineProps<{ tone: 'surface' | 'outline' | 'accent'; spacing: 'compact' | 'regular' | 'spacious' }>()
</script>

<template>
  <div class="personal-card" :data-tone="tone" :data-spacing="spacing" data-personal-primitive data-static-fallback>
    <slot />
  </div>
</template>

<style scoped>
.personal-card {
  --card-inset: clamp(1.1rem, 3cqi, 2rem);
  display: grid;
  align-content: start;
  grid-template-columns: minmax(0, 1fr);
  gap: clamp(.75rem, 1.5cqi, 1.25rem);
  box-sizing: border-box;
  min-inline-size: 0;
  min-block-size: 4rem;
  padding: var(--card-inset);
  color: var(--personal-color-text, #18212a);
  border: 1px solid var(--personal-color-border, #d6dcd9);
  border-radius: var(--personal-radius-card, 1rem);
  background: var(--personal-color-surface, #f4f6f4);
  container-type: inline-size;
}
.personal-card[data-spacing="compact"] { --card-inset: .875rem; }
.personal-card[data-spacing="spacious"] { --card-inset: clamp(1.4rem, 5cqi, 3rem); }
.personal-card[data-tone="outline"] { background: transparent; }
.personal-card[data-tone="accent"] {
  border-color: color-mix(in srgb, var(--personal-color-accent) 45%, var(--personal-color-border));
  background: color-mix(in srgb, var(--personal-color-accent) 9%, var(--personal-color-surface));
}
</style>
