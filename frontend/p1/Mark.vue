<script setup lang="ts">
import { marks, type Cover } from './studio'
defineProps<{ cover: Cover }>()
</script>
<template>
  <span aria-hidden="true" class="mark" :style="{ color: marks[cover][1], background: marks[cover][2] }">
    <component :is="marks[cover][0]" />
  </span>
</template>
