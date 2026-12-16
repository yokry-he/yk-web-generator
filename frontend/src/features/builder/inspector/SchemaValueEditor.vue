<script setup lang="ts">
import { computed, ref, onBeforeUnmount, watch } from 'vue'
import { builderT } from '../builderI18n'
import { isInlineImage } from '../core/inlineImage'
import { readImage } from './readImage'
import { NButton, NInput, NInputNumber, NSelect, NSwitch } from 'naive-ui'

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

const imageError = ref(false)
const reading = ref(false)
let imageRequest = 0
function invalidateImage() {
  imageRequest++
  reading.value = false
  imageError.value = false
}
watch(() => [props.modelValue, props.label, props.disabled], invalidateImage)
onBeforeUnmount(invalidateImage)

async function replaceImage(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || props.disabled) return
  const request = ++imageRequest
  imageError.value = false
  reading.value = true
  try {
    const src = await readImage(file)
    if (request === imageRequest && !props.disabled) emit('update:modelValue', src)
  } catch {
    if (request === imageRequest) imageError.value = true
  } finally {
    if (request === imageRequest) reading.value = false
  }
}

function moveItem(index: number, offset: number) {
  const items = listValue()
  const target = index + offset
  if (props.disabled || target < 0 || target >= items.length) return
  items.splice(target, 0, ...items.splice(index, 1))
  emit('update:modelValue', items)
}

function assetOptions(schema: ComponentPropertySchema): Array<{ label: string; value: string }> {
  if (schema.kind !== 'asset') return []
  return props.assets
    .filter((asset) => assetKindCompatible(schema.kinds, asset.kind))
    .map((asset) => ({ label: asset.id, value: asset.path }))
}

const selectOptions = computed(() => {
  const options = assetOptions(props.schema)
  if (typeof props.modelValue === 'string' && isInlineImage(props.modelValue)) {
    options.unshift({ label: builderT('builder.image.custom'), value: props.modelValue })
  }
  return options
})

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

const fields = computed<Record<string, BuilderJsonValue>>(() => {
  return props.modelValue !== null && typeof props.modelValue === 'object' && !Array.isArray(props.modelValue)
    ? props.modelValue
    : {}
})

const list = computed(() => Array.isArray(props.modelValue) ? props.modelValue : [])

function listValue(): BuilderJsonValue[] {
  return [...list.value]
}

function updateObjectField(key: string, value: BuilderJsonValue): void {
  const next = { ...fields.value }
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
  const entry = defaultValue(props.schema.item, next.length + 1)
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    for (const key of ['slug', 'id']) {
      if (typeof entry[key] !== 'string') continue
      let number = next.length + 1
      const used = new Set(next.map(item => item && typeof item === 'object' && !Array.isArray(item) ? item[key] : null))
      while (used.has('item-' + number)) number++
      entry[key] = 'item-' + number
    }
  }
  next.push(entry)
  emit('update:modelValue', next)
}

function removeItem(index: number): void {
  const next = listValue()
  next.splice(index, 1)
  emit('update:modelValue', next)
}
</script>

<template>
  <fieldset :data-field-label="label" class="builder-schema-value" :disabled="disabled">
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
    <template v-else-if="schema.kind === 'asset'">
      <img v-if="schema.kinds.includes('image') && typeof modelValue === 'string' && modelValue" :src="modelValue" alt="" class="builder-image-preview">
      <NSelect
        :value="typeof modelValue === 'string' ? modelValue : null"
        :options="selectOptions"
        filterable
        :aria-label="label"
        @update:value="emit('update:modelValue', $event)"
      />
      <label v-if="schema.kinds.includes('image')" class="builder-file-label">
        {{ builderT('builder.image.replace') }}
        <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="disabled || reading" @change="replaceImage">
      </label>
      <small v-if="reading" role="status">{{ builderT('builder.image.reading') }}</small>
      <small v-if="imageError" role="alert">{{ builderT('builder.image.error') }}</small>
    </template>
    <template v-else-if="schema.kind === 'object'">
      <SchemaValueEditor
        v-for="(childSchema, key) in schema.fields"
        :key="key"
        :schema="childSchema"
        :model-value="fields[key]"
        :label="String(key)"
        :assets="assets"
        :disabled="disabled"
        @update:model-value="updateObjectField(String(key), $event)"
      />
    </template>
    <template v-else>
      <div v-for="(item, index) in list" :key="index" class="builder-schema-value__item">
        <SchemaValueEditor
          :schema="schema.item"
          :model-value="item"
          :label="`${label} ${index + 1}`"
          :assets="assets"
          :disabled="disabled"
          @update:model-value="updateListItem(index, $event)"
        />
        <div class="builder-list-actions">
          <NButton data-move-up size="small" :disabled="disabled || index === 0" @click="moveItem(index, -1)">{{ builderT('builder.list.up') }}</NButton>
          <NButton data-move-down size="small" :disabled="disabled || index + 1 === list.length" @click="moveItem(index, 1)">{{ builderT('builder.list.down') }}</NButton>
          <NButton size="small" :disabled="disabled" @click="removeItem(index)">删除 {{ index + 1 }}</NButton>
        </div>
      </div>
      <NButton data-add-item size="small" :disabled="disabled || list.length >= schema.maxItems" @click="addItem">添加</NButton>
    </template>
  </fieldset>
</template>

<style scoped>
.builder-schema-value { display: grid; gap: 0.5rem; min-width: 0; margin: 0; padding: 0.5rem; border: 1px solid var(--builder-muted-border, #c6ccd5); }
.builder-schema-value__label { padding-inline: 0.25rem; font-size: 0.75rem; font-weight: 600; }
.builder-schema-value__item { display: grid; gap: 0.375rem; }
.builder-image-preview { width: 100%; max-height: 8rem; object-fit: contain; }
.builder-file-label { display:grid; gap:.25rem; font-size:.8rem; }
.builder-file-label input { max-width: 100%; }
.builder-list-actions { display:flex; flex-wrap:wrap; gap:.25rem; }
</style>
