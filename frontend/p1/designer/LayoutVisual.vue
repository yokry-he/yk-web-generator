<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { NButton, NButtonGroup, NTooltip } from 'naive-ui'
import { IconApps, IconArrowDown, IconArrowRight, IconDragArrow, IconSwap } from '@arco-design/web-vue/es/icon'
import type { NodeStyle } from './model'
import AutoLayoutTracks from './AutoLayoutTracks.vue'
import { layoutConversion } from './layoutConversion'
import type { LayoutWorkspace } from './layoutWorkspace'

const props = defineProps<{ workspace: LayoutWorkspace; values: NodeStyle; local?: NodeStyle }>()
const emit = defineEmits<{ change: [next: NodeStyle] }>()
const error = ref(false)
const modes = [
  { key: 'row', label: '横向弹性布局', short: '横向', icon: IconArrowRight },
  { key: 'column', label: '纵向弹性布局', short: '纵向', icon: IconArrowDown },
  { key: 'grid', label: '网格布局', short: '网格', icon: IconApps },
] as const
const mode = computed(() => props.values.columns ? 'grid' : props.values.direction ?? 'column')
const positions = ['start', 'center', 'end'] as const
const points = computed(() => positions.flatMap((y, i) => positions.map((x, j) => ({
  label: [['左上', '上方居中', '右上'], ['左侧居中', '正中', '右侧居中'], ['左下', '下方居中', '右下']][i][j],
  align: mode.value === 'row' ? y : x,
  justify: mode.value === 'row' ? x : y,
}))))
function update(delta: NodeStyle) {
  const changes = Object.entries(delta).filter(([key, value]) => props.values[key as keyof NodeStyle] !== value)
  if (changes.length) emit('change', { ...props.local, ...Object.fromEntries(changes) })
}
function switchMode(key: typeof modes[number]['key']) {
  if (key === mode.value) return
  update(key === 'grid' ? { columns: 2 } : { ...(props.values.columns ? { columns: 0 } : {}), direction: key })
}
function alignAt(index: number) {
  const { align, justify } = points.value[index]
  update({ align, justify })
}
function navigate(event: KeyboardEvent, index: number) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }
  if (!Object.hasOwn(offsets, event.key)) return
  event.stopPropagation()
  event.preventDefault()
  const step = offsets[event.key]
  const next = index + step
  if (next < 0 || next > 8 || (Math.abs(step) === 1 && Math.floor(next / 3) !== Math.floor(index / 3))) return
  const group = (event.currentTarget as HTMLElement).parentElement
  group?.querySelectorAll<HTMLElement>('.visual-point')[next]?.focus({ preventScroll: true })
  alignAt(next)
}
const stacked = ref(false)
watchPostEffect(cleanup => {
  stacked.value = false
  const node = props.workspace.section()
  if (!node || mode.value === 'column' || props.values.freeLayout || !props.workspace.stackAt?.()) return
  const layer = props.workspace.selected()
  if (layer?.dataset.nodeId !== node.id) return
  const read = () => { stacked.value = layer.dataset.flow === 'column' }
  read()
  const observer = new MutationObserver(read)
  observer.observe(layer, { attributes: true, attributeFilter: ['data-flow'] })
  cleanup(() => observer.disconnect())
})
const sample = computed(() => {
  const v = props.values
  const size = (n = 0) => Math.min(8, n / 4) + 'px'
  return {
    flexDirection: v.direction ?? 'column', flexWrap: v.wrap ? 'wrap' as const : undefined,
    alignItems: v.align, justifyContent: v.justify,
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
            <NButton size="small" class="visual-mode" native-focus-behavior :aria-label="item.label" :aria-pressed="mode === item.key"
              :type="mode === item.key ? 'primary' : 'default'" @click="switchMode(item.key)">
              <template #icon><component :is="item.icon" /></template>
              {{ item.short }}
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
    <span v-if="stacked" class="visual-note" role="status">当前容器已按断点折为单列</span>
    <div v-if="!values.freeLayout" class="visual-body" :class="{ 'visual-grid': values.columns }">
      <div v-if="!values.columns" class="visual-points" role="group" aria-label="对齐位置">
        <NButton v-for="(point, index) in points" :key="point.label" quaternary size="tiny" native-focus-behavior
          class="visual-point" :title="point.label + '对齐'" :aria-label="point.label + '对齐'"
          :aria-pressed="point.align === values.align && point.justify === (values.justify ?? 'start')"
          @keydown="navigate($event, index)" @click="alignAt(index)">
          <i class="visual-mark" aria-hidden="true" />
        </NButton>
      </div>
      <AutoLayoutTracks v-if="values.columns" :workspace="workspace" :values="values" :local="local"
        @change="emit('change', $event)" />
      <div v-else class="visual-sample" :style="sample" aria-hidden="true">
        <i v-for="i in values.wrap ? 5 : 3" :key="i" class="visual-item"
          :style="{ flexBasis: values.wrap ? '26%' : (6 + 3 * i) + 'px' }" />
      </div>
      <div v-if="values.columns" class="visual-columns" role="group" aria-label="网格列数">
        <NButton v-for="n in 6" :key="n" size="tiny" native-focus-behavior :aria-label="'设为' + n + '列'"
          :aria-pressed="values.columns === n" :type="values.columns === n ? 'primary' : 'default'"
          @click="values.columns !== n && update({ columns: n })">{{ n }}</NButton>
      </div>
      <div class="visual-options" role="group" :aria-label="values.columns ? '网格对齐' : '弹性分布'">
        <template v-if="values.columns">
          <NButton v-for="(position, index) in positions" :key="position" size="tiny" native-focus-behavior
            :aria-label="'网格' + ['顶部', '居中', '底部'][index] + '对齐'"
            :type="values.align === position ? 'primary' : 'default'" :aria-pressed="values.align === position"
            @click="update({ align: position })">{{ ['顶部', '居中', '底部'][index] }}</NButton>
        </template>
        <template v-else>
          <NButton size="tiny" native-focus-behavior :aria-pressed="!!values.wrap"
            :type="values.wrap ? 'primary' : 'default'" @click="update({ wrap: !values.wrap })">换行</NButton>
          <NButton size="tiny" native-focus-behavior :aria-pressed="values.justify === 'space-between'"
            :type="values.justify === 'space-between' ? 'primary' : 'default'"
            @click="update({ justify: values.justify === 'space-between' ? 'start' : 'space-between' })">两端分布</NButton>
        </template>
        <NButton size="tiny" native-focus-behavior :aria-pressed="(values.align ?? 'stretch') === 'stretch'"
          :type="(values.align ?? 'stretch') === 'stretch' ? 'primary' : 'default'"
          @click="update({ align: (values.align ?? 'stretch') === 'stretch' ? 'start' : 'stretch' })">拉伸</NButton>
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
.visual-line,
.visual-options {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px;
}
.visual-mode.n-button {
  padding-inline: 6px;
}
.visual-options {
  grid-column: 1 / -1;
  justify-content: flex-start;
}
.visual-note {
  color: var(--muted);
  font-size: 12px;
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
.visual-point:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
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
  display: flex;
  box-sizing: border-box;
  height: 78px;
  border: 1px dashed var(--muted);
  border-radius: 4px;
  overflow: clip;
}
.visual-item {
  min-width: 10px;
  min-height: 10px;
  background: color-mix(in srgb, var(--accent) 60%, var(--surface));
  box-shadow: inset 0 0 0 1px var(--surface);
  border-radius: 2px;
}
</style>
