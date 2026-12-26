<script setup lang="ts">
import { computed, defineAsyncComponent, inject, ref, useId, watch, watchPostEffect } from 'vue'
import { NButton, NInputNumber, NSelect, NSwitch, NTooltip } from 'naive-ui'
import { IconLayout, IconUndo } from '@arco-design/web-vue/es/icon'
import { protectedLayout } from './autoLayout'
import { mergeTracks } from './autoLayoutTracks'
import { constraintFlow, fillConstraint, measuredSize } from './autoLayoutConstraints'
import { layoutWorkspaceKey } from './layoutWorkspace'
import LayoutScrub from './LayoutScrub.vue'
import { deviceStyle, fixedSize, freeOffset } from './canvasStyle'
import { locate } from './engine'
import { replaceField } from './inspector'
import { marginEdges, sizeAxes, sizeOptions, type LayoutContext, type PlacementField, type PlacementNumber, type SizeAxis } from './layout'
import { gridTrackKeys, type NodeStyle } from './model'

const props = defineProps<LayoutContext & {
  values: NodeStyle
  local?: NodeStyle
  inherited?: NodeStyle
}>()
const emit = defineEmits<{ change: [next: NodeStyle, continuous?: PlacementField] }>()
const id = useId()
const position = computed(() => locate(props.page.nodes, props.node.id))
const workspace = inject(layoutWorkspaceKey, null)
const AutoLayoutPanel = defineAsyncComponent(() => import('./AutoLayoutPanel.vue'))
const reviewing = ref(false)
const available = computed(() => {
  if (!props.container || !props.node.children.length || !workspace?.section() || !position.value) return false
  for (let current: ReturnType<typeof locate> = position.value; current; current = current.parent) {
    if (protectedLayout(current.node, props.device)) return false
  }
  return true
})
watch([() => props.page, () => props.node, () => props.device, available], () => { reviewing.value = false })
const parent = computed(() => {
  const owner = position.value?.parent?.node
  return owner && deviceStyle(owner, props.device)
})
const pixels = computed(() => !!parent.value?.freeLayout)
const rendered = ref<string>()
const measureError = ref(false)
watchPostEffect((cleanup) => {
  rendered.value = undefined
  const owner = position.value?.parent?.node
  if (props.container || !owner || !workspace?.stackAt()) return
  const layer = workspace.selected()
  const host = layer?.parentElement
  if (layer?.dataset.nodeId !== props.node.id || host?.dataset.nodeId !== owner.id) return
  const read = () => { rendered.value = host.dataset.flow }
  read()
  const observer = new MutationObserver(read)
  observer.observe(host, { attributes: true, attributeFilter: ['data-flow'] })
  cleanup(() => observer.disconnect())
})
watch([() => props.node, () => props.device], () => { measureError.value = false })
const flow = computed(() => constraintFlow(parent.value, props.values, rendered.value))
const flowLabel = { page: '页面', row: '横排 · 宽度', column: '纵排 · 高度', grid: '网格', absolute: '定位区域' }
const fill = computed(() => fillConstraint(flow.value, parent.value))
const filling = computed(() => props.values[fill.value.mode] === 'fill'
  && (flow.value !== 'grid' || props.values.heightMode === 'fill'))
const hugging = computed(() => props.values.widthMode === 'hug' && props.values.heightMode === 'hug')
const constraintKeys = ['widthMode', 'heightMode', 'widthPx', 'heightPx', 'grow'] as const
const canReset = computed(() => constraintKeys.some((key) => props.local?.[key] !== undefined))
const resetLabel = computed(() => props.inherited ? '恢复继承：尺寸约束' : '清除尺寸约束')

function resetConstraints() {
  if (!canReset.value) return
  const next = { ...props.local }
  for (const key of constraintKeys) delete next[key]
  document.getElementById(id + '-constraints')?.focus({ preventScroll: true })
  emit('change', next)
}

