<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NButtonGroup, NTooltip } from 'naive-ui'
import { IconApps, IconArrowDown, IconArrowRight, IconDragArrow, IconSwap } from '@arco-design/web-vue/es/icon'
import { gridTrackKeys, type NodeStyle } from './model'
import { layoutConversion } from './layoutConversion'
import type { LayoutWorkspace } from './layoutWorkspace'

const props = defineProps<{ workspace: LayoutWorkspace; values: NodeStyle; local?: NodeStyle }>()
const emit = defineEmits<{ change: [next: NodeStyle] }>()
const error = ref(false)
const modes = [
  { key: 'row', label: '横向弹性布局', icon: IconArrowRight },
  { key: 'column', label: '纵向弹性布局', icon: IconArrowDown },
  { key: 'grid', label: '网格布局', icon: IconApps },
] as const
const mode = computed(() => props.values.columns ? 'grid' : props.values.direction ?? 'column')
const positions = ['start', 'center', 'end'] as const
const points = computed(() => positions.flatMap((y, i) => positions.map((x, j) => ({
  label: [['左上', '上方居中', '右上'], ['左侧居中', '正中', '右侧居中'], ['左下', '下方居中', '右下']][i][j],
  align: mode.value === 'row' ? y : x,
  justify: mode.value === 'row' ? x : y,
}))))
function update(delta: NodeStyle) {
  emit('change', { ...props.local, ...delta })
}
function switchMode(key: typeof modes[number]['key']) {
  if (key === mode.value) return
  update(key === 'grid' ? { columns: 2 } : { ...(props.values.columns ? { columns: 0 } : {}), direction: key })
}
const sample = computed(() => {
  const v = props.values
  const size = (n = 0) => Math.min(12, n / 4) + 'px'
  const tracks = gridTrackKeys.slice(0, v.columns ?? 0).map((key) => 'minmax(0,' + (v[key] ?? 1) + 'fr)')
  return {
    display: v.columns ? 'grid' : 'flex', gridTemplateColumns: tracks.join(' '),
    flexDirection: v.direction ?? 'column', flexWrap: v.wrap ? 'wrap' as const : undefined,
    alignItems: v.align, justifyContent: v.columns ? undefined : v.justify,
    columnGap: size(v.columnGap ?? v.gap), rowGap: size(v.rowGap ?? v.gap),
    padding: [v.paddingTop, v.paddingRight, v.paddingBottom, v.paddingLeft].map((n) => size(n ?? v.padding)).join(' '),
  }
})
function convert() {
  const { section, device, selected, execute } = props.workspace
  const node = section()
  const command = node && layoutConversion(node, device.value, selected())
  error.value = !command || !execute(command)
}
</script>

<template>
  <div class="layout-visual inspector-row" role="group" aria-label="可视布局">
    <div class="visual-line">
      <NButtonGroup v-if="!values.freeLayout" size="small">
        <NTooltip v-for="item in modes" :key="item.key" :delay="250">
          <template #trigger>
            <NButton size="small" native-focus-behavior :aria-label="item.label" :aria-pressed="mode === item.key"
              :type="mode === item.key ? 'primary' : 'default'" @click="switchMode(item.key)">
              <template #icon><component :is="item.icon" /></template>
            </NButton>
          </template>
          {{ item.label }}
        </NTooltip>
      </NButtonGroup>
      <NTooltip :delay="250">
        <template #trigger>
          <NButton size="small" native-focus-behavior :type="workspace.direct.value ? 'primary' : 'default'"
            :aria-pressed="workspace.direct.value" aria-label="画布间距手柄" @click="workspace.direct.value = !workspace.direct.value">
            <template #icon><IconDragArrow /></template>
          </NButton>
        </template>
        {{ !values.freeLayout && (values.columns ?? 0) > 1 ? '画布间距与列比例手柄' : '画布间距手柄' }}
      </NTooltip>
    </div>
    <div v-if="!values.freeLayout" class="visual-body" :class="{ 'visual-grid': values.columns }">
      <div v-if="!values.columns" class="visual-points" role="group" aria-label="对齐位置">
        <NButton v-for="point in points" :key="point.label" quaternary size="tiny" native-focus-behavior
          class="visual-point" :title="point.label + '对齐'" :aria-label="point.label + '对齐'"
          :aria-pressed="point.align === values.align && point.justify === (values.justify ?? 'start')"
          @click="update({ align: point.align, justify: point.justify })">
          <i class="visual-mark" aria-hidden="true" />
        </NButton>
      </div>
      <div class="visual-sample" :style="sample" aria-hidden="true">
        <i v-for="i in values.columns ? values.columns * 2 : 3" :key="i" class="visual-item" />
      </div>
      <div v-if="values.columns" class="visual-columns" role="group" aria-label="网格列数">
        <NButton v-for="n in 6" :key="n" size="tiny" native-focus-behavior :aria-label="'设为' + n + '列'"
          :aria-pressed="values.columns === n" :type="values.columns === n ? 'primary' : 'default'"
          @click="values.columns !== n && update({ columns: n })">{{ n }}</NButton>
      </div>
    </div>
    <NButton v-if="workspace.section()?.children.length" size="small" dashed native-focus-behavior @click="convert">
      <template #icon><IconSwap /></template>
      {{ values.freeLayout ? '按位置转自动布局' : '保留位置转自由布局' }}
    </NButton>
    <span v-if="error" role="status">无法转换，请检查图层状态、数量和尺寸范围。</span>
  </div>
</template>

<style scoped>
.layout-visual,
.visual-body {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.visual-line {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px;
}
.visual-body:not(.visual-grid) {
  grid-template-columns: 78px minmax(0, 1fr);
}
.visual-points,
.visual-columns {
  display: grid;
  grid-template-columns: repeat(3, 26px);
}
.visual-columns {
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 3px;
}
.visual-point.n-button {
  width: 26px;
  height: 26px;
  padding: 0;
}
.visual-mark {
  width: 6px;
  height: 6px;
  background: var(--muted);
  border-radius: 50%;
}
.visual-point[aria-pressed="true"] .visual-mark {
  background: var(--accent);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 25%, transparent);
}
.visual-sample {
  box-sizing: border-box;
  height: 78px;
  border: 1px dashed var(--muted);
  border-radius: 4px;
  overflow: clip;
}
.visual-item {
  flex: 0 1 12px;
  min-width: 8px;
  min-height: 6px;
  background: color-mix(in srgb, var(--accent) 60%, var(--surface));
  box-shadow: inset 0 0 0 1px var(--surface);
  border-radius: 2px;
}
.visual-grid .visual-item {
  min-width: 0;
  min-height: 12px;
}
</style>
