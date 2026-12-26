<script setup lang="ts">
import { ref } from 'vue'
import { NCheckbox, NInputNumber } from 'naive-ui'
import { IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { BreakpointLink, previewLink } from './breakpointLink'
import { linkValue } from './breakpointLinkLabels'
import type { PrecisionEdits, PrecisionField, PrecisionLink } from './breakpointPrecision'
import { breakpoints, devices } from './breakpointPreview'
import { styleFieldName } from './instanceOverrides'
import type { Device } from './model'

const props = defineProps<{
  link: PrecisionLink
  targets: Device[]
  changes?: ReturnType<typeof previewLink>['changes']
}>()
const edits = defineModel<PrecisionEdits>('edits', { required: true })
const sync = ref(true)
type Row = PrecisionLink['rows'][number]

function display(row: BreakpointLink['rows'][number], device: Device) {
  const cell = row.cells[device]
  return (cell.mixed ? '混合值' : linkValue(row.field, cell.value)) + ' · ' + cell.from
}
function number(row: Row, device: Device) {
  const value = edits.value[row.field]?.[device]
  if (typeof value === 'number') return value
  const next = (props.changes?.get(row.field) ?? row).cells[device].value
  return typeof next === 'number' ? next : null
}
function change(field: PrecisionField, device: Device, value: number | 'inherit' | null) {
  const next = { ...edits.value[field] }
  // 恢复只作用于当前单元格；同步开关只联动新的数值输入。
  for (const target of sync.value && value !== 'inherit' ? props.targets : [device]) {
    if (value === null) delete next[target]
    else next[target] = value
  }
  edits.value = { ...edits.value, [field]: next }
}
</script>

<template>
  <div class="precision-options">
    <NCheckbox v-model:checked="sync" size="small">同步输入</NCheckbox>
    <span>{{ targets.includes('desktop') ? '桌面基础变更会传到未覆盖端' : '手机和平板分别继承桌面' }}</span>
  </div>
  <div class="precision-scroll" role="region" aria-label="精细样式试算" tabindex="0">
    <div v-for="row in link.rows" :key="row.field" class="precision-row" :data-precision="row.field">
      <div class="precision-name">
        <strong>{{ styleFieldName(row.field) }}</strong>
        <span v-if="row.protectedCount">{{ row.protectedCount }} 层受限 · {{ row.bound ? '令牌保护' :
          row.members.find(member => member.constraint)?.constraint }}</span>
      </div>
      <div v-for="device in devices" :key="device" class="precision-cell" :data-precision-device="device">
        <div class="precision-line">
          <strong>{{ breakpoints[device].label }}</strong>
          <Tool v-if="targets.includes(device) && row.members.some(m => !m.constraint && m.cells[device].override)"
            size="tiny" :label="'恢复' + breakpoints[device].label + styleFieldName(row.field) + '继承'"
            @click="change(row.field, device, 'inherit')"><IconUndo /></Tool>
        </div>
        <NInputNumber v-if="targets.includes(device) && row.protectedCount < row.members.length"
          size="small" :min="row.range.min" :max="row.range.max" :step="row.range.step"
          :precision="row.range.step === 1 ? 0 : undefined" :update-value-on-input="false"
          :show-button="false" :value="number(row, device)" :placeholder="row.cells[device].mixed ? '混合值' : '默认'"
          :input-props="{ 'aria-label': breakpoints[device].label + styleFieldName(row.field), inputmode: 'decimal' }"
          @update:value="change(row.field, device, $event)">
          <template #suffix>{{ row.range.unit }}</template>
        </NInputNumber>
        <span :class="{ 'precision-override': row.cells[device].override }">{{ display(row, device) }}</span>
        <strong v-if="changes?.get(row.field)?.affected.has(device)" class="precision-next">
          → {{ display(changes.get(row.field)!, device) }}
        </strong>
      </div>
    </div>
  </div>
</template>

<style scoped>
.precision-options, .precision-line, .precision-name {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.precision-options, .precision-scroll { color: var(--muted); font-size: 12px; }
.precision-options { padding-bottom: 4px; }
.precision-scroll { overflow: auto; overscroll-behavior: contain; }
.precision-scroll:focus-visible { outline-offset: -2px; }
.precision-row {
  display: grid;
  grid-template-columns: minmax(92px, 1fr) repeat(3, minmax(0, 2fr));
  gap: 4px 12px;
  border-top: 1px solid var(--line);
  padding: 6px 4px;
  overflow-wrap: anywhere;
}
.precision-name { align-content: start; }
.precision-cell { display: grid; align-content: start; gap: 4px; min-width: 0; font-variant-numeric: tabular-nums; }
.precision-line { min-height: 24px; justify-content: space-between; color: var(--body); }
.precision-override, .precision-name { color: var(--ink); }
.precision-next { color: var(--accent); }
@media (max-width: 600px) {
  .precision-row { grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 6px; }
  .precision-name { grid-column: 1 / -1; }
}
</style>
