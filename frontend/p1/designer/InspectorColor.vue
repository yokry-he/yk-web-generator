<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { NButton, NColorPicker, NInput } from 'naive-ui'
import { normalizeColor } from './inspector'
import { colorShelf, readColor } from './colorShelf'
import InspectorColorTools from './InspectorColorTools.vue'

const props = defineProps<{ label: string; value?: string; placeholder: string; context?: string }>()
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
  if (!next) return
  colorShelf.value.remember(next)
  emit('change', next)
}
// 拖动期间实时预览，松手才记入最近颜色；点预设色不触发 complete，关闭时补记。
let pending: string | null = null
const pickerKey = ref(0)
const generation = ref(0)
let pickerUsed = false
// 拾色器拖动会监听 document，关闭后也可能收到上一轮的移动和松手事件。
// 仅更换实际打开过的拾色器，普通改选复用整行控件。
const pickerHandlers = computed(() => {
  const current = generation.value
  return {
    'update:show'(shown: boolean) {
      if (current !== generation.value) return
      if (shown) pickerUsed = true
      open.value = shown
    },
    'update:value'(value: string | null) {
      if (current !== generation.value) return
      const next = normalizeColor(value)
      if (!next) return
      pickerUsed = true
      pending = next
      emit('change', next)
    },
    complete() {
      if (current === generation.value) finish()
    },
  }
})
function clearContext() {
  generation.value++
  if (pickerUsed) pickerKey.value++
  pickerUsed = false
  pending = null
  open.value = false
  reset()
}
watch(() => props.context, clearContext, { flush: 'sync' })
onBeforeUnmount(clearContext)
function finish() {
  if (pending) colorShelf.value.remember(pending)
  pending = null
}
watch(open, (shown) => { if (!shown) finish() })
function edit(value: string) {
  draft.value = value
  pick(readColor(value))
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
      :key="pickerKey"
      :show="open"
      :value="color"
      :modes="['hex']"
      :show-alpha="false"
      :swatches="swatches"
      placement="bottom-end"
      v-on="pickerHandlers"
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
      class="inspector-hex"
      :input-props="{ 'aria-label': label + '十六进制值', spellcheck: false, autocomplete: 'off' }"
      :value="draft ?? color ?? ''"
      :placeholder="placeholder"
      @update:value="edit"
      @blur="reset"
      @keydown="onInputKeydown"
    />
    <InspectorColorTools :label="label" :color="color" :context="context" @pick="pick" />
  </div>
</template>

<style scoped>
.inspector-color {
  display: grid;
  min-width: 0;
  grid-template-columns: 28px minmax(0, 1fr) 28px;
  gap: 4px;
  align-items: center;
  container-type: inline-size;
}
.inspector-color-trigger {
  width: 28px;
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
@container (max-width: 145px) {
  .inspector-hex {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .inspector-color-trigger {
    grid-column: 1 / 3;
    width: 100%;
  }
  .inspector-swatch {
    width: 42px;
  }
}
</style>