function constrain(choice: 'hug' | 'fill' | 'fixed', share?: number) {
  measureError.value = false
  const next = { ...props.local }
  if (choice === 'fixed') {
    const layer = workspace?.selected()
    const size = layer?.dataset.nodeId === props.node.id && measuredSize(layer, true, true)
    if (!size) {
      measureError.value = true
      return
    }
    if (props.values.widthMode === 'fixed' && props.values.heightMode === 'fixed'
      && props.values.widthPx === size.widthPx && props.values.heightPx === size.heightPx) return
    Object.assign(next, size)
  } else if (choice === 'hug') {
    if (hugging.value || props.values.freeLayout) return
    if (props.values.widthMode !== 'hug') next.widthMode = 'hug'
    if (props.values.heightMode !== 'hug') next.heightMode = 'hug'
  } else {
    if (fill.value.reason) return
    if (share !== undefined) {
      if (!fill.value.flex || !filling.value || (props.values.grow || 1) === share) return
      next.grow = share
    } else {
      if (filling.value) return
      if (props.values[fill.value.mode] !== 'fill') next[fill.value.mode] = 'fill'
      if (flow.value === 'grid' && props.values.heightMode !== 'fill') next.heightMode = 'fill'
    }
  }
  emit('change', next)
}
interface NumberField {
  key: PlacementNumber
  short: string
  label: string
  min: number
  max: number
  fallback: number
}
interface NumberGroup {
  kind: 'position' | 'tracks' | 'margins' | 'sticky'
  label: string
  fields: NumberField[]
}
const groups = computed<NumberGroup[]>(() => {
  if (props.container) {
    if (props.values.freeLayout || (props.values.columns ?? 0) < 2) return []
    const fields = gridTrackKeys.slice(0, props.values.columns).map((key, i) => ({
      key, label: '第' + (i + 1) + '列比例', short: (i + 1) + '列', min: 1, max: 100, fallback: 1,
    }))
    return [{ kind: 'tracks', label: '列比例', fields }]
  }
  if (pixels.value) {
    return [{ kind: 'position', label: '自由定位', fields: [
      { key: 'freeX', label: '自由位置 X', short: 'X', min: 0, max: 3200, fallback: 0 },
      { key: 'freeY', label: '自由位置 Y', short: 'Y', min: 0, max: 3200, fallback: freeOffset(position.value?.index ?? 0) },
    ] }]
  }
  if (props.values.position === 'absolute') return []
  const result: NumberGroup[] = []
  if (parent.value?.columns) {
    result.push({ kind: 'position', label: '网格跨度', fields: [
      { key: 'columnSpan', label: '跨列', short: '跨列', min: 1, max: 6, fallback: 1 },
      { key: 'rowSpan', label: '跨行', short: '跨行', min: 1, max: 12, fallback: 1 },
    ] })
  }
  if (props.values.position === 'sticky') {
    result.push({ kind: 'sticky', label: '滚动吸顶设置', fields: [
      { key: 'stickyTop', label: '吸顶偏移', short: '吸顶偏移', min: 0, max: 320, fallback: 0 },
    ] })
  }
  result.push({
    kind: 'margins', label: '外边距',
    fields: marginEdges.map(({ key, short }) => ({ key, short, label: short + '外边距', min: 0, max: 320, fallback: 0 })),
  })
  return result
})

// 同类图层切换时仅更新有变化的数值组。自由布局的默认 Y 随顺序而变，也要参与比较。
function groupInputs(group: NumberGroup) {
  // 属性栏发生交互后由上层 controlsRevision 重建；只切换图层时复用相同的数值控件。
  return [group.label, props.container, pixels.value, !!props.inherited,
    ...group.fields.flatMap(({ key, fallback }) => [key, props.values[key] ?? fallback, props.local?.[key]]),
  ]
}

function update(field: NumberField, value: number | null, drag = false) {
  if (value === null) return reset(field.key)
  if (!Number.isFinite(value)) return
  const decimal = field.key === 'freeX' || field.key === 'freeY'
  const next = Math.min(field.max, Math.max(field.min, decimal ? value : Math.round(value)))
  if (props.local?.[field.key] !== next) emit('change', replaceField(props.local, field.key, next), drag ? undefined : field.key)
}

