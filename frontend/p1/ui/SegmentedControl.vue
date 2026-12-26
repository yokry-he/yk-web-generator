<script setup lang="ts" generic="T extends string">
import ChoiceCards from './ChoiceCards.vue'
import type { Component } from 'vue'

const props = defineProps<{
  options: readonly { value: T; label: string; icon?: Component }[]
  label: string
}>()
const value = defineModel<T>({ required: true })
function icon(key: T) {
  return props.options.find((item) => item.value === key)?.icon
}
</script>

<template>
  <ChoiceCards v-model="value" :options="options" :label="label" variant="segment">
    <template #default="{ value: key }">
      <component :is="icon(key)" v-if="icon(key)" class="yk-segment-icon" aria-hidden="true" />
    </template>
  </ChoiceCards>
</template>

<style scoped>
.yk-segment-icon {
  width: 15px;
  height: 15px;
  flex: none;
}
@media (max-width: 380px) {
  .yk-segment-icon {
    display: none;
  }
}
</style>
