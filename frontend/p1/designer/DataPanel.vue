<script setup lang="ts">
import { computed, inject, nextTick, ref, onMounted } from 'vue'
import { NDrawer, NDrawerContent, NInput, NButton, NAlert, NEmpty, NTabs, NTabPane, type InputInst } from 'naive-ui'
import { systemEditorKey } from './systemEditor'
import TokenPanel from './TokenPanel.vue'
import { IconPlus, IconDelete } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignDoc, Variable } from './model'
import { bindingCounts, variableError } from './variables'

const props = defineProps<{ doc: DesignDoc }>()
const editor = inject(systemEditorKey, null)
const tab = ref('variables')
const selected = computed(() => editor?.selected.value.length === 1 ? editor.selected.value[0] : undefined)
const emit = defineEmits<{ close: []; apply: [items: Variable[]] }>()
const counts = bindingCounts(props.doc)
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
  if (!error.value && changed.value) emit('apply', values.value)
}
</script>
<template>
  <NDrawer v-model:show="show" placement="right" width="min(410px, 94vw)" @after-leave="emit('close')">
    <NDrawerContent title="项目数据" closable>
      <NTabs v-model:value="tab" type="line">
      <NTabPane name="variables" tab="文本变量">
      <NEmpty v-if="!rows.length" description="暂无项目字段" />
      <div class="design-data-list">
        <div v-for="(item, i) in rows" :key="item.id" class="design-data-row">
          <div class="design-data-key">
            <NInput
              :ref="(input) => capture(item.id, input)"
              v-model:value="item.key"
              :readonly="!!item.uses"
              placeholder="字段名"
              :input-props="{ 'aria-label': '字段名 ' + (i + 1) }"
            />
            <small v-if="item.uses" class="design-data-count">{{ item.uses }} 处引用</small>
            <Tool v-else :label="'删除字段 ' + (i + 1)" @click="rows.splice(i, 1)"><IconDelete /></Tool>
          </div>
          <NInput
            v-model:value="item.value"
            type="textarea"
            :autosize="{ minRows: 1, maxRows: 6 }"
            :input-props="{ 'aria-label': '字段值 ' + (i + 1) }"
            placeholder="字段值"
          />
        </div>
      </div>
      <NButton class="design-data-add" block dashed :disabled="rows.length >= 40" @click="add"
        ><template #icon><IconPlus /></template>添加字段</NButton
      >
      <NAlert v-if="error && !waitingForKey" type="warning" :show-icon="false" role="alert">{{ error }}</NAlert>
      </NTabPane>
      <NTabPane v-if="editor" name="tokens" tab="样式令牌" display-directive="show:lazy">
        <TokenPanel :doc="doc" :node="selected" :locked="editor.locked.value" :execute="editor.execute" />
      </NTabPane>
      </NTabs>
      <template v-if="tab === 'variables'" #footer>
        <div class="design-tools">
          <NButton @click="show = false">取消</NButton>
          <NButton type="primary" :disabled="!!error || !changed" @click="apply">应用数据</NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
<style scoped>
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
</style>