function reset(key: PlacementField) {
  if (props.local?.[key] === undefined) return
  document.getElementById(id + key)?.focus({ preventScroll: true })
  emit('change', replaceField(props.local, key, undefined))
}

function setMode(axis: SizeAxis, mode: string) {
  if (mode === (props.values[axis.mode] ?? axis.fallback)) return
  if (mode !== axis.fallback && !sizeOptions.some((option) => option.value === mode)) return
  emit('change', { ...props.local, [axis.mode]: mode })
}

function setPixels(axis: SizeAxis, value: number | null) {
  if (value === null) return reset(axis.pixels)
  if (!Number.isFinite(value)) return
  const next = Math.max(1, Math.min(3200, value))
  if (props.local?.[axis.pixels] !== next) emit('change', replaceField(props.local, axis.pixels, next), axis.pixels)
}

function resetAxis(axis: SizeAxis) {
  document.getElementById(id + axis.mode)?.focus({ preventScroll: true })
  const next = replaceField(props.local, axis.mode, undefined)
  delete next[axis.pixels]
  emit('change', next)
}

function proportions(fields: NumberField[], ratios?: readonly number[]) {
  const patch = Object.fromEntries(fields.map(({ key }, index) => [key, ratios?.[index] ?? 1]))
  emit('change', mergeTracks(props.local, props.inherited, patch))
}

// 精调可能等比换算多列；只恢复可见列，不清除切换列数时暂存的其他轨道。
function resetTracks() {
  const next = { ...props.local }
  for (const key of gridTrackKeys.slice(0, props.values.columns)) delete next[key]
  document.getElementById(id + 'track1')?.focus({ preventScroll: true })
  emit('change', next)
}

const trackPresets = [
  [], [],
  [[1, 2], [2, 1], [1, 3], [3, 1]],
  [[1, 2, 1], [2, 1, 1], [1, 1, 2]],
] as const
</script>

