<script setup lang="ts">
defineProps<{ text: string }>()
</script>

<template>
  <p class="personal-paragraph" data-personal-primitive data-static-fallback>{{ text }}</p>
</template>

<style scoped>
.personal-paragraph {
  max-inline-size: 65ch;
  margin: 0;
  color: var(--personal-color-text, #18212a);
  font: inherit;
  line-height: 1.8;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
