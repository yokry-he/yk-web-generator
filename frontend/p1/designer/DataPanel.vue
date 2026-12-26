<script setup lang="ts">
import { computed, inject, nextTick, ref, onMounted, watch } from 'vue'
import { NDrawer, NDrawerContent, NInput, NButton, NAlert, NEmpty, NTabs, NTabPane, NModal, type InputInst } from 'naive-ui'
import CollectionEditor from './CollectionEditor.vue'
import { collectionError, collectionValues, editCollections } from './collectionDraft'
import type { Collection } from './collections'
import { systemEditorKey } from './systemEditor'
import TokenPanel from './TokenPanel.vue'
import { IconPlus, IconDelete } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignDoc, DesignNode, Variable, WidgetConfig } from './model'
import DatasetSimulation from './datasetSimulation.vue'
import { datasetPath } from './datasetBinding'
import { bindingCounts, variableError } from './variables'

const props = defineProps<{ doc: DesignDoc; readOnly?: boolean }>()
const editor = inject(systemEditorKey, null)
const tab = ref('variables')
const selected = computed(() => editor?.selected.value.length === 1 ? editor.selected.value[0] : undefined)
const emit = defineEmits<{ close: []; apply: [items: Variable[]]; models: [items: Collection[]] }>()
const counts = bindingCounts(props.doc)
const expanded = ref('')
// 只列出源图层的配置；关联实例共享源绑定，不读取访客提交内容。
const bindings = computed(() => {
  const entries: { id: string; title: string; page: string; summary: string; fields: string; widget?: WidgetConfig }[] = []
  for (const page of props.doc.pages) {
    function visit(node: DesignNode) {
      const { widget, form, id } = node
      if (widget?.dataset) {
        entries.push({
          id, widget, page: page.name, title: node.name || node.text || '公开数据集',
          summary: (widget.kind === 'chart' ? '条形图' : '表格') +
            (widget.dataset.feed ? ' · 公开接口' : ' · 仅快照') +
            ' · 快照 ' + widget.items.length + ' 行',
          fields: '名称：' + widget.dataset.label + ' · 数值：' + widget.dataset.value,
        })
      }
      if (form?.records) {
        const { name, access, workflow } = form.records
        entries.push({
          id, page: page.name, title: name,
          summary: '表单记录 · ' + (access === 'owner' ? '提交人可查' : '仅店员') +
            ' · ' + (workflow === 'review' ? '店员审核' : '直接收件'),
          fields: form.fields.map((field) => field.label).join(' / '),
        })
      }
      node.children.forEach(visit)
    }
    page.nodes.forEach(visit)
  }
  return entries
})
let seq = 0
function row({ key, value }: Variable) {
  return { id: ++seq, key, value, uses: counts.get(key) ?? 0 }
}
const rows = ref((props.doc.variables ?? []).map(row))
// 行号和引用计数只用于抽屉，不进入设计文档。
const values = computed(() => rows.value.map(({ key, value }) => ({ key, value })))
const error = computed(() => variableError(values.value))
const waitingForKey = computed(() => rows.value.some((item) => !item.key && !item.value))
const changed = computed(
  () =>
    rows.value.length !== (props.doc.variables?.length ?? 0) ||
    rows.value.some(
      ({ key, value }, i) => key !== props.doc.variables?.[i].key || value !== props.doc.variables?.[i].value,
    ),
)
const show = ref(false)
onMounted(() => (show.value = true))
const keys = new Map<number, InputInst>()
function capture(id: number, input: unknown) {
  if (input) keys.set(id, input as InputInst)
  else keys.delete(id)
}
function add() {
  rows.value.push(row({ key: '', value: '' }))
  nextTick(() => keys.get(seq)?.focus())
}
function apply() {
  if (!props.readOnly && !modelsChanged.value && !error.value && changed.value) emit('apply', values.value)
}
const drafts = ref(editCollections(props.doc.collections ?? []))
const models = computed(() => collectionValues(drafts.value))
const snapshot = computed(() => JSON.stringify(models.value))
const baseline = ref(snapshot.value)
const modelsChanged = computed(() => snapshot.value !== baseline.value)
const conflict = ref(false)
const modelError = computed(() => conflict.value ? '项目模型已更改，请还原模型后重试。' : collectionError(models.value))
function resetModels() {
  drafts.value = editCollections(props.doc.collections ?? [])
  baseline.value = snapshot.value
  conflict.value = false
}
// 父层成功派发命令后才更新基线；失败时仍可继续修改或重试。
watch(() => props.doc.collections, items => {
  const incoming = JSON.stringify(collectionValues(editCollections(items ?? [])))
  if (incoming === snapshot.value) {
    baseline.value = incoming
    conflict.value = false
  } else if (!modelsChanged.value) resetModels()
  else conflict.value = incoming !== baseline.value
})
function applyModels() {
  if (!props.readOnly && !modelError.value && modelsChanged.value) emit('models', models.value)
}
const discard = ref<'close' | 'models' | null>(null)
function close() {
  if (changed.value || modelsChanged.value) discard.value = 'close'
  else show.value = false
}
function confirmDiscard() {
  if (discard.value === 'models') resetModels()
  else show.value = false
  discard.value = null
}
function tabProps(name: string) {
  return {
    role: 'button', tabindex: 0, 'aria-pressed': tab.value === name,
    onKeydown(event: KeyboardEvent) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        tab.value = name
      }
    },
  }
}
</script>
<template>
  <NDrawer :show="show" placement="right" width="min(410px, 94vw)" @update:show="!$event && close()" @after-leave="emit('close')">
    <NDrawerContent title="项目数据" closable>
      <NTabs v-model:value="tab" type="line" size="small" justify-content="space-between" tab-class="design-data-tab">
      <NTabPane name="variables" tab="文本变量" :tab-props="tabProps('variables')">
      <NEmpty v-if="!rows.length" description="暂无项目字段" />
      <div class="design-data-list">
        <div v-for="(item, i) in rows" :key="item.id" class="design-data-row">
          <div class="design-data-key">
            <NInput
              :ref="(input) => capture(item.id, input)"
              v-model:value="item.key"
              :readonly="readOnly || !!item.uses"
              placeholder="字段名"
              :input-props="{ 'aria-label': '字段名 ' + (i + 1) }"
            />
            <small v-if="item.uses" class="design-data-count">{{ item.uses }} 处引用</small>
            <Tool v-else :disabled="readOnly" :label="'删除字段 ' + (i + 1)" @click="rows.splice(i, 1)"><IconDelete /></Tool>
          </div>
          <NInput
            v-model:value="item.value"
            :readonly="readOnly"
            type="textarea"
            :autosize="{ minRows: 1, maxRows: 6 }"
            :input-props="{ 'aria-label': '字段值 ' + (i + 1) }"
            placeholder="字段值"
          />
        </div>
      </div>
      <NButton class="design-data-add" block dashed :disabled="readOnly || rows.length >= 40" @click="add"
        ><template #icon><IconPlus /></template>添加字段</NButton
      >
      <NAlert v-if="error && !waitingForKey" type="warning" :show-icon="false" role="alert">{{ error }}</NAlert>
      </NTabPane>
      <NTabPane v-if="editor" name="tokens" tab="样式令牌" :tab-props="tabProps('tokens')" display-directive="show:lazy">
        <TokenPanel :doc="doc" :node="selected" :locked="readOnly || editor.locked.value" :execute="editor.execute" />
      </NTabPane>
      <NTabPane name="models" tab="数据模型" :tab-props="tabProps('models')" display-directive="show:lazy">
        <CollectionEditor :items="drafts" :read-only="!!readOnly" />
      </NTabPane>
      <NTabPane name="bindings" tab="数据绑定" :tab-props="tabProps('bindings')">
        <NEmpty v-if="!bindings.length" description="暂无数据集或表单记录绑定" />
        <div v-else class="design-data-list">
          <small class="design-data-count">设计器仅使用快照，公开接口由交付站点读取。表单预览仅模拟提交。</small>
          <div v-for="entry in bindings" :key="entry.id" class="design-data-row design-binding">
            <strong>{{ entry.page }} · {{ entry.title }}</strong>
            <span>{{ entry.summary }}</span>
            <code v-if="entry.widget?.dataset?.feed" class="design-binding-path">GET {{ datasetPath(entry.widget.dataset.feed) }}</code>
            <small class="design-data-count">{{ entry.fields }}</small>
            <template v-if="entry.widget">
              <NButton size="small" :aria-expanded="expanded === entry.id"
                @click="expanded = expanded === entry.id ? '' : entry.id">
                {{ expanded === entry.id ? '收起模拟' : '模拟预览' }}
              </NButton>
              <DatasetSimulation v-if="expanded === entry.id" :config="entry.widget" />
            </template>
          </div>
        </div>
      </NTabPane>
      </NTabs>
      <template v-if="tab === 'variables' || tab === 'models'" #footer>
        <div class="data-actions">
          <small v-if="readOnly" role="status">项目只读</small>
          <template v-if="tab === 'variables'">
            <small v-if="modelsChanged" role="status">请先应用或还原数据模型，以免丢失模型草稿。</small>
            <div class="design-tools">
              <NButton @click="close">取消</NButton>
              <NButton type="primary" :disabled="readOnly || modelsChanged || !!error || !changed" @click="apply">应用数据</NButton>
            </div>
          </template>
          <template v-else>
            <NAlert v-if="modelError" type="warning" :show-icon="false" role="alert">{{ modelError }}</NAlert>
            <small v-if="changed" role="status">文本变量草稿已保留，需单独应用。</small>
            <div class="design-tools">
              <NButton :disabled="!modelsChanged && !conflict" @click="discard = 'models'">还原模型</NButton>
              <NButton type="primary" :disabled="readOnly || !!modelError || !modelsChanged" @click="applyModels">应用全部模型</NButton>
            </div>
          </template>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
  <NModal :show="!!discard" preset="dialog" style="width: min(380px, 92vw)" title="放弃未应用的更改？"
    :content="discard === 'models' ? '仅还原数据模型，保留文本变量草稿。' : '关闭后，未应用的草稿将丢失。'"
    negative-text="继续编辑" positive-text="放弃更改" @update:show="!$event && (discard = null)"
    @positive-click="confirmDiscard" />
</template>
<style scoped>
:global(.design-data-tab:focus-visible) {
  outline: 2px solid currentColor;
  outline-offset: -2px;
}
.data-actions {
  display: grid;
  width: 100%;
  min-width: 0;
  gap: 8px;
  overflow-wrap: anywhere;
}
.data-actions .design-tools {
  justify-content: flex-end;
  flex-wrap: wrap;
}
.design-data-list,
.design-data-row {
  display: grid;
  gap: 10px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.design-data-row {
  border-bottom: 1px solid var(--line);
  padding-block: 4px 16px;
}
.design-data-key {
  display: flex;
  gap: 10px;
  align-items: center;
}
.design-data-count {
  flex: none;
  color: var(--muted);
}
.design-data-add {
  margin-block: 16px;
}
.design-binding {
  overflow-wrap: anywhere;
}
.design-binding-path {
  font-size: 13px;
}
</style>
