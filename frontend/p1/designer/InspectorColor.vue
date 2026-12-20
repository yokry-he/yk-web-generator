<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NColorPicker, NInput } from 'naive-ui'
import { normalizeColor } from './inspector'

const props = defineProps<{ label: string; value?: string; placeholder: string }>()
const emit = defineEmits<{ change: [value: string] }>()
const swatches = ['#171e2d', '#616d81', '#e6e9f0', '#ffffff', '#335cec', '#007663', '#ba4537', '#f0b34a']
const open = ref(false)
const draft = ref<string>()
// 渐变终色的空字符串是显式关闭，取色器只接受合法颜色或 null。
const color = computed(() => normalizeColor(props.value ?? null))

// 只将完整的 RGB 值写入文档，未输完的颜色在失焦或撤销时回退。
function reset() {
  draft.value = undefined
}
watch(() => props.value, reset)
function pick(value: string | null) {
  const next = normalizeColor(value)
  if (next) emit('change', next)
}
function edit(value: string) {
  draft.value = value
  pick(value.startsWith('#') ? value : '#' + value)
}
function onTriggerKeydown(event: KeyboardEvent) {
  if (!open.value) return
  if (event.key === 'Escape') event.stopPropagation()
  if (event.key === 'Escape' || event.key === 'Tab') open.value = false
}
function onInputKeydown(event: KeyboardEvent) {
  if (event.isComposing || draft.value === undefined) return
  if (event.key === 'Escape') event.stopPropagation()
  if (event.key === 'Escape' || event.key === 'Enter') reset()
}
</script>

<template>
  <div class="inspector-color">
    <NColorPicker
      v-model:show="open"
      :value="color"
      :modes="['hex']"
      :show-alpha="false"
      :swatches="swatches"
      placement="bottom-end"
      @update:value="pick"
    >
      <template #trigger="{ onClick, ref: triggerRef }">
        <NButton
          :ref="triggerRef"
          size="small"
          class="inspector-color-trigger"
          :aria-label="label"
          :aria-expanded="open"
          :title="label"
          @click="open ? (open = false) : onClick()"
          @keydown="onTriggerKeydown"
        >
          <span
            class="inspector-swatch"
            :class="{ 'inspector-empty': !color }"
            :style="{ backgroundColor: color ?? undefined }"
          />
        </NButton>
      </template>
    </NColorPicker>
    <NInput
      size="small"
      :input-props="{ 'aria-label': label + '十六进制值', spellcheck: false, autocomplete: 'off' }"
      :value="draft ?? color ?? ''"
      :placeholder="placeholder"
      @update:value="edit"
      @blur="reset"
      @keydown="onInputKeydown"
    />
  </div>
</template>

<style scoped>
.inspector-color {
  display: grid;
  min-width: 0;
  grid-template-columns: 32px minmax(0, 1fr);
  gap: 6px;
  align-items: center;
}
.inspector-color-trigger {
  width: 32px;
  height: 28px;
  padding: 0;
}
.inspector-swatch {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ink) 15%, transparent);
}
.inspector-empty {
  background: linear-gradient(135deg, transparent 45%, var(--muted) 47% 53%, transparent 55%);
}
</style>