<template>
  <template v-if="available && workspace">
    <NButton size="small" secondary type="primary" native-focus-behavior
      aria-haspopup="dialog" :aria-expanded="reviewing" @click="reviewing = true">
      <template #icon><IconLayout /></template>
      智能布局
    </NButton>
    <AutoLayoutPanel v-if="reviewing" :workspace="workspace" :node="node" :device="device"
      @close="reviewing = false" />
  </template>
  <div v-if="container" class="inspector-row placement-mode" :data-free="values.freeLayout || undefined">
    <span :class="{ 'placement-local': inherited && local?.freeLayout !== undefined }">自由布局</span>
    <NTooltip v-if="inherited && local?.freeLayout !== undefined" :delay="250">
      <template #trigger>
        <NButton size="tiny" circle quaternary aria-label="恢复继承：自由布局" @click="reset('freeLayout')">
          <template #icon><IconUndo /></template>
        </NButton>
      </template>
      恢复继承：自由布局
    </NTooltip>
    <NSwitch
      :id="id + 'freeLayout'"
      class="placement-switch"
      size="small"
      aria-label="自由布局"
      :value="values.freeLayout ?? false"
      @update:value="emit('change', replaceField(local, 'freeLayout', $event))"
    />
  </div>
  <template v-else>
    <div :id="id + '-constraints'" class="inspector-row placement-constraints" role="group" aria-label="尺寸约束" tabindex="-1">
      <div class="placement-heading">
        <span>尺寸约束</span>
        <NTooltip v-if="canReset" :delay="250">
          <template #trigger>
            <NButton size="tiny" circle quaternary :aria-label="resetLabel" @click="resetConstraints">
              <template #icon><IconUndo /></template>
            </NButton>
          </template>
          {{ resetLabel }}（宽高模式、像素和伸展占比）
        </NTooltip>
        <span class="placement-caption placement-switch">{{ flowLabel[flow] }}</span>
      </div>
      <div class="placement-actions">
        <NButton size="tiny" native-focus-behavior :type="hugging ? 'primary' : 'default'"
          :aria-pressed="hugging" :disabled="values.freeLayout" @click="constrain('hug')">内容撑开</NButton>
        <NButton size="tiny" native-focus-behavior :type="filling ? 'primary' : 'default'"
          :aria-pressed="filling" :disabled="!!fill.reason" @click="constrain('fill')">{{ fill.label }}</NButton>
        <NButton v-if="workspace" size="tiny" native-focus-behavior @click="constrain('fixed')">固定当前</NButton>
      </div>
      <span v-if="fill.reason" class="placement-caption">{{ fill.reason }}</span>
      <div v-else-if="fill.flex && filling" class="placement-actions" role="group" aria-label="剩余空间份额">
        <span class="placement-caption">占 {{ values.grow || 1 }} 份</span>
        <NButton v-for="share in [1, 2, 3]" :key="share" size="tiny" native-focus-behavior
          :aria-pressed="(values.grow || 1) === share" :type="(values.grow || 1) === share ? 'primary' : 'default'"
          @click="constrain('fill', share)">{{ share }} 份</NButton>
      </div>
      <span v-if="measureError" role="alert">未能固定当前尺寸，宽高需在 1 至 3200 px 之间。</span>
    </div>
    <div v-for="axis in sizeAxes" :id="id + axis.mode" :key="axis.mode" class="inspector-row placement-size"
      v-memo="[values[axis.mode], values[axis.pixels], !!inherited, local?.[axis.mode], local?.[axis.pixels]]"
      role="group" tabindex="-1" :aria-label="axis.label + '设置'">
      <div class="placement-mode">
        <span :class="{ 'placement-local': inherited && (local?.[axis.mode] || local?.[axis.pixels]) }">
          {{ axis.label }}模式
        </span>
        <NTooltip v-if="inherited && (local?.[axis.mode] || local?.[axis.pixels])" :delay="250">
          <template #trigger>
            <NButton size="tiny" circle quaternary :aria-label="'恢复继承：' + axis.label + '模式'" @click="resetAxis(axis)">
              <template #icon><IconUndo /></template>
            </NButton>
          </template>
          恢复继承：{{ axis.label }}模式和像素值
        </NTooltip>
      </div>
      <div class="placement-choice" :class="{ 'placement-fixed': values[axis.mode] === 'fixed' }">
        <NSelect size="small" :aria-label="axis.label + '模式'" :value="values[axis.mode] ?? axis.fallback"
          :options="[{ value: axis.fallback, label: axis.caption }, ...sizeOptions]"
          @update:value="setMode(axis, $event)" />
        <NInputNumber v-if="values[axis.mode] === 'fixed'" size="small" :min="1" :max="3200"
          :value="values[axis.pixels] ?? fixedSize[axis.pixels]" :show-button="false" :update-value-on-input="false"
          :input-props="{ id: id + axis.pixels, 'aria-label': '固定' + axis.label, inputmode: 'decimal' }"
          @update:value="setPixels(axis, $event)">
          <template #suffix><span class="placement-caption">px</span></template>
        </NInputNumber>
      </div>
    </div>
  </template>
  <div
    v-for="group in groups"
    :key="group.kind"
    v-memo="groupInputs(group)"
    class="inspector-row placement-numbers"
    :class="{ 'placement-fields': group.kind === 'position' }"
    role="group"
    :data-free="(!container && pixels) || undefined"
    :aria-label="group.label"
  >
    <div v-if="group.kind === 'tracks' || group.kind === 'margins'" class="placement-heading">
      {{ group.label }}
      <span class="placement-caption">{{ group.kind === 'tracks' ? 'fr' : 'px' }}</span>
      <NTooltip v-if="group.kind === 'tracks' && inherited && group.fields.some(({ key }) => local?.[key] !== undefined)" :delay="250">
        <template #trigger>
          <NButton size="tiny" circle quaternary aria-label="恢复继承：列比例" @click="resetTracks">
            <template #icon><IconUndo /></template>
          </NButton>
        </template>
        恢复继承：列比例
      </NTooltip>
      <NButton v-if="group.kind === 'tracks'" text type="primary" size="tiny" class="placement-switch"
        :disabled="group.fields.every(({ key }) => (values[key] ?? 1) === 1)" @click="proportions(group.fields)">等分</NButton>
    </div>
    <div v-if="group.kind === 'tracks'" class="placement-preview" aria-hidden="true">
      <i v-for="{ key } in group.fields" :key="key" class="placement-track" :style="{ flexGrow: values[key] ?? 1 }" />
    </div>
    <div v-if="group.kind === 'tracks' && group.fields.length <= 3" class="placement-ratios" role="group" aria-label="分栏预设">
      <NButton v-for="ratio in trackPresets[group.fields.length]"
        :key="ratio.join(':')" size="tiny" native-focus-behavior
        :disabled="group.fields.every(({ key }, i) => (values[key] ?? 1) === ratio[i])"
        @click="proportions(group.fields, ratio)">{{ ratio.join(':') }}</NButton>
    </div>
    <div v-for="field in group.fields" :key="field.key" class="placement-field">
      <LayoutScrub v-slot="{ value }" :label="field.label" :short="field.short"
        :value="values[field.key] ?? field.fallback" :min="field.min" :max="field.max"
        :override="!!inherited && local?.[field.key] !== undefined"
        @commit="(next, drag) => update(field, next, drag)">
        <NInputNumber
          size="small"
          :value="value"
          :min="field.min"
          :max="field.max"
          :precision="!container && pixels ? undefined : 0"
          :input-props="{
            id: id + field.key,
            'aria-label': field.label,
            inputmode: !container && pixels ? 'decimal' : 'numeric',
          }"
          :show-button="false"
          :update-value-on-input="false"
          @update:value="update(field, $event)"
        />
      </LayoutScrub>
      <NTooltip v-if="inherited && local?.[field.key] !== undefined" :delay="250">
        <template #trigger>
          <NButton size="tiny" circle quaternary :aria-label="'恢复继承：' + field.label" @click="reset(field.key)">
            <template #icon><IconUndo /></template>
          </NButton>
        </template>
        恢复继承：{{ field.label }}
      </NTooltip>
    </div>
    <span v-if="group.kind === 'position' && parent?.columns && !parent.freeLayout && (values.columnSpan ?? 1) > parent.columns"
      class="placement-caption placement-limit" role="status">当前网格限 {{ parent.columns }} 列</span>
  </div>
