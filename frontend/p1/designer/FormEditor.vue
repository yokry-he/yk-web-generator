<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { NButton, NCheckbox, NInput, NRadioButton, NRadioGroup } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconDelete, IconPlus } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { radioTheme } from './controls'
import type { FormConfig, FormField } from './model'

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
type Target = number | 'submit' | 'success'
const draft = ref<{ target: Target; value: string }>()
const removing = ref<number>()
watch(
  () => props.config,
  () => {
    draft.value = undefined
    removing.value = undefined
  },
)

function countCodePoints(value: string) {
  return Array.from(value).length
}

function textProps(target: Target, value: string, maxlength: number, label: string) {
  const current = draft.value?.target === target ? draft.value.value : value
  const invalid = !current.trim()
  return {
    value: current,
    maxlength,
    countGraphemes: countCodePoints,
    status: invalid ? ('error' as const) : undefined,
    inputProps: {
      id: id + '-' + target,
      'aria-label': label,
      'aria-invalid': invalid,
      'aria-describedby': invalid ? id + '-error' : undefined,
    },
    onUpdateValue: (value: string) => {
      draft.value = { target, value }
    },
    onBlur: commit,
  }
}

function commit() {
  if (!draft.value) return
  const { target, value } = draft.value
  draft.value = undefined
  if (!value.trim()) return
  if (typeof target === 'number') {
    if (value !== props.config.fields[target].label) update(target, { label: value })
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
      表单字段
      <span class="form-editor-count">{{ config.fields.length }} / {{ fieldLimit }}</span>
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
          :value="field.kind"
          :theme-overrides="radioTheme"
          @update:value="update(index, { kind: $event })"
        >
          <NRadioButton v-for="kind in kinds" :key="kind.value" class="form-editor-kind" :value="kind.value">{{
            kind.label
          }}</NRadioButton>
        </NRadioGroup>
        <NCheckbox size="small" :checked="field.required" @update:checked="update(index, { required: $event })">
          必填
        </NCheckbox>
      </div>
      <span
        v-if="draft?.target === index && !draft.value.trim()"
        :id="id + '-error'"
        class="form-editor-error"
        role="alert"
        >{{ emptyMessage }}</span
      >
    </div>
    <NButton size="small" secondary type="primary" :disabled="config.fields.length >= fieldLimit" @click="add">
      <template #icon><IconPlus /></template>添加字段
    </NButton>
    <div v-for="item in messages" :key="item.key" class="form-editor-copy">
      <label :for="id + '-' + item.key">{{ item.label }}</label>
      <NInput
        v-bind="textProps(item.key, config[item.key], item.max, item.label)"
        size="small"
        :type="item.key === 'success' ? 'textarea' : 'text'"
        :placeholder="item.label"
        :rows="3"
        show-count
      />
      <span
        v-if="draft?.target === item.key && !draft.value.trim()"
        :id="id + '-error'"
        class="form-editor-error"
        role="alert"
        >{{ emptyMessage }}</span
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
  gap: 12px;
  min-width: 0;
  color: var(--body);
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

.form-editor-row {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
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
