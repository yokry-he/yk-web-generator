<script setup lang="ts">
import { computed, getCurrentInstance } from 'vue'
import { NSelect } from 'naive-ui'

import type { DataBinding } from '../core/types'
import type { InspectorField } from '../packages/types'
import type { DataBindingOption } from './dataBindings'

const props = withDefaults(defineProps<{
  field: InspectorField
  modelValue?: DataBinding
  options: DataBindingOption[]
  disabled?: boolean
  disabledReason?: string
}>(), { disabled: false, disabledReason: '' })

const emit = defineEmits<{ commit: [binding: DataBinding | null] }>()
const uid = getCurrentInstance()?.uid ?? 0
const controlId = `builder-data-binding-${uid}`
const helperId = `${controlId}-helper`
const selectOptions = computed(() => props.options.map((option) => ({
  label: option.label,
  value: JSON.stringify([option.binding.sourceId, option.binding.path]),
})))
const selectedValue = computed(() => props.modelValue === undefined
  ? null
  : JSON.stringify([props.modelValue.sourceId, props.modelValue.path]))

function commit(value: unknown): void {
  if (props.disabled) return
  if (value === null) {
    emit('commit', null)
    return
  }
  const index = selectOptions.value.findIndex((option) => option.value === value)
  if (index >= 0) emit('commit', props.options[index]!.binding)
}
</script>

<template>
  <div class="builder-inspector-field" :class="{ 'builder-inspector-field--disabled': disabled }">
    <label class="builder-inspector-field__label" :for="controlId">{{ field.label }}</label>
    <NSelect
      class="builder-inspector-field__control"
      :value="selectedValue"
      :options="selectOptions"
      :disabled="disabled"
      :input-props="{ id: controlId, 'aria-describedby': disabledReason || field.helperText ? helperId : undefined }"
      filterable
      clearable
      @update:value="commit"
    />
    <p v-if="disabledReason || field.helperText" :id="helperId" class="builder-inspector-field__helper">
      {{ disabledReason || field.helperText }}
    </p>
  </div>
</template>

<style scoped>
.builder-inspector-field {
  display: grid;
  gap: 0.375rem;
  min-width: 0;
}

.builder-inspector-field__label {
  color: var(--builder-panel-text, #29313d);
  font-size: 0.8125rem;
  font-weight: 600;
}

.builder-inspector-field__control {
  min-width: 0;
}

.builder-inspector-field__helper {
  margin: 0;
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.75rem;
  line-height: 1.4;
}

.builder-inspector-field--disabled {
  opacity: 0.78;
}
</style>