</template>

<style scoped>
.placement-constraints,
.placement-size,
.placement-fields {
  grid-column: 1 / -1;
  order: -1;
}
/* 只收起本面板中被自由布局替代的原有业务行，不改变列数、百分比坐标等旧值。 */
:global(.inspector-fields:has(> .placement-mode[data-free]) > .inspector-field-row),
:global(.inspector-panel:has(.placement-fields[data-free]) .inspector-field-row:is(
  [id$='-row-position'], [id$='-row-x'], [id$='-row-y'], [id$='-row-grow'], [id$='-row-self']
)) {
  display: none;
}
.placement-mode,
.placement-heading {
  display: flex;
  gap: 4px;
  align-items: center;
  min-height: 28px;
}
.placement-switch {
  margin-left: auto;
}
.placement-constraints {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.placement-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.placement-size {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
.placement-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.placement-fixed {
  grid-template-columns: minmax(0, 1fr) minmax(0, 0.9fr);
}
@container (max-width: 309px) {
  .placement-size {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
.placement-numbers {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 118px), 1fr));
  gap: 6px 8px;
}
.placement-heading,
.placement-preview,
.placement-ratios {
  grid-column: 1 / -1;
}
.placement-ratios {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.placement-preview {
  display: flex;
  gap: 3px;
}
.placement-track {
  height: 6px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--accent) 65%, var(--surface));
}
.placement-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 2px;
}
.placement-caption {
  color: var(--muted);
  font-size: 12px;
}
.placement-local {
  color: var(--accent);
}
.placement-limit {
  grid-column: 1 / -1;
}
</style>
