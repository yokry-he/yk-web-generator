<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ text: string; level: string }>()
const tag = computed(() => ['h1', 'h2', 'h3', 'h4'].includes(props.level) ? props.level : 'h2')
</script>

<template>
  <component :is="tag" class="personal-heading" :data-level="tag" data-personal-primitive data-static-fallback>{{ text }}</component>
</template>

<style scoped>
.personal-heading {
  margin: 0;
  color: var(--personal-color-text, #18212a);
  font-family: var(--personal-font-display, inherit);
  font-size: clamp(1.4rem, 4cqi, 2.6rem);
  line-height: 1.25;
  letter-spacing: -.025em;
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.personal-heading[data-level="h1"] { max-inline-size: 24ch; font-size: clamp(2rem, 6cqi, 4.25rem); line-height: 1.12; }
.personal-heading[data-level="h3"] { font-size: clamp(1.15rem, 3cqi, 1.75rem); }
.personal-heading[data-level="h4"] { font-size: clamp(1.05rem, 2.5cqi, 1.35rem); }
</style>
