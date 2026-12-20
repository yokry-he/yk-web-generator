<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { NButton, NCheckbox, NInput, NModal, NSelect, NTable } from 'naive-ui'
import { IconUpload } from '@arco-design/web-vue/es/icon'
import type { WidgetConfig } from './model'
import { readData, projectRows, dataLimit } from './dataset'
const props = defineProps<{ config: WidgetConfig }>()
const emit = defineEmits<{ apply: [config: WidgetConfig]; close: [] }>()
const source = ref('')
const error = ref('')
const file = ref<HTMLInputElement>()
const loading = ref(false)
const chart = props.config.kind === 'chart'
const dataset = ref<NonNullable<WidgetConfig['dataset']>>({
  label: chart ? '类别' : '项目',
  value: chart ? '数值' : '内容',
  pageSize: 5,
  searchable: true,
  sortable: true,
  ...props.config.dataset,
})
const options = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: i + 1 + ' 行' }))
let ticket = 0
onBeforeUnmount(() => {
  ticket++
})
const data = computed(() => {
  if (!source.value.trim()) return null
  try {
    return readData(source.value)
  } catch (e) {
    return (e as Error).message
  }
})
function update(text: string) {
  ticket++
  loading.value = false
  source.value = text
  error.value = ''
  const table = data.value
  if (table && typeof table !== 'string') {
    const keys = table.keys
    if (!keys.includes(dataset.value.label)) dataset.value.label = keys[0]
    if (!keys.includes(dataset.value.value) || dataset.value.value === dataset.value.label)
      dataset.value.value = keys.find((key) => key !== dataset.value.label)!
  }
}
async function load() {
  const input = file.value
  const entry = input?.files?.[0]
  if (!entry || !input) return
  input.value = ''
  const id = ++ticket
  loading.value = true
  try {
    if (entry.size > dataLimit) throw Error('文件不能超过 256 KB')
    const text = await entry.text()
    if (id !== ticket) return
    if (!text.trim()) throw Error('文件为空')
    update(text)
  } catch (e) {
    if (id === ticket) error.value = (e as Error).message
  } finally {
    if (id === ticket) loading.value = false
  }
}
const keys = computed(() =>
  data.value && typeof data.value !== 'string' ? data.value.keys.map((key) => ({ label: key, value: key })) : [],
)
const rows = computed(() => {
  const table = data.value
  if (!table) return props.config.items
  if (typeof table === 'string') return table
  try {
    return projectRows(table, dataset.value.label, dataset.value.value, props.config.kind)
  } catch (e) {
    return (e as Error).message
  }
})
function apply() {
  if (loading.value || error.value || typeof rows.value === 'string') return
  emit('apply', {
    kind: props.config.kind,
    dataset: { ...dataset.value },
    items: rows.value.map((item) => ({ ...item })),
  })
  emit('close')
}
function remove() {
  if (props.config.items.length > 12) return
  emit('apply', { kind: props.config.kind, items: props.config.items })
  emit('close')
}
</script>
<template>
  <NModal
    show
    @update:show="emit('close')"
    preset="card"
    title="数据集"
    :mask-closable="false"
    class="dataset-modal"
    style="width: min(540px, calc(100% - 24px))"
  >
    <div class="dataset-body">
      <div class="dataset-line">
        <strong>公开数据</strong>
        <NButton size="small" :loading="loading" @click="file?.click()"
          ><template #icon><IconUpload /></template>导入文件</NButton
        >
        <input ref="file" type="file" hidden accept=".json,.tsv,.txt" @change="load" />
      </div>
      <NInput
        type="textarea"
        :autosize="{ minRows: 3, maxRows: 5 }"
        :value="source"
        :input-props="{ 'aria-label': '数据源' }"
        placeholder="保留当前数据，或粘贴 JSON 数组、含表头的制表符数据"
        @update:value="update"
      />
      <div v-if="keys.length" class="dataset-pair">
        <label>名称列<NSelect v-model:value="dataset.label" aria-label="名称列" :options="keys" /></label>
        <label>数值列<NSelect v-model:value="dataset.value" aria-label="数值列" :options="keys" /></label>
      </div>
      <p v-if="error || typeof rows === 'string'" role="alert" class="dataset-error">{{ error || rows }}</p>
      <template v-else>
        <div class="dataset-line">
          <strong>预览 · {{ rows.length }} 行</strong
          ><span v-if="data">将替换当前 {{ config.items.length }} 行</span>
        </div>
        <NTable class="dataset-sample" size="small" :single-line="false">
          <thead>
            <tr>
              <th scope="col">{{ dataset.label }}</th>
              <th scope="col">{{ dataset.value }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in rows.slice(0, 3)" :key="i">
              <td>{{ row.label }}</td>
              <td>{{ row.value }}</td>
            </tr>
          </tbody>
        </NTable>
      </template>
      <div class="dataset-line">
        <NCheckbox v-model:checked="dataset.searchable">搜索</NCheckbox>
        <NCheckbox v-model:checked="dataset.sortable">排序</NCheckbox>
        <NSelect v-model:value="dataset.pageSize" aria-label="每页行数" style="width: 100px" :options="options" />
      </div>
      <div class="dataset-line">
        <NButton v-if="config.dataset && config.items.length <= 12" quaternary @click="remove"
          >转为普通条目</NButton
        >
        <div class="dataset-actions">
          <NButton @click="emit('close')">取消</NButton>
          <NButton type="primary" :disabled="!!error || loading || typeof rows === 'string'" @click="apply"
            >应用数据集</NButton
          >
        </div>
      </div>
    </div>
  </NModal>
</template>
<style scoped>
.dataset-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  max-height: calc(100dvh - 128px);
  overflow: auto;
  padding: 2px;
}
.dataset-line,
.dataset-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
  flex-wrap: wrap;
}
.dataset-actions {
  margin-inline-start: auto;
}
.dataset-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  line-height: 2;
}
.dataset-sample {
  table-layout: fixed;
  overflow-wrap: anywhere;
}
.dataset-error {
  margin: 0;
  color: var(--danger, #b53338);
  overflow-wrap: anywhere;
}
</style>
