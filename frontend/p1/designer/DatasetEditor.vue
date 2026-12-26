<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { NButton, NCheckbox, NInput, NModal, NSelect } from 'naive-ui'
import { IconUpload, IconDownload, IconSwap } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import example from './datasetExample.json?raw'
import type { Collection } from './collections'
import type { WidgetConfig } from './model'
import { readData, dataLimit } from './dataset'
import { draftTable } from './datasetDraft'
import { alignImportedColumns, datasetCollection, projectCollectionDraft } from './datasetCollection'
import { isDatasetFeed } from './publicDataset'
import { checkDatasetSample, datasetPath } from './datasetBinding'
import DatasetGrid from './DatasetGrid.vue'
import DatasetSimulation from './datasetSimulation.vue'

const props = defineProps<{ config: WidgetConfig; collections?: Collection[] }>()
const emit = defineEmits<{ apply: [config: WidgetConfig]; close: [] }>()
const source = ref('')
const error = ref('')
const file = ref<HTMLInputElement>()
const loading = ref(false)
const table = ref(draftTable(props.config))
const snapshot = ref(false)
const feed = ref(props.config.dataset?.feed ?? '')
const sample = ref('')
const sources = computed(() => (props.collections ?? []).map(item => ({
  key: item.key, name: item.name, published: !!item.publish, ...datasetCollection(item, props.config.kind),
})))
const collectionOptions = computed(() => sources.value.filter(item => item.published).map(item => ({
  value: item.key,
  label: item.name + ' · ' + item.key + (item.error ? '（' + item.error + '）' : ''),
  disabled: !!item.error,
})))
const collection = computed(() => sources.value.find(item => item.key === feed.value))
const feedError = computed(() => feed.value && !isDatasetFeed(feed.value)
  ? '标识需为 1 至 40 位，以小写英文字母开头，仅含小写字母、数字和短横线。' : collection.value?.error ?? '')
const dataset = ref({
  pageSize: props.config.dataset?.pageSize ?? 5,
  searchable: props.config.dataset?.searchable ?? true,
  sortable: props.config.dataset?.sortable ?? true,
})
const options = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: i + 1 + ' 行' }))
function columns(other: number) {
  return table.value.keys.map((key, value) => ({
    label: (value + 1) + ' · ' + (key.trim() || '未命名'), value, disabled: value === other,
  }))
}
function mapField(field: 'label' | 'value', col: number) {
  const other = field === 'label' ? 'value' : 'label'
  if (table.value[other] === col) table.value[other] = table.value[field]
  table.value[field] = col
}
function changeFeed(next: string) {
  if (next === feed.value) return
  sample.value = ''
  feed.value = next
  if (source.value.trim()) table.value = alignImportedColumns(table.value, collection.value?.columns)
}
const preview = computed(() => {
  try {
    return projectCollectionDraft(table.value, props.config.kind, collection.value?.columns)
  } catch (e) {
    return (e as Error).message
  }
})
const checked = computed(() => {
  if (!feed.value || feedError.value || typeof preview.value === 'string') return
  try {
    return checkDatasetSample(sample.value, preview.value, props.config.kind)
  } catch (e) {
    return (e as Error).message
  }
})
const issue = computed(() => error.value || feedError.value ||
  (typeof preview.value === 'string' ? preview.value : '') || (typeof checked.value === 'string' ? checked.value : ''))
// 只投影快照与允许持久化的配置，样例和模拟状态均不进入历史。
const binding = computed<WidgetConfig | undefined>(() => {
  if (feedError.value || typeof preview.value === 'string') return
  const { label, value, items } = preview.value
  const fields: WidgetConfig['dataset'] = { ...dataset.value, label, value }
  if (feed.value) fields.feed = feed.value
  return { kind: props.config.kind, items, dataset: fields }
})
const placeholder = computed(() => {
  if (typeof preview.value === 'string') return 'JSON 对象数组'
  const { label, value, items } = preview.value
  return JSON.stringify([{ [label]: items[0].label, [value]: items[0].value }])
})

let pending: AbortController | undefined
function stop() {
  pending?.abort()
  pending = undefined
  loading.value = false
}
onBeforeUnmount(stop)
function edit() {
  stop()
  source.value = ''
  error.value = ''
}
function update(text: string) {
  stop()
  source.value = text
  error.value = ''
  try {
    const data = text.trim() ? readData(text) : undefined
    const draft = draftTable(props.config, data)
    table.value = data ? alignImportedColumns(draft, collection.value?.columns) : draft
    snapshot.value = false
  } catch (e) {
    error.value = (e as Error).message
  }
}

