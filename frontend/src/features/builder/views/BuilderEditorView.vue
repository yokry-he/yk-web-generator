<script setup lang="ts">
defineProps<{ documentId: string }>()
</script>

<template>
  <section data-testid="builder-workspace" aria-label="页面搭建器">{{ documentId }}</section>
</template>
