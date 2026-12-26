<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton, NDropdown, NInput, NPagination, NTable } from 'naive-ui'
import { IconDelete, IconDown, IconPlus } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { PublishedColumns } from './datasetCollection'
import { removeColumn, type DraftTable } from './datasetDraft'

// 父组件持有独立草稿，关闭弹窗即丢弃，单元格编辑不直接写入画布。
const props = defineProps<{ table: DraftTable; published?: PublishedColumns }>()
const emit = defineEmits<{ edit: []; map: [field: 'label' | 'value', col: number] }>()
const page = ref(1)
const size = 5
const start = computed(() => (page.value - 1) * size)
const rows = computed(() => props.table.rows.slice(start.value, start.value + size))
const id = 'dataset-' + crypto.randomUUID()
watch(() => props.table, () => { page.value = 1 })

function display(value: unknown) {
  if (typeof value === 'string' || typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))) return String(value)
  return ''
}
function role(col: number) {
  if (props.table.label === col) return '名称'
  if (props.table.value === col) return '数值'
  return '不保存'
}
function focus(index: number, column: number) {
  void nextTick(() => document.getElementById(id + '-' + index + '-' + column)?.focus())
}
function addColumn() {
  const { keys, rows } = props.table
  if (keys.length >= 64) return
  let n = keys.length + 1
  while (keys.some((key) => key.trim() === '字段 ' + n)) n++
  keys.push('字段 ' + n)
  rows.forEach((row) => row.push(''))
  emit('edit')
  focus(0, keys.length - 1)
}
function dropColumn(index: number) {
  removeColumn(props.table, index)
  emit('edit')
  focus(0, Math.min(index, props.table.keys.length - 1))
}
function addRow() {
  const { keys, rows } = props.table
  if (rows.length >= 100) return
  rows.push(keys.map(() => ''))
  page.value = Math.ceil(rows.length / size)
  emit('edit')
  focus(rows.length, 0)
}
function dropRow(index: number) {
  const { rows } = props.table
  if (rows.length <= 1) return
  rows.splice(index, 1)
  page.value = Math.min(page.value, Math.ceil(rows.length / size))
  emit('edit')
  focus(Math.min(index + 1, rows.length), 0)
}
</script>

<template>
  <div class="grid-toolbar grid-actions">
    <strong class="grid-summary">{{ table.rows.length }} 行 · {{ table.keys.length }} 列</strong>
    <NButton size="small" :disabled="table.rows.length >= 100" @click="addRow">
      <template #icon><IconPlus /></template>新增行
    </NButton>
    <NButton size="small" :disabled="table.keys.length >= 64" @click="addColumn">
      <template #icon><IconPlus /></template>新增列
    </NButton>
  </div>
  <div class="grid-scroll" tabindex="0" role="region" aria-label="编辑数据行列">
    <NTable size="small" class="grid-table" :style="{ minWidth: 78 + table.keys.length * 164 + 'px' }">
      <thead>
        <tr>
          <th scope="col" class="grid-index">行号</th>
          <th v-for="(_, col) in table.keys" :key="col" scope="col">
            <NDropdown trigger="click" :options="[
              { key: 'label', label: '设为名称列', disabled: col === table.label },
              { key: 'value', label: '设为数值列', disabled: col === table.value },
            ]" @select="emit('map', $event, col)">
              <NButton text class="grid-mapping" :type="col === table.label || col === table.value ? 'primary' : 'default'"
                :aria-label="'第 ' + (col + 1) + ' 列映射：' + role(col)" aria-haspopup="menu">
                第 {{ col + 1 }} 列 · {{ role(col) }} <IconDown aria-hidden="true" />
              </NButton>
            </NDropdown>
            <code v-if="published && (col === table.label || col === table.value)" class="grid-published">
              CMS · {{ col === table.label ? published.label : published.value }}
            </code>
            <div class="grid-toolbar">
              <NInput size="small" :value="table.keys[col]" placeholder="列名"
                :input-props="{ id: id + '-0-' + col, 'aria-label': '第 ' + (col + 1) + ' 列名称' }"
                @update:value="table.keys[col] = $event; emit('edit')" />
              <Tool size="small" :label="'删除第 ' + (col + 1) + ' 列'" :disabled="table.keys.length <= 2"
                @click="dropColumn(col)"><IconDelete /></Tool>
            </div>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in rows" :key="start + i">
          <th scope="row">
            <div class="grid-toolbar">
              {{ start + i + 1 }}
              <Tool size="small" :label="'删除第 ' + (start + i + 1) + ' 行'" :disabled="table.rows.length <= 1"
                @click="dropRow(start + i)"><IconDelete /></Tool>
            </div>
          </th>
          <td v-for="(cell, col) in row" :key="col">
            <NInput type="textarea" :autosize="{ minRows: 1, maxRows: 3 }" size="small"
              :value="display(cell)" :placeholder="cell === undefined ? '缺少字段'
                : cell === null ? '空值' : typeof cell === 'object' ? '不支持嵌套值' : '填写内容'"
              :input-props="{ id: id + '-' + (start + i + 1) + '-' + col,
                'aria-label': '第 ' + (start + i + 1) + ' 行第 ' + (col + 1) + ' 列' }"
              @update:value="row[col] = $event; emit('edit')" />
          </td>
        </tr>
      </tbody>
    </NTable>
  </div>
  <NPagination v-if="table.rows.length > size" v-model:page="page" simple size="small"
    :page-size="size" :item-count="table.rows.length" />
</template>

<style scoped>
.grid-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  justify-content: space-between;
}
.grid-summary {
  margin-inline-end: auto;
  font-size: 13px;
}
.grid-actions {
  flex-wrap: wrap;
}
.grid-mapping {
  min-height: 26px;
  font-size: 12px;
}
.grid-published {
  display: block;
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.grid-scroll {
  overflow: auto;
}
.grid-table {
  table-layout: fixed;
}
.grid-index {
  width: 76px;
}
</style>
