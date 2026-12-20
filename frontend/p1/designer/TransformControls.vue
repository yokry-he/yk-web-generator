<script setup lang="ts">
import { computed, useId } from 'vue'
import { NButton, NInputNumber, NSelect, NSwitch, NTooltip } from 'naive-ui'
import { IconUndo } from '@arco-design/web-vue/es/icon'
import { deviceStyle } from './canvasStyle'
import { locate } from './engine'
import { replaceField } from './inspector'
import { resizeAnchors, type DesignNode, type DesignPage, type Device, type NodeStyle, type TransformStyle } from './model'

const props = defineProps<{
  node: DesignNode
  page: DesignPage
  device: Device
  values: NodeStyle
  local?: NodeStyle
}>()
type Field = keyof TransformStyle
const emit = defineEmits<{ change: [style: NodeStyle, continuous?: Field] }>()
const id = useId()
const positioned = computed(() => {
  if (props.values.position === 'absolute') return true
  const parent = locate(props.page.nodes, props.node.id)?.parent?.node
  return parent && deviceStyle(parent, props.device).freeLayout
})
const labels = ['左上', '上方', '右上', '左侧', '中心', '右侧', '左下', '下方', '右下']
const anchors = [{ value: 'auto', label: '跟随对边' }, ...resizeAnchors.map((value, i) => ({ value, label: labels[i] }))]
const fields = [
  { key: 'rotation', label: '旋转角度', min: -360, max: 360, unit: '°', fallback: 0 },
  { key: 'originX', label: '旋转中心 X', min: 0, max: 100, unit: '%', fallback: 50 },
  { key: 'originY', label: '旋转中心 Y', min: 0, max: 100, unit: '%', fallback: 50 },
  { key: 'aspectRatio', label: '宽高比', min: 0, max: 100, unit: ': 1', fallback: null },
  { key: 'lockAspect', label: '锁定宽高比' },
  { key: 'resizeAnchor', label: '缩放锚点' },
] as const
const visible = computed(() => fields.filter(({ key }) => {
  if (key === 'resizeAnchor') return positioned.value
  if (key === 'aspectRatio') return !props.values.heightMode || props.values.heightMode === 'auto'
  return true
}))
function set<K extends Field>(key: K, value: TransformStyle[K]) {
  if (props.local?.[key] === value) return
  emit('change', replaceField(props.local, key, value), typeof value === 'number' ? key : undefined)
}
function number(key: 'originX' | 'originY' | 'rotation' | 'aspectRatio', value: number | null) {
  if (value === null) return set(key, undefined)
  if (Number.isFinite(value)) set(key, key === 'aspectRatio' && value > 0 ? Math.max(0.01, value) : value)
}
function reset(key: Field) {
  document.getElementById(id + key)?.focus({ preventScroll: true })
  set(key, undefined)
}
</script>

<template>
  <div v-for="item in visible" :id="id + item.key" :key="item.key" class="inspector-row transform-field"
    v-memo="[values[item.key], local?.[item.key]]"
    tabindex="-1" role="group" :aria-label="item.label + '设置'">
    <div class="transform-label">
      {{ item.label }}
      <NTooltip v-if="local?.[item.key] !== undefined" :delay="250">
        <template #trigger>
          <NButton size="tiny" quaternary circle :aria-label="'恢复默认或继承：' + item.label" @click="reset(item.key)">
            <template #icon><IconUndo /></template>
          </NButton>
        </template>
        恢复默认或继承：{{ item.label }}
      </NTooltip>
    </div>
    <NSwitch v-if="item.key === 'lockAspect'" size="small" class="transform-lock" :aria-label="item.label"
      :value="values.lockAspect ?? false" @update:value="set('lockAspect', $event)" />
    <NSelect v-else-if="item.key === 'resizeAnchor'" size="small" :aria-label="item.label" :options="anchors"
      :value="values.resizeAnchor ?? 'auto'" @update:value="set('resizeAnchor', $event)" />
    <NInputNumber v-else size="small" :min="item.min" :max="item.max" :step="item.key === 'aspectRatio' ? 0.1 : 1"
      :input-props="{ 'aria-label': item.label, inputmode: 'decimal' }" placeholder="自动"
      :value="values[item.key] ?? item.fallback" :show-button="false" :update-value-on-input="false"
      @update:value="number(item.key, $event)">
      <template #suffix>{{ item.unit }}</template>
    </NInputNumber>
  </div>
</template>

<style scoped>
.transform-field {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: 96px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
.transform-label {
  display: flex;
  align-items: center;
  gap: 3px;
}
.transform-lock {
  justify-self: end;
}
@container (max-width: 245px) {
  .transform-field {
    grid-template-columns: minmax(0, 1fr);
  }
  .transform-lock {
    justify-self: start;
  }
}
</style>