function loadExample() {
  edit()
  table.value = draftTable(props.config, readData(example))
  snapshot.value = true
}
async function loadFile() {
  const entry = file.value?.files?.[0]
  if (!entry || !file.value) return
  file.value.value = ''
  stop()
  const request = new AbortController()
  pending = request
  loading.value = true
  error.value = ''
  try {
    if (entry.size > dataLimit) throw Error('文件不能超过 256 KB')
    const text = await entry.text().catch(() => { throw Error('无法读取文件，请重新选择') })
    if (request.signal.aborted) return
    if (!text.trim()) throw Error('文件为空')
    update(text)
  } catch (e) {
    if (!request.signal.aborted) error.value = (e as Error).message
  } finally {
    if (pending === request) stop()
  }
}
function apply(asDataset = true) {
  if (loading.value || issue.value || !binding.value) return
  const { kind, items } = binding.value
  if (!asDataset && (items.length > 12 || snapshot.value || feed.value)) return
  emit('apply', asDataset ? binding.value : { kind, items })
  emit('close')
}
</script>

<template>
  <NModal show @update:show="emit('close')" preset="card" title="数据集" :mask-closable="false"
    class="dataset-modal" style="width: min(1040px, calc(100% - 24px))">
    <div class="dataset-body">
      <section class="dataset-section" aria-label="快照与字段">
        <div class="dataset-line">
          <strong>公开快照</strong>
          <div class="dataset-actions">
            <NButton size="small" :disabled="loading" @click="file?.click()">
              <template #icon><IconUpload /></template>导入文件
            </NButton>
            <NButton size="small" :disabled="loading" @click="loadExample">
              <template #icon><IconDownload /></template>读取 JSON 示例
            </NButton>
            <input ref="file" type="file" hidden accept=".json,.tsv,.txt" @change="loadFile" />
          </div>
        </div>
        <small class="dataset-note">
          只保存映射的两列。交付后所有行公开，请勿导入隐私或凭据。
        </small>
        <NInput type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" :value="source"
          :input-props="{ 'aria-label': '数据源' }" placeholder="粘贴 JSON 对象数组或含表头的制表符数据"
          @update:value="update" />
        <div v-if="loading" class="dataset-line" role="status">
          正在读取数据…
          <NButton size="small" @click="stop">停止读取</NButton>
        </div>
        <div v-else-if="error" class="dataset-line">
          <p role="alert" class="dataset-error">{{ error }}</p>
          <NButton size="small" @click="edit">返回编辑</NButton>
        </div>
        <template v-else>
          <DatasetGrid :table="table" :published="collection?.columns" @edit="edit" @map="mapField" />
          <div class="dataset-line">
            <strong>{{ collection?.columns ? '快照字段映射' : '字段映射' }}</strong>
            <small class="dataset-note">{{ config.kind === 'chart' ? '条形图数值为 1 至 7 位数字' : '名称必填，数值可为空文本' }}</small>
          </div>
          <div class="dataset-pair">
            <label class="dataset-field">名称列<NSelect v-model:value="table.label" aria-label="名称列" filterable
              :options="columns(table.value)" /></label>
            <div class="dataset-swap">
              <Tool label="交换名称列和数值列" @click="mapField('label', table.value)"><IconSwap /></Tool>
            </div>
            <label class="dataset-field">数值列<NSelect v-model:value="table.value" aria-label="数值列" filterable
              :options="columns(table.label)" /></label>
          </div>
          <p v-if="typeof preview === 'string'" role="alert" class="dataset-error">{{ preview }}</p>
          <div class="dataset-line">
            <NCheckbox v-model:checked="dataset.searchable">搜索</NCheckbox>
            <NCheckbox v-model:checked="dataset.sortable">排序</NCheckbox>
            <NSelect v-model:value="dataset.pageSize" aria-label="每页行数" style="width: 100px" :options="options" />
          </div>
        </template>
      </section>
      <section v-if="!error && !loading" class="dataset-section dataset-connection" aria-label="绑定与模拟">
        <div class="dataset-source">
          <div class="dataset-line">
            <strong>公开接口（可选）</strong>
            <NButton v-if="feed" size="small" quaternary @click="changeFeed('')">清除绑定</NButton>
          </div>
          <NSelect v-if="collectionOptions.length" aria-label="CMS 公开集合" placeholder="选择 CMS 公开集合"
            :options="collectionOptions" :value="collection?.published ? collection.key : null"
            :consistent-menu-width="true" filterable @update:value="changeFeed" />
          <small v-else-if="collections?.length" class="dataset-note">暂无已公开的 CMS 集合</small>
          <NInput :value="feed" placeholder="数据源标识，例如 events-2026" @update:value="changeFeed"
            :status="feedError ? 'error' : undefined"
            :input-props="{ 'aria-label': '公开数据源标识', 'aria-invalid': !!feedError, autocomplete: 'off' }" />
          <small v-if="feedError" role="alert" class="dataset-error">{{ feedError }}</small>
          <template v-else-if="feed">
            <code class="dataset-path">GET {{ datasetPath(feed) }}</code>
            <small v-if="binding?.dataset" class="dataset-path">
              名称：{{ binding.dataset.label }} · 数值：{{ binding.dataset.value }}
            </small>
            <small v-if="collection?.columns" class="dataset-note">仅使用已发布记录的两列。无记录时显示空态，读取失败时回退公开快照。</small>
            <small v-else class="dataset-note">部署站点需提供同源匿名接口，返回 JSON 对象数组（最多 100 行、256 KB）。读取失败回退快照。</small>
            <div class="dataset-line">
              <strong>响应样例</strong>
              <small class="dataset-note">可选 · 只在本地校验，不保存</small>
            </div>
            <NInput type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" v-model:value="sample"
              :placeholder="placeholder" clearable :status="typeof checked === 'string' ? 'error' : undefined"
              :input-props="{ 'aria-label': '响应样例', 'aria-invalid': typeof checked === 'string' }" />
            <small v-if="typeof checked === 'string'" role="alert" class="dataset-error">{{ checked }}</small>
            <small v-else-if="checked" class="dataset-note" role="status">
              {{ checked.length ? '映射校验通过 · ' + checked.length + ' 行' : '空数组合法，无法验证字段' }}
            </small>
          </template>
          <small v-else class="dataset-note">留空仅使用快照。标识为 1 至 40 位小写字母、数字或短横线，以字母开头。</small>
        </div>
        <DatasetSimulation v-if="binding && !feedError && typeof checked !== 'string'" :config="binding" :sample="checked" />
      </section>
    </div>
    <template #footer>
      <div class="dataset-line">
        <small v-if="issue" class="dataset-error">{{ error ? '请修正数据源' : feedError ? '请修正接口标识'
          : typeof preview === 'string' ? '请检查快照与字段映射' : '请修正或清空响应样例' }}</small>
        <small v-else-if="!loading" class="dataset-note">应用后以 {{ table.rows.length }} 行快照替换原有 {{ config.items.length }} 行</small>
        <NButton v-if="config.dataset && !snapshot && !feed && table.rows.length <= 12"
          quaternary :disabled="!!issue || loading" @click="apply(false)">
          转为普通条目
        </NButton>
        <div class="dataset-actions">
          <NButton @click="emit('close')">取消</NButton>
          <NButton type="primary" :disabled="!!issue || loading" @click="apply()">
            {{ snapshot ? '确认应用快照' : '应用数据集' }}
          </NButton>
        </div>
      </div>
    </template>
  </NModal>
</template>
<style scoped>
.dataset-body {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 20px;
  max-height: calc(100dvh - 220px);
  overflow: auto;
  padding: 2px;
}
.dataset-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 12px;
}
.dataset-connection {
  padding-inline-start: 20px;
  border-inline-start: 1px solid var(--line);
  gap: 20px;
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
.dataset-source {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}
.dataset-pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: end;
  gap: 6px;
}
.dataset-field {
  min-width: 0;
  line-height: 2;
}
.dataset-path {
  overflow-wrap: anywhere;
  font-size: 13px;
}
.dataset-note {
  color: var(--muted);
  overflow-wrap: anywhere;
}
.dataset-error {
  margin: 0;
  color: light-dark(#b53338, #ff999d);
  overflow-wrap: anywhere;
}
@media (max-width: 850px) {
  .dataset-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .dataset-connection {
    border-inline-start: none;
    padding-inline-start: 0;
    border-block-start: 1px solid var(--line);
    padding-block-start: 16px;
  }
}
@media (max-width: 440px) {
  .dataset-pair {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }
  .dataset-field {
    grid-column: 1;
  }
  .dataset-swap {
    grid-row: 1 / 3;
    grid-column: 2;
  }
}
</style>
