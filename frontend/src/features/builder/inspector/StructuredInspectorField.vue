<script setup lang="ts">
import type { ComponentPropertySchema } from '../core/registry'
import type { BuilderJsonValue } from '../core/types'
import type { InspectorField } from '../packages/types'
import SchemaValueEditor from './SchemaValueEditor.vue'

defineProps<{
  field: Extract<InspectorField, { kind: 'asset' | 'object' | 'list' }>
  schema: ComponentPropertySchema
  modelValue: BuilderJsonValue | undefined
  assetOptions: Array<{ label: string; value: string }>
  disabled?: boolean
}>()
const emit = defineEmits<{ commit: [value: BuilderJsonValue] }>()
</script>

<template>
  <div class="builder-structured-field" :data-structured-kind="field.kind">
    <SchemaValueEditor
      :schema="schema"
      :model-value="modelValue"
      :label="field.label"
      :asset-options="assetOptions"
      :disabled="disabled"
      @update:model-value="emit('commit', $event)"
    />
  </div>
</template>

<style scoped>
.builder-structured-field { display: grid; min-width: 0; }
</style>
