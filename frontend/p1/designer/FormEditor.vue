<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { NButton, NCheckbox, NInput, NRadioButton, NRadioGroup, NSwitch } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconDelete, IconPlus } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { radioTheme } from './controls'
import type { FormConfig, FormField } from './model'
import { formFieldLimits } from './FormBlock.vue'

const props = defineProps<{ config: FormConfig }>()
const emit = defineEmits<{ change: [config: FormConfig] }>()
const id = 'form-editor-' + crypto.randomUUID()
const fieldLimit = 8
const emptyMessage = '不能为空，离开输入框时将恢复原值。'
const kinds = [
  { value: 'text', label: '单行' },
  { value: 'textarea', label: '多行' },
  { value: 'email', label: '邮箱' },
] as const
const messages = [
  { key: 'submit', label: '提交按钮', max: 20 },
  { key: 'success', label: '成功提示', max: 200 },
] as const

// 一次文本编辑只生成一步历史。字段用下标定位，配置替换（含撤销、重做）时丢弃旧草稿。
type Target = number | 'submit' | 'success' | 'records'
type Records = NonNullable<FormConfig['records']>
function bind(enabled: boolean) {
  const config = { ...props.config }
  if (enabled) config.records = { name: '表单记录', access: 'staff', workflow: 'receipt' }
  else delete config.records
  emit('change', config)
}
function configure(patch: Partial<Records>) {
  if (props.config.records) emit('change', { ...props.config, records: { ...props.config.records, ...patch } })
}
const draft = ref<{ target: Target; value: string; error: string }>()
const removing = ref<number>()
watch(
  () => props.config,
  () => {
    draft.value = undefined
    removing.value = undefined
  },
)

function draftError(target: Target, value: string, limit: number) {
  if (!value.trim()) return emptyMessage
  if (Array.from(value).length > limit) return `最多 ${limit} 字，离开输入框时将恢复原值。`
  // Go 交付服务会在启动时拒绝含控制字符的字段标签和记录集名称。
  if ((typeof target === 'number' || target === 'records') && /\p{Cc}/u.test(value))
    return '不能包含控制字符，离开输入框时将恢复原值。'
  return ''
}

function currentText(target: Target, value: string) {
  return draft.value?.target === target ? draft.value.value : value
}

function textProps(target: Target, value: string, limit: number, label: string) {
  const current = currentText(target, value)
  const invalid = draft.value?.target === target && !!draft.value.error
  return {
    value: current,
    status: invalid ? ('error' as const) : undefined,
    inputProps: {
      id: id + '-' + target,
      'aria-label': label,
      'aria-invalid': invalid,
      'aria-describedby': invalid ? id + '-error' : undefined,
    },
    onUpdateValue: (value: string) => {
      draft.value = { target, value, error: draftError(target, value, limit) }
    },
    onBlur: commit,
  }
}

function commit() {
  if (!draft.value) return
  const { target, value, error } = draft.value
  draft.value = undefined
  if (error) return
  if (typeof target === 'number') {
    if (value !== props.config.fields[target].label) update(target, { label: value })
  } else if (target === 'records') {
    if (value.trim() !== props.config.records?.name) configure({ name: value.trim() })
  } else if (value !== props.config[target]) {
    emit('change', { ...props.config, [target]: value })
  }
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape' && (draft.value || removing.value !== undefined)) {
    event.preventDefault()
    event.stopPropagation()
    draft.value = undefined
    if (removing.value !== undefined) cancelRemoval()
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    // 让外层保存快捷键拿到本次修改。
    commit()
  } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type === 'text') {
    event.preventDefault()
    commit()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.stopPropagation()
  }
}

function changeFields(fields: FormField[]) {
  emit('change', { ...props.config, fields })
}

function update(index: number, patch: Partial<Omit<FormField, 'id'>>) {
  const fields = props.config.fields.slice()
  fields[index] = { ...fields[index], ...patch }
  changeFields(fields)
}

async function focusLabel(index: number, select = false) {
  await nextTick()
  const input = document.getElementById(id + '-' + index) as HTMLInputElement | null
  input?.focus()
  if (select) input?.select()
}

function add() {
  const fields = props.config.fields
  if (fields.length >= fieldLimit) return
  const label = '字段 ' + (fields.length + 1)
  changeFields([...fields, { id: crypto.randomUUID(), label, kind: 'text', required: false }])
  void focusLabel(fields.length, true)
}

