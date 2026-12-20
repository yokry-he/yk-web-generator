<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NTooltip } from 'naive-ui'
import { IconClose, IconDelete, IconPlus, IconUndo } from '@arco-design/web-vue/es/icon'
import type { GradientStop, NodeStyle } from './model'
import type { LayerMergeKey } from './appearance'
import { gradientImage } from './appearanceStyle'
import { insertStop, maxGradientStops, validGradientStops } from './gradientLayers'
import { replaceField } from './inspector'
import AppearanceNumber from './AppearanceNumber.vue'
import InspectorColor from './InspectorColor.vue'

const props = defineProps<{ values: NodeStyle; start: string; local?: NodeStyle; inherited: boolean }>()
const emit = defineEmits<{ change: [next: NodeStyle, key?: LayerMergeKey] }>()
const id = useId()
const index = ref(0)
const stops = computed(() => props.values.gradientStops ?? [])
const current = computed(() => stops.value[index.value])
const resetLabel = computed(() => (props.inherited ? '恢复继承：' : '清除') + '附加色标')
const strip = computed(() => gradientImage({
  ...props.values, gradientAngle: 90, gradientType: 'linear', gradientOpacity: 100,
}, props.start))
const range = computed(() => ({
  min: stops.value[index.value - 1]?.position ?? 0,
  max: stops.value[index.value + 1]?.position ?? 100,
  step: 0.1,
  unit: '%',
}))
watch(() => stops.value.length, n => { index.value = Math.max(0, Math.min(index.value, n - 1)) })

function commit(next?: GradientStop[], key?: LayerMergeKey) {
  if (next && !validGradientStops(next)) return
  // 继承态删除最后一项需显式写 []，清除覆盖才移除键。
  const value = next?.length || props.inherited ? next : undefined
  emit('change', replaceField(props.local, 'gradientStops', value), key)
  if (!key) nextTick(() => document.getElementById(id + (current.value ? '-' + index.value : '-add'))?.focus())
}
function add() {
  const result = insertStop(props.values, props.start)
  if (!result) return
  index.value = result.index
  commit(result.next)
}
function update<K extends keyof GradientStop>(field: K, value: GradientStop[K]) {
  if (!current.value || current.value[field] === value) return
  const next = stops.value.slice()
  next[index.value] = { ...current.value, [field]: value }
  commit(next, `gradientStops:${index.value}:${field}`)
}
</script>

<template>
  <div class="stop-editor" role="group" aria-label="附加色标">
    <div class="stop-actions">
      <span class="stop-title">附加色标 {{ stops.length }} / {{ maxGradientStops }}</span>
      <NTooltip :delay="250">
        <template #trigger>
          <NButton :id="id + '-add'" size="small" quaternary circle aria-label="添加色标"
            :disabled="stops.length >= maxGradientStops" @click="add">
            <template #icon><IconPlus /></template>
          </NButton>
        </template>
        添加色标
      </NTooltip>
      <NTooltip v-if="current" :delay="250">
        <template #trigger>
          <NButton size="small" quaternary circle aria-label="删除色标"
            @click="commit(stops.filter((_, i) => i !== index))">
            <template #icon><IconDelete /></template>
          </NButton>
        </template>
        删除色标
      </NTooltip>
      <NTooltip v-if="local?.gradientStops" :delay="250">
        <template #trigger>
          <NButton size="small" quaternary circle :aria-label="resetLabel" @click="commit()">
            <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
          </NButton>
        </template>
        {{ resetLabel }}
      </NTooltip>
    </div>
    <template v-if="current">
      <div class="stop-strip" :style="{ backgroundImage: strip }" aria-hidden="true">
        <span class="stop-indicator" :style="{ left: current.position + '%' }" />
      </div>
      <div class="stop-picker">
        <NButton v-for="(stop, i) in stops" :id="id + '-' + i" :key="i" size="small"
          class="stop-chip" :aria-label="'色标 ' + (i + 1) + '，位置 ' + stop.position + '%'"
          :type="i === index ? 'primary' : 'default'" :secondary="i === index"
          :aria-pressed="i === index" @click="index = i">
          <span class="stop-color" :style="{ backgroundColor: stop.color }" />{{ i + 1 }}
        </NButton>
      </div>
      <div class="stop-paint">
        色标颜色
        <InspectorColor :key="index" label="色标颜色" :value="current.color" placeholder="颜色"
          @change="update('color', $event)" />
      </div>
      <span :id="id + '-position'">色标位置</span>
      <AppearanceNumber :key="index" :spec="range" label="色标位置" :value="current.position"
        :slider-label="range.max > range.min ? id + '-position' : undefined"
        @change="update('position', $event)" @clear="update('position', (range.min + range.max) / 2)" />
    </template>
  </div>
</template>

<style scoped>
.stop-editor, .stop-paint {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.stop-paint {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
}
.stop-actions, .stop-picker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.stop-title {
  margin-inline-end: auto;
  color: var(--ink);
}
.stop-strip {
  position: relative;
  height: 14px;
  margin: 2px 4px;
  border-radius: 3px;
}
.stop-indicator {
  position: absolute;
  top: -2px;
  width: 4px;
  height: 18px;
  transform: translateX(-50%);
  background: var(--surface);
  box-shadow: 0 0 0 1px var(--ink);
  border-radius: 2px;
}
.stop-chip {
  flex: 1 0 42px;
  padding: 0 4px;
  scroll-margin-block: 90px 16px;
}
.stop-color {
  width: 12px;
  height: 12px;
  margin-right: 4px;
  flex: none;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px var(--line);
}
@container (max-width: 220px) {
  .stop-paint {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
