<script setup lang="ts">
import { NButton, NTooltip } from 'naive-ui'
defineOptions({ inheritAttrs: false })
defineProps<{ label: string }>()
</script>

<template>
  <NTooltip :delay="350">
    <template #trigger>
      <NButton quaternary class="icon-tool" :aria-label="label" v-bind="$attrs">
        <template #icon><slot /></template>
      </NButton>
    </template>
    {{ label }}
  </NTooltip>
</template>