function move(index: number, step: -1 | 1) {
  const fields = props.config.fields.slice()
  const to = index + step
  if (!fields[to]) return
  const [field] = fields.splice(index, 1)
  fields.splice(to, 0, field)
  changeFields(fields)
  void focusLabel(to)
}

async function confirmRemoval(index: number) {
  removing.value = index
  await nextTick()
  document.getElementById(id + '-cancel')?.focus()
}

function cancelRemoval() {
  const index = removing.value
  removing.value = undefined
  if (index !== undefined) void focusLabel(index)
}

function remove(index: number) {
  if (removing.value !== index || props.config.fields.length <= 1) return
  const fields = props.config.fields.filter((_, i) => i !== index)
  removing.value = undefined
  changeFields(fields)
  void focusLabel(Math.min(index, fields.length - 1))
}
</script>

<template>
  <div class="form-editor" @keydown="onKey">
    <div class="form-editor-heading">
      业务记录
      <NSwitch size="small" aria-label="绑定业务记录" :value="!!config.records" @update:value="bind" />
    </div>
    <div v-if="config.records" class="form-editor-binding">
      <label class="form-editor-metric" :for="id + '-records'">记录集名称
        <span class="form-editor-count" aria-hidden="true">{{ Array.from(currentText('records', config.records.name)).length }} / 40</span>
      </label>
      <NInput size="small" v-bind="textProps('records', config.records.name, 40, '记录集名称')" />
      <span
        v-if="draft?.target === 'records' && draft.error"
        :id="id + '-error'"
        role="alert"
        class="form-editor-error"
        >{{ draft.error }}</span
      >
      <span>记录可见范围</span>
      <NRadioGroup
        size="small"
        class="form-editor-kinds"
        :name="id + '-access'"
        aria-label="记录可见范围"
        :value="config.records.access"
        :theme-overrides="radioTheme"
        @update:value="configure({ access: $event })"
      >
        <NRadioButton class="form-editor-kind" value="staff">仅店员</NRadioButton>
        <NRadioButton class="form-editor-kind" value="owner">提交人可查</NRadioButton>
      </NRadioGroup>
      <span v-if="config.records.access === 'owner'" class="form-editor-count"
        >同一浏览器可查本人最近 20 条提交。</span
      >
      <span>提交后</span>
      <NRadioGroup
        size="small"
        class="form-editor-kinds"
        :name="id + '-workflow'"
        aria-label="记录处理流程"
        :value="config.records.workflow"
        :theme-overrides="radioTheme"
        @update:value="configure({ workflow: $event })"
      >
        <NRadioButton class="form-editor-kind" value="receipt">直接收件</NRadioButton>
        <NRadioButton class="form-editor-kind" value="review">店员审核</NRadioButton>
      </NRadioGroup>
      <div class="form-editor-endpoint">
        <strong>{{ config.records.access === 'owner' ? 'GET / POST' : 'POST' }}</strong> /api/forms
      </div>
      <span class="form-editor-count"
        >{{ config.fields.length }} 个字段按标识绑定 ·
        {{ config.records.workflow === 'review' ? '待审核 → 通过 / 拒绝' : '已收件' }}</span
      >
      <span class="form-editor-count">预览仅模拟提交。交付后记录由独立服务收集，不写入公开数据集。</span>
    </div>
    <div class="form-editor-heading">
      表单字段
      <span class="form-editor-count">{{ config.fields.filter(field => field.required).length }} 项必填 · {{ config.fields.length }} / {{ fieldLimit }}</span>
    </div>
    <div
      v-for="(field, index) in config.fields"
      :key="field.id"
      class="form-editor-field"
      role="group"
      :aria-label="'字段 ' + (index + 1)"
    >
      <div v-if="removing === index" class="form-editor-confirm">
        <span class="form-editor-question">删除字段 {{ index + 1 }}？</span>
        <NButton :id="id + '-cancel'" size="small" @click="cancelRemoval">取消</NButton>
        <NButton size="small" type="error" secondary @click="remove(index)">确认删除</NButton>
      </div>
      <div v-else class="form-editor-row">
        <NInput
          size="small"
          placeholder="字段标签"
          v-bind="textProps(index, field.label, 40, '字段 ' + (index + 1) + ' 标签')"
        />
        <div class="form-editor-actions">
          <Tool
            class="form-editor-action"
            size="small"
            :label="'上移字段 ' + (index + 1)"
            :disabled="index === 0"
            @click="move(index, -1)"
            ><IconArrowUp
          /></Tool>
          <Tool
            class="form-editor-action"
            size="small"
            :label="'下移字段 ' + (index + 1)"
            :disabled="index === config.fields.length - 1"
            @click="move(index, 1)"
            ><IconArrowDown
          /></Tool>
          <Tool
            class="form-editor-action"
            size="small"
            :label="'删除字段 ' + (index + 1)"
            :disabled="config.fields.length === 1"
            @click="confirmRemoval(index)"
            ><IconDelete
          /></Tool>
        </div>
      </div>
      <div class="form-editor-row">
        <NRadioGroup
          class="form-editor-kinds"
          size="small"
          role="radiogroup"
          :name="id + '-kind-' + field.id"
          :aria-label="'字段 ' + (index + 1) + ' 类型'"
          :aria-describedby="id + '-rule-' + index"
          :value="field.kind"
          :theme-overrides="radioTheme"
          @update:value="update(index, { kind: $event })"
        >
          <NRadioButton v-for="kind in kinds" :key="kind.value" class="form-editor-kind" :value="kind.value">{{
            kind.label
          }}</NRadioButton>
        </NRadioGroup>
        <NCheckbox size="small" :aria-label="'字段 ' + (index + 1) + ' 必填'" :checked="field.required" @update:checked="update(index, { required: $event })">
          必填
        </NCheckbox>
      </div>
      <div class="form-editor-metric form-editor-count">
        <span :id="id + '-rule-' + index" aria-live="polite">
          {{ field.required ? '必填' : '选填' }} · {{ field.kind === 'email' ? '单个邮箱' : field.kind === 'text' ? '单行' : '多行' }} · 最多 {{ formFieldLimits[field.kind] }} 字
        </span>
        <span>标签 {{ Array.from(currentText(index, field.label)).length }}/40</span>
      </div>
      <span
        v-if="draft?.target === index && draft.error"
        :id="id + '-error'"
        class="form-editor-error"
        role="alert"
        >{{ draft.error }}</span
      >
    </div>
    <NButton size="small" secondary type="primary" :disabled="config.fields.length >= fieldLimit" @click="add">
      <template #icon><IconPlus /></template>添加字段
    </NButton>
    <div v-for="item in messages" :key="item.key" class="form-editor-copy">
      <label class="form-editor-metric" :for="id + '-' + item.key">{{ item.label }}
        <span class="form-editor-count" aria-hidden="true">{{ Array.from(currentText(item.key, config[item.key])).length }} / {{ item.max }}</span>
      </label>
      <NInput
        v-bind="textProps(item.key, config[item.key], item.max, item.label)"
        size="small"
        :type="item.key === 'success' ? 'textarea' : 'text'"
        :placeholder="item.label"
        :rows="3"
      />
      <span
        v-if="draft?.target === item.key && draft.error"
        :id="id + '-error'"
        class="form-editor-error"
        role="alert"
        >{{ draft.error }}</span
      >
    </div>
  </div>
