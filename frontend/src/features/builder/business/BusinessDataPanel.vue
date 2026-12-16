<script setup lang="ts">
import { computed, onMounted, ref, toRaw, watch } from 'vue'
import { NButton, NSelect, NTable } from 'naive-ui'
import type { BuilderDocument, BuilderPage } from '../core/types'
import type { PublicBuilderCommand } from '../core/commands'
import { PROJECT_INSTANCE } from '../core/projectComponents'
import { parseBusinessRepeat, businessRepeatFields, checkedBusinessFields, businessRowValues, type BusinessRepeat } from '../core/businessRepeat'
import type { TemplatePackage } from '../packages/types'
import { subtree } from '../project/authoring'
import { createBusinessApi, type BusinessQuery } from './api'
import { useBusinessPreview } from './useBusinessPreview'
import ProductPageAuthoring from './ProductPageAuthoring.vue'
import BusinessManagement from './BusinessManagement.vue'
import './business.css'

const props = defineProps<{ document: BuilderDocument; page: BuilderPage; selectedNodeId: string | null; templatePackage: TemplatePackage; createPage: (sort: number, mode: 'blank' | 'copy') => BuilderPage; canCreate: boolean }>()
const emit = defineEmits<{ dispatch: [command: PublicBuilderCommand]; selectNode: [id: string]; selectPage: [id: string] }>()
const api = createBusinessApi()
const preview = useBusinessPreview(() => props.document.id)
const queries = ref<BusinessQuery[]>([])
const canManage = ref(false)
const actionRevision = ref(0)
const supportsProducts = computed(() => ['layout.grid','business.table','business.edit-form']
  .every(type => props.templatePackage.editorComponents.has(type)))
