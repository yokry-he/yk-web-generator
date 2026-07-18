<script setup lang="ts">
import { NButton, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'

import { cloneBuilderValue } from '../core/commands'
import { assetKindCompatible, type AssetDescriptor, type ComponentPropertySchema } from '../core/registry'
import type { BuilderJsonValue } from '../core/types'

const props = defineProps<{
  schema: ComponentPropertySchema
  modelValue: BuilderJsonValue | undefined
  label: string
  assets: readonly AssetDescriptor[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: BuilderJsonValue] }>()

function assetOptions(schema: ComponentPropertySchema): Array<{ label: string; value: string }> {
  if (schema.kind !== 'asset') return []
  return props.assets
    .filter((asset) => assetKindCompatible(schema.kinds, asset.kind))
    .map((asset) => ({ label: asset.id, value: asset.path }))
}

function defaultValue(schema: ComponentPropertySchema, ordinal = 1): BuilderJsonValue {
  switch (schema.kind) {
    case 'text': return schema.required ? `New item ${ordinal}` : ''
    case 'number': return schema.min
    case 'boolean': return false
    case 'enum': return schema.values[0] ?? ''
    case 'asset': return assetOptions(schema)[0]?.value ?? ''
    case 'list': return []
    case 'object': return Object.fromEntries(Object.entries(schema.fields).map(([key, child]) => [key, defaultValue(child, ordinal)]))
  }
}

function objectValue(): Record<string, BuilderJsonValue> {
  return props.modelValue !== null && typeof props.modelValue === 'object' && !Array.isArray(props.modelValue)
    ? cloneBuilderValue(props.modelValue)
    : {}
}

function listValue(): BuilderJsonValue[] {
  return Array.isArray(props.modelValue) ? cloneBuilderValue(props.modelValue) : []
}

function updateObjectField(key: string, value: BuilderJsonValue): void {
  const next = objectValue()
  next[key] = value
  emit('update:modelValue', next)
}

function updateListItem(index: number, value: BuilderJsonValue): void {
  const next = listValue()
  next[index] = value
  emit('update:modelValue', next)
}

function addItem(): void {
  if (props.schema.kind !== 'list') return
  const next = listValue()
  if (next.length >= props.schema.maxItems) return
  next.push(defaultValue(props.schema.item, next.length + 1))
  emit('update:modelValue', next)
}

function removeItem(index: number): void {
  const next = listValue()
  next.splice(index, 1)
  emit('update:modelValue', next)
}
</script>

<template>
  <fieldset class="builder-schema-value" :disabled="disabled">
    <legend class="builder-schema-value__label">{{ label }}</legend>
    <NInput
      v-if="schema.kind === 'text'"
      :value="typeof modelValue === 'string' ? modelValue : ''"
      :maxlength="schema.maxLength"
      :aria-label="label"
      @update:value="emit('update:modelValue', $event)"
    />
    <NInputNumber
      v-else-if="schema.kind === 'number'"
      :value="typeof modelValue === 'number' ? modelValue : schema.min"
      :min="schema.min"
      :max="schema.max"
      :aria-label="label"
      @update:value="$event !== null && emit('update:modelValue', $event)"
    />
    <NSwitch
      v-else-if="schema.kind === 'boolean'"
      :value="modelValue === true"
      :aria-label="label"
      @update:value="emit('update:modelValue', $event)"
    />
    <NSelect
      v-else-if="schema.kind === 'enum'"
      :value="typeof modelValue === 'string' ? modelValue : null"
      :options="schema.values.map((value) => ({ label: value, value }))"
      :aria-label="label"
      @update:value="emit('update:modelValue', $event)"
    />
    <NSelect
      v-else-if="schema.kind === 'asset'"
      :value="typeof modelValue === 'string' ? modelValue : null"
      :options="assetOptions(schema)"
      filterable
      :aria-label="label"
      @update:value="emit('update:modelValue', $event)"
    />
    <template v-else-if="schema.kind === 'object'">
      <SchemaValueEditor
        v-for="(childSchema, key) in schema.fields"
        :key="key"
        :schema="childSchema"
        :model-value="objectValue()[key]"
        :label="String(key)"
        :assets="assets"
        :disabled="disabled"
        @update:model-value="updateObjectField(String(key), $event)"
      />
    </template>
    <template v-else>
      <div v-for="(item, index) in listValue()" :key="index" class="builder-schema-value__item">
        <SchemaValueEditor
          :schema="schema.item"
          :model-value="item"
          :label="`${label} ${index + 1}`"
          :assets="assets"
          :disabled="disabled"
          @update:model-value="updateListItem(index, $event)"
        />
        <NButton size="small" :disabled="disabled" @click="removeItem(index)">删除 {{ index + 1 }}</NButton>
      </div>
      <NButton size="small" :disabled="disabled || listValue().length >= schema.maxItems" @click="addItem">添加</NButton>
    </template>
  </fieldset>
</template>

<style scoped>
.builder-schema-value { display: grid; gap: 0.5rem; min-width: 0; margin: 0; padding: 0.5rem; border: 1px solid var(--builder-muted-border, #c6ccd5); }
.builder-schema-value__label { padding-inline: 0.25rem; font-size: 0.75rem; font-weight: 600; }
.builder-schema-value__item { display: grid; gap: 0.375rem; }
</style>