</template>

<style scoped>
.form-editor,
.form-editor-field,
.form-editor-copy {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.form-editor {
  container: form-editor / inline-size;
  gap: 12px;
  min-width: 0;
  color: var(--body);
}

.form-editor-metric {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 8px;
  align-items: baseline;
  font-variant-numeric: tabular-nums;
}

.form-editor-heading,
.form-editor-confirm,
.form-editor-actions {
  display: flex;
  align-items: center;
}

.form-editor-heading {
  justify-content: space-between;
  color: var(--ink);
  font-weight: 600;
}

.form-editor-count {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}

.form-editor-field + .form-editor-field {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.form-editor-binding {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  border-bottom: 1px solid var(--line);
  padding-bottom: 12px;
}
.form-editor-endpoint {
  color: var(--accent);
  font:
    12px/1.6 ui-monospace,
    monospace;
  overflow-wrap: anywhere;
}

.form-editor-row {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
}

@container form-editor (max-width: 215px) {
  .form-editor-row {
    grid-template-columns: minmax(0, 1fr);
  }
}

.form-editor-actions .form-editor-action {
  width: 30px;
  height: 30px;
  padding: 0;
  flex: none;
}

.form-editor-kinds {
  display: flex;
  min-width: 0;
}

.form-editor-kinds .form-editor-kind {
  flex: 1 1 0;
  padding-inline: 0;
  text-align: center;
}

.form-editor-confirm {
  gap: 6px;
  flex-wrap: wrap;
}

.form-editor-question {
  margin-right: auto;
}

.form-editor-error {
  font-size: 12px;
  color: light-dark(#b12b34, #ffa2a7);
}
</style>
