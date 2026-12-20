<script setup lang="ts">
import { NButton, NTooltip } from 'naive-ui'
defineOptions({ inheritAttrs: false })
defineProps<{ name: string; active?: boolean; disabled?: boolean }>()
</script>

<template>
  <NTooltip :delay="380">
    <template #trigger>
      <NButton v-bind="$attrs" quaternary class="v2-tool" :aria-label="name"
        :disabled="disabled" :aria-pressed="active" :type="active ? 'primary' : 'default'">
        <slot />
      </NButton>
    </template>
    {{ name }}
  </NTooltip>
</template>
