<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NInput, NInputNumber, NSlider } from 'naive-ui'
import { vSliderLabel } from './inspector'
import type { Command, DesignNode, Device } from './model'
import { deviceStyle } from './canvasStyle'
const props = defineProps<{ nodes: DesignNode[]; device: Device }>()
const emit = defineEmits<{ command: [command: Command] }>()
const prefix = ref('')
const draft = ref<number | null>(null)
const value = computed(() => {
  const values = new Set(props.nodes.map((n) => deviceStyle(n, props.device).opacity ?? 100))
  return values.size === 1 ? [...values][0] : null
})
watch([() => props.nodes, () => props.device], () => {
  prefix.value = ''
  draft.value = null
})
const name = (i: number) => prefix.value.trim() + ' ' + String(i + 1).padStart(2, '0')
function rename() {
  if (!prefix.value.trim()) return
  emit('command', {
    type: 'batch',
    commands: props.nodes.map((n, i) => ({ type: 'patch', id: n.id, patch: { name: name(i) } })),
  })
}
function change(opacity: number | null) {
  draft.value = null
  if (opacity === null || opacity === value.value) return
  const key = props.device === 'desktop' ? 'style' : props.device
  emit('command', {
    type: 'batch',
    commands: props.nodes.map((n) => ({ type: 'patch', id: n.id, patch: { [key]: { ...n[key], opacity } } })),
  })
}
</script>
<template>
  <div class="batch-panel">
    <div id="batch-opacity-label">不透明度</div>
    <div class="batch-line">
      <NSlider
        v-slider-label="'batch-opacity-label'"
        :value="draft ?? value ?? 100"
        @update:value="draft = $event"
        @dragend="change(draft)"
        @keyup="change(draft)"
        @blur="change(draft)"
      />
      <NInputNumber
        :value="draft ?? value"
        size="small"
        :min="0"
        :max="100"
        :show-button="false"
        :update-value-on-input="false"
        :input-props="{ 'aria-label': '批量不透明度' }"
        placeholder="混合"
        @update:value="change"
        ><template #suffix>%</template></NInputNumber
      >
    </div>
    <label for="batch-prefix">批量重命名</label>
    <div class="batch-line">
      <NInput
        v-model:value="prefix"
        placeholder="图层名称前缀"
        :maxlength="52"
        :input-props="{ id: 'batch-prefix', 'aria-label': '图层名称前缀' }"
        @keyup.enter="rename"
      />
      <NButton :disabled="!prefix.trim()" @click="rename">重命名</NButton>
    </div>
    <span v-if="prefix.trim()" class="batch-example">{{ name(0) }} … {{ name(nodes.length - 1) }}</span>
  </div>
</template>
<style scoped>
.batch-panel {
  display: grid;
  gap: 8px;
  color: var(--body);
  min-width: 0;
}
.batch-line {
  display: grid;
  align-items: center;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr) 82px;
}
.batch-example {
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
</style>