const catalogState = ref<'loading' | 'ready' | 'error'>('loading')
const instances = computed(() => [...subtree(props.page.root)].filter(node => node.componentType === PROJECT_INSTANCE))
const instance = computed(() => instances.value.find(node => node.id === props.selectedNodeId))
const definitions = computed(() => props.document.projectComponents ?? {})
const instanceOptions = computed(() => instances.value.map(node => ({
  value: node.id, label: (node.editor.label || definitions.value[String(node.props.definitionId)]?.name || '组件实例') + ' · ' + node.id,
})))
const definition = computed(() => instance.value && definitions.value[String(instance.value.props.definitionId)])
const fields = computed(() => definition.value ? businessRepeatFields(definition.value, toRaw(props.templatePackage.components)) : [])
const assetKeys = computed(() => {
  if (!definition.value) return new Set<string>()
  const nodes = new Map([...subtree(definition.value.root)].map(node => [node.id, node]))
  return new Set(fields.value.filter(field => {
    const node = nodes.get(field.nodeId)
    return node && props.templatePackage.editorComponents.get(node.componentType)?.propertySchemas[field.property]?.kind === 'asset'
  }).map(field => field.key))
})
const queryId = ref<string | null>(null)
const query = computed(() => queries.value.find(item => item.id === queryId.value))
const queryOptions = computed(() => queries.value.map(item => ({ value: item.id, label: item.name + (item.public ? ' · 公开' : ' · 仅编辑器') })))
const columns = computed(() => query.value?.columns.map(column => ({ value: column, label: column })) ?? [])
const mapping = ref<BusinessRepeat['fields']>({})
const formats = [{ value: 'text', label: '原文' }, { value: 'cnyCents', label: '人民币（分转元）' }]
const result = computed(() => query.value ? preview.states.get(query.value.id) : undefined)
const mappedFields = computed(() => Object.fromEntries(fields.value.flatMap(field => {
  const mapped = mapping.value[field.key]
  return mapped && query.value?.columns.includes(mapped.column) ? [[field.key, mapped]] : []
})))
function displayCell(value: string | undefined) {
  if (!value) return '—'
  if (/^data:image\//i.test(value)) return '图片'
  return value.length > 160 ? value.slice(0, 160) + '…' : value
}
const sample = computed(() => {
  if (!definition.value || result.value?.status !== 'ready' || !result.value.rows.length || !query.value
    || !Object.keys(mappedFields.value).length) return
  const repeat = { queryId:query.value.id, fields:mappedFields.value }
  const registry = toRaw(props.templatePackage.components)
  try {
    const schemas = checkedBusinessFields(repeat, definition.value, registry)
    return { values: businessRowValues(repeat, schemas, result.value.rows[0]!, registry), error: false }
  } catch { return { values: {}, error: true } }
})
const editable = computed(() => instance.value && !instance.value.editor.locked)
async function loadCatalog() {
  catalogState.value = 'loading'
  try {
    const catalog = await api.catalog(props.document.id)
    queries.value = catalog.queries
    canManage.value = catalog.canManage
    catalogState.value = 'ready'
  } catch { catalogState.value = 'error' }
}
onMounted(loadCatalog)
watch([() => instance.value?.id, () => instance.value?.props.repeat], () => {
  const binding = parseBusinessRepeat(instance.value?.props.repeat)
  queryId.value = binding?.queryId ?? null
  mapping.value = binding?.fields ?? {}
}, { immediate: true })
watch(query, current => { if (current) void preview.load(current.id) }, { immediate: true })
function chooseQuery(id: string) {
  queryId.value = id
  mapping.value = {}
}
function setColumn(key: string, column: string | null) {
  if (!column) delete mapping.value[key]
  else mapping.value[key] = { column, format: mapping.value[key]?.format ?? 'text' }
}
function apply(remove = false) {
  if (!editable.value || !instance.value || (!remove && (!query.value || !Object.keys(mappedFields.value).length))) return
  emit('dispatch', { type:'UpdateProps', nodeId:instance.value.id, patch:{
    repeat: remove ? '' : JSON.stringify({ queryId: query.value!.id, fields: mappedFields.value }),
  } })
}
function refreshConnections() {
  actionRevision.value++
  for (const id of preview.actions.states.keys()) void preview.actions.load(id, true)
  for (const item of queries.value) {
    if (preview.states.has(item.id)) void preview.load(item.id, true)
  }
}
function added(item: BusinessQuery) {
  queries.value = [...queries.value, item]
  chooseQuery(item.id)
}
</script>

<template>
  <ProductPageAuthoring v-if="supportsProducts" :document="document" :page="page" :selected-node-id="selectedNodeId" :create-page="createPage" :template-package="templatePackage"
    :can-create="canCreate" :action-revision="actionRevision" @dispatch="emit('dispatch', $event)"
    @select-node="emit('selectNode', $event)" @select-page="emit('selectPage', $event)" />
  <section class="business-panel" aria-label="业务数据">
    <h3 class="business-title">业务查询</h3>
    <p v-if="catalogState === 'loading'" class="business-note" role="status">正在读取查询目录…</p>
    <template v-else-if="catalogState === 'error'">
      <p class="business-note" role="alert">无法读取查询目录。</p>
      <NButton size="small" @click="loadCatalog">重新读取</NButton>
    </template>
    <template v-else>
      <label v-if="instances.length" class="business-field">
        页面中的列表模板
        <NSelect data-business-instance :value="instance?.id ?? null" :options="instanceOptions" placeholder="选择组件实例"
          aria-label="页面中的列表模板" @update:value="emit('selectNode', $event)" />
      </label>
      <p v-if="!instance" class="business-note">选择页面中的项目组件实例，即可将查询结果逐行显示在画布上。</p>
      <label v-if="queries.length" class="business-field">
        命名查询
        <NSelect data-business-query :value="queryId" :options="queryOptions" placeholder="选择查询" aria-label="命名查询"
          @update:value="chooseQuery" />
      </label>
      <p v-else class="business-note" role="status">当前项目还没有可用查询。</p>
      <template v-if="instance && query">
        <p v-if="!fields.length" class="business-note">请在组件定义中公开可用于列表的文字或图片字段。</p>
        <fieldset v-for="field in fields" :key="field.key" class="business-mapping" :disabled="!editable">
          <legend class="business-field-name">{{ field.label }}</legend>
          <NSelect :data-business-column="field.key" :aria-label="field.label + '对应的列'" :options="columns"
            :disabled="!editable" clearable placeholder="选择列" :value="mapping[field.key]?.column ?? null"
            @update:value="setColumn(field.key, $event)" />
          <NSelect :data-business-format="field.key" :aria-label="field.label + '的显示格式'" :options="assetKeys.has(field.key) ? formats.slice(0,1) : formats"
            :value="mapping[field.key]?.format ?? 'text'" :disabled="!editable || !mapping[field.key] || assetKeys.has(field.key)"
            @update:value="mapping[field.key]!.format = $event" />
        </fieldset>
        <p v-if="sample?.error" role="alert" class="business-note">样例记录与字段格式不匹配，请检查列或显示格式。</p>
        <div v-else-if="sample" class="business-note" aria-label="第一条记录的映射结果">
          <strong>首条记录映射</strong>
          <p v-for="field in fields.filter(item => mapping[item.key])" :key="field.key" class="business-note">
            {{ field.label }} · {{ displayCell(sample.values[field.key]) }}
          </p>
        </div>
        <NButton data-business-apply type="primary" :disabled="!editable || !Object.keys(mappedFields).length" @click="apply()">应用列表绑定</NButton>
      </template>
      <NButton v-if="instance?.props.repeat" data-business-unbind :disabled="!editable" @click="apply(true)">解除列表绑定</NButton>
      <template v-if="query">
        <h4 class="business-title">查询预览</h4>
        <p class="business-note">{{ query.public ? '可用于公开站点' : '仅供编辑器使用' }} · {{ query.columns.join('、') }}</p>
        <p v-if="result?.status === 'error'" role="alert" class="business-note">查询预览失败，请检查连接与查询配置。</p>
        <p v-else-if="result?.status !== 'ready'" class="business-note" role="status">正在读取记录…</p>
        <p v-else-if="!result.rows.length" class="business-note" role="status">查询没有返回记录。</p>
        <template v-else>
          <p class="business-note" role="status">共读取 {{ result.rows.length }} 条，预览前 {{ Math.min(5, result.rows.length) }} 条。</p>
          <div class="business-table" tabindex="0" aria-label="查询结果表，可横向滚动" role="region">
            <NTable size="small" single-line>
              <thead><tr><th v-for="col in query.columns" :key="col" scope="col">{{ col }}</th></tr></thead>
              <tbody><tr v-for="(row, index) in result.rows.slice(0,5)" :key="index"><td v-for="col in query.columns" :key="col">{{ displayCell(row[col]) }}</td></tr></tbody>
            </NTable>
          </div>
        </template>
        <NButton size="small" :disabled="result?.status === 'loading'" @click="preview.load(query.id, true)">刷新预览</NButton>
      </template>
      <BusinessManagement v-if="canManage" :supports-products="supportsProducts" :document-id="document.id" @query-created="added" @action-created="actionRevision++"
        @connection-changed="refreshConnections" />
    </template>
  </section>
</template>
