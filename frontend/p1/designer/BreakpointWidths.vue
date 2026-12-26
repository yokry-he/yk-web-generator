<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NInputNumber, NModal } from 'naive-ui'
import type { Breakpoints, Device } from './model'
import { devices, previewPresets, validWidth, type PreviewWidths } from './breakpointPreview'

const props = defineProps<{ widths: PreviewWidths; limits?: Breakpoints }>()
const emit = defineEmits<{ apply: [widths: PreviewWidths]; close: [] }>()
const shown = ref(true)
const presets = computed(() => previewPresets(props.limits))
const draft = ref<Record<Device, number | null>>({ ...props.widths })
const invalid = computed(() => devices.find((device) => !validWidth(draft.value[device], presets.value[device])))

function fill(edge?: 'mobile' | 'tablet') {
  const { mobile, tablet, desktop } = presets.value
  draft.value = {
    mobile: edge === 'mobile' ? mobile.max : mobile.width,
    tablet: edge === 'mobile' ? tablet.min : edge === 'tablet' ? tablet.max : tablet.width,
    desktop: edge === 'tablet' ? desktop.min : desktop.width,
  }
}
function apply() {
  const { mobile, tablet, desktop } = draft.value
  if (invalid.value || mobile === null || tablet === null || desktop === null) return
  emit('apply', { mobile, tablet, desktop })
  shown.value = false
}
</script>

<template>
  <NModal v-model:show="shown" transform-origin="center" @after-leave="emit('close')">
    <div class="width-editor" role="dialog" aria-modal="true" aria-label="预览宽度组合" data-canvas-key-scope>
      <form class="width-form" @submit.prevent="apply">
        <strong class="width-title">预览宽度组合</strong>
        <div class="width-options">
          <NButton size="small" @click="fill()">默认</NButton>
          <NButton size="small" @click="fill('mobile')">手机边界</NButton>
          <NButton size="small" @click="fill('tablet')">平板边界</NButton>
        </div>
        <label v-for="device in devices" :key="device" class="width-row">
          <span>{{ presets[device].label }}
            <span class="width-range">{{ presets[device].min }}–{{ presets[device].max }} px</span>
          </span>
          <NInputNumber v-model:value="draft[device]" class="width-value"
            :input-props="{ 'aria-label': presets[device].label + '自定义宽度' }"
            :status="invalid === device ? 'error' : undefined" />
        </label>
        <span v-if="invalid" role="alert" class="width-error">{{ presets[invalid].label }}宽度须为范围内的整数</span>
        <span v-else class="width-note">仅预览，本机记忆，不改变项目断点。</span>
        <div class="width-actions">
          <NButton @click="shown = false">取消</NButton>
          <NButton type="primary" attr-type="submit" :disabled="!!invalid">应用组合</NButton>
        </div>
      </form>
    </div>
  </NModal>
</template>

<style scoped>
.width-form {
  display: grid;
  gap: 12px;
}
.width-editor {
  width: min(368px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  overflow: auto;
  box-sizing: border-box;
  padding: 16px;
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
}
.width-title { font-size: 16px; }
.width-row, .width-options, .width-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.width-actions { justify-content: flex-end; }
.width-value { width: 138px; }
.width-range, .width-note { display: block; color: var(--muted); font-size: 12px; }
.width-error { color: var(--danger, #be3542); }
</style>
