<script setup lang="ts">
import { computed, getCurrentInstance, onBeforeUnmount, ref, watch } from 'vue'
import { NInput, NSelect, NSwitch } from 'naive-ui'

import type { BuilderJsonValue } from '../core/types'
import type { InspectorField } from '../packages/types'
import { formatInspectorValue, inspectorValuesEqual, parseInspectorDraft } from './value'

const props = withDefaults(defineProps<{
  field: InspectorField
  modelValue: BuilderJsonValue | undefined
  disabled?: boolean
  disabledReason?: string
}>(), {
  disabled: false,
  disabledReason: '',
})

const emit = defineEmits<{
  commit: [value: string | number | boolean]
}>()

const uid = getCurrentInstance()?.uid ?? 0
const controlId = `builder-inspector-field-${uid}`
const labelId = `${controlId}-label`
const helperId = `${controlId}-helper`
const errorId = `${controlId}-error`
const draft = ref(formatInspectorValue(props.field, props.modelValue))
const dirty = ref(false)
const focused = ref(false)
const composing = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let hasPendingAcknowledgement = false
let lastEmittedValue: string | number | boolean | undefined

const parsedDraft = computed(() => parseInspectorDraft(props.field, draft.value))
const errorMessage = computed(() =>
  !props.disabled && (props.field.kind === 'text' || props.field.kind === 'number')
    ? parsedDraft.value.ok ? '' : parsedDraft.value.error
    : '',
)
const describedBy = computed(() => {
  if (errorMessage.value) return errorId
  if (props.disabledReason || props.field.helperText) return helperId
  return undefined
})

function clearTimer(): void {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function commitDraft(): void {
  clearTimer()
  if (props.disabled || composing.value) return
  const parsed = parseInspectorDraft(props.field, draft.value)
  if (!parsed.ok) return
  if (typeof parsed.value !== 'string' && typeof parsed.value !== 'number' && typeof parsed.value !== 'boolean') return
  const baseline = hasPendingAcknowledgement ? lastEmittedValue : props.modelValue
  if (!inspectorValuesEqual(parsed.value, baseline)) {
    emit('commit', parsed.value)
    hasPendingAcknowledgement = true
    lastEmittedValue = parsed.value
  }
  dirty.value = false
}

function scheduleCommit(): void {
  clearTimer()
  if (props.disabled || composing.value || !parsedDraft.value.ok) return
  timer = setTimeout(commitDraft, 300)
}

function updateDraft(value: string): void {
  draft.value = value
  dirty.value = true
  scheduleCommit()
}

function handleFocus(): void {
  focused.value = true
}

function handleBlur(): void {
  focused.value = false
  commitDraft()
}

function handleCompositionStart(): void {
  composing.value = true
  clearTimer()
}

function handleCompositionEnd(): void {
  composing.value = false
  scheduleCommit()
}

function commitImmediate(value: unknown): void {
  if (props.disabled) return
  const parsed = parseInspectorDraft(props.field, value)
  if (
    parsed.ok &&
    (typeof parsed.value === 'string' || typeof parsed.value === 'number' || typeof parsed.value === 'boolean') &&
    !inspectorValuesEqual(parsed.value, props.modelValue)
  ) emit('commit', parsed.value)
}

watch(
  () => props.modelValue,
  (value) => {
    clearTimer()
    dirty.value = false
    hasPendingAcknowledgement = false
    lastEmittedValue = undefined
    draft.value = formatInspectorValue(props.field, value)
  },
)

watch(
  () => props.field,
  (field) => {
    clearTimer()
    dirty.value = false
    hasPendingAcknowledgement = false
    lastEmittedValue = undefined
    draft.value = formatInspectorValue(field, props.modelValue)
  },
)

onBeforeUnmount(clearTimer)
</script>

<template>
  <div class="builder-inspector-field" :class="{ 'builder-inspector-field--disabled': disabled }">
    <label v-if="field.kind !== 'boolean'" class="builder-inspector-field__label" :for="controlId">
      {{ field.label }}
    </label>
    <span v-else :id="labelId" class="builder-inspector-field__label">
      {{ field.label }}
    </span>

    <NInput
      v-if="field.kind === 'text' || field.kind === 'number'"
      class="builder-inspector-field__control"
      :value="draft"
      :disabled="disabled"
      :input-props="{
        id: controlId,
        'aria-invalid': errorMessage ? 'true' : 'false',
        'aria-describedby': describedBy,
        inputmode: field.kind === 'number' ? 'decimal' : 'text',
      }"
      @update:value="updateDraft"
      @focus="handleFocus"
      @blur="handleBlur"
      @compositionstart="handleCompositionStart"
      @compositionend="handleCompositionEnd"
    />
    <NSelect
      v-else-if="field.kind === 'select'"
      class="builder-inspector-field__control"
      :value="typeof modelValue === 'string' ? modelValue : null"
      :options="field.options"
      filterable
      :disabled="disabled"
      :input-props="{ id: controlId, 'aria-describedby': describedBy }"
      @update:value="commitImmediate"
    />
    <NSwitch
      v-else
      class="builder-inspector-field__control"
      :value="modelValue === true"
      :disabled="disabled"
      :aria-labelledby="labelId"
      :aria-describedby="describedBy"
      @update:value="commitImmediate"
    />

    <p v-if="errorMessage" :id="errorId" class="builder-inspector-field__error" role="alert">
      {{ errorMessage }}
    </p>
    <p
      v-else-if="disabledReason || field.helperText"
      :id="helperId"
      class="builder-inspector-field__helper"
    >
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

.builder-inspector-field__error,
.builder-inspector-field__helper {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.4;
}

.builder-inspector-field__error {
  color: var(--builder-error-text, #8f2630);
}

.builder-inspector-field__helper {
  color: var(--builder-muted-text, #5c6675);
}

.builder-inspector-field--disabled {
  opacity: 0.78;
}
</style>
