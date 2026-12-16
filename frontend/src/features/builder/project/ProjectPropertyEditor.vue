<script setup lang="ts">
import { NSelect } from 'naive-ui'
import { i18n } from '../../../i18n'
import type { AssetDescriptor, ComponentPropertySchema } from '../core/registry'
import type { BuilderJsonValue } from '../core/types'
import SchemaValueEditor from '../inspector/SchemaValueEditor.vue'
import { projectT } from './authoring'

defineProps<{
  schema: ComponentPropertySchema
  modelValue: BuilderJsonValue | undefined
  label: string
  assets: readonly AssetDescriptor[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: BuilderJsonValue] }>()

function optionLabel(value: string) {
  return i18n.global.te('studio.projectComponent.option.' + value) ? projectT('option.' + value) : value
}
</script>

<template>
  <label v-if="schema.kind === 'enum'" class="project-form__label">
    {{ label }}
    <NSelect :value="typeof modelValue === 'string' ? modelValue : null" :aria-label="label"
      :disabled="disabled" :options="schema.values.map(value => ({ label: optionLabel(value), value }))"
      @update:value="emit('update:modelValue', $event)" />
  </label>
  <SchemaValueEditor v-else :schema="schema" :model-value="modelValue" :assets="assets" :label="label" :disabled="disabled"
    @update:model-value="emit('update:modelValue', $event)" />
</template>

<style scoped src="./projectForm.css"></style>
