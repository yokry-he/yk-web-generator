<script setup lang="ts">
defineProps<{ flow?: 'columns' | 'stack'; gap?: number }>()
</script>

<template>
  <div class="personal-layout-grid" :data-flow="flow ?? 'stack'" :style="{ '--grid-default-gap': gap === undefined ? undefined : gap + 'px' }" data-personal-layout data-static-fallback>
    <slot />
  </div>
</template>

<style scoped>
.personal-layout-grid {
  display: grid;
  min-inline-size: 0;
  gap: var(--personal-section-gap, var(--grid-default-gap, 0px));
}
.personal-layout-grid[data-flow="columns"] {
  grid-template-columns: repeat(var(--personal-content-columns, 1), minmax(0, 1fr));
  gap: var(--personal-section-gap, var(--grid-default-gap, 1rem));
}
@container site-page (min-width: 48rem) {
  .personal-layout-grid[data-flow="columns"] {
    grid-template-columns: repeat(var(--personal-content-columns, 2), minmax(0, 1fr));
  }
}
</style>
