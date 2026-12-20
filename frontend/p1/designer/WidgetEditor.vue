<script setup lang="ts">
import { computed, nextTick, ref, watch, watchPostEffect } from 'vue'
import { NButton, NInput } from 'naive-ui'
import {
  IconArrowDown,
  IconArrowUp,
  IconDelete,
  IconImage,
  IconImageClose,
  IconPlus,
  IconStorage,
} from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import InspectorAsset from './InspectorAsset.vue'
import type { WidgetConfig } from './model'
import { widgetLabels } from './widgets'
import { assetUrl } from './canvasStyle'
import { useWidgetFocus } from './useWidgetFocus'

const props = defineProps<{ config: WidgetConfig; assets: Record<string, string> }>()
const emit = defineEmits<{ change: [config: WidgetConfig]; dataset: [] }>()
type Item = WidgetConfig['items'][number]
type Field = 'label' | 'value'
const id = 'widget-editor-' + crypto.randomUUID()
const list = ref<HTMLElement>()
const limit = computed(() => props.config.dataset ? 100 : 12)
const items = computed(() => props.config.items)
const selection = useWidgetFocus()?.index ?? ref(0)
const active = computed(() => Math.min(selection.value, items.value.length - 1))
const current = computed(() => items.value[active.value])
const thumbnails = computed(() => items.value.map((item) => assetUrl(props.assets, item.asset)))
const fields = computed(
  () =>
    ({
      tabs: { label: '选项名称', value: '选项内容' },
      accordion: { label: '问题', value: '回答' },
      carousel: { label: '图片标题', value: '图片说明' },
      table: { label: '项目', value: '内容' },
      chart: { label: '类别', value: '数值' },
    })[props.config.kind],
)
const choices = computed(() => {
  const result: Record<string, string> = {}
  for (const key of Object.keys(props.assets)) {
    const src = assetUrl(props.assets, key)
    if (src) result[key] = src
  }
  return result
})

// 组件项没有持久化 ID。撤销、重排或切换配置后，不得将旧草稿应用到同下标的新项。
const draft = ref<{ index: number; field: Field; value: string }>()
const removing = ref<number>()
watch([() => props.config, active], () => {
  draft.value = undefined
  removing.value = undefined
})

// 新增后焦点在输入框，抽屉重开后也不应抢焦点。只滚动列表，不带动整个属性栏。
watchPostEffect(() => {
  const container = list.value
  const row = container?.children[active.value] as HTMLElement | undefined
  if (!container || !row || !container.clientHeight) return
  const top = row.offsetTop
  const bottom = top + row.offsetHeight
  if (top < container.scrollTop) container.scrollTop = top
  else if (bottom > container.scrollTop + container.clientHeight)
    container.scrollTop = bottom - container.clientHeight
})

const count = (value: string) => Array.from(value).length
const error = computed(() => {
  if (!draft.value) return ''
  const { value, field } = draft.value
  if (field === 'label') {
    if (!value.trim()) return fields.value.label + '不能为空'
    if (count(value) > 60) return '最多 60 个字符'
  } else if (props.config.kind === 'chart' && !/^[0-9]{1,7}$/.test(value)) {
    return '请输入 1 至 7 位数字'
  } else if (count(value) > 500) return '最多 500 个字符'
  return ''
})

function input(index: number, field: Field) {
  const current = draft.value?.index === index && draft.value.field === field
  const invalid = current && !!error.value
  const numeric = props.config.kind === 'chart' && field === 'value'
  return {
    value: current ? draft.value!.value : items.value[index][field],
    maxlength: field === 'label' ? 60 : numeric ? 7 : 500,
    countGraphemes: count,
    placeholder: fields.value[field],
    status: invalid ? ('error' as const) : undefined,
    inputProps: {
      id: id + '-' + field + index,
      inputmode: numeric ? ('numeric' as const) : undefined,
      'aria-label': fields.value[field] + ' ' + (index + 1),
      'aria-invalid': invalid,
      'aria-describedby': invalid ? id + '-error' : undefined,
    },
    onUpdateValue: (value: string) => {
      draft.value = { index, field, value }
    },
    onBlur: commit,
  }
}

function change(items: Item[], index = active.value) {
  emit('change', { ...props.config, items })
  selection.value = index
}

function update(index: number, item: Item) {
  const next = items.value.slice()
  next[index] = item
  change(next)
}

function commit() {
  if (!draft.value) return
  const { index, field, value } = draft.value
  const item = items.value[index]
  const changed = !error.value && item[field] !== value
  draft.value = undefined
  if (changed) update(index, { ...item, [field]: value })
}

function choose(index: number) {
  removing.value = undefined
  selection.value = index
}

function onChoiceKey(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  const length = items.value.length
  let to: number
  if (event.key === 'Home') to = 0
  else if (event.key === 'End') to = length - 1
  else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') to = (index + length - 1) % length
  else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') to = (index + 1) % length
  else return
  event.preventDefault()
  choose(to)
  void focus('choice' + to)
}

function onKey(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape' && (draft.value || removing.value !== undefined)) {
    event.preventDefault()
    event.stopPropagation()
    draft.value = undefined
    if (removing.value !== undefined) cancel()
  } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
    event.preventDefault()
    commit()
  } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    commit()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.stopPropagation()
  }
}

async function focus(target: string, select = false) {
  await nextTick()
  const element = document.getElementById(id + '-' + target)
  element?.focus()
  if (select && element instanceof HTMLInputElement) element.select()
}

function add() {
  const index = items.value.length
  if (index >= limit.value) return
  const item: Item = {
    label: fields.value.label + ' ' + (index + 1),
    value: props.config.kind === 'chart' ? '0' : '',
  }
  if (props.config.kind === 'carousel') {
    const keys = Object.keys(choices.value)
    if (keys.length) item.asset = keys[index % keys.length]
  }
  change([...items.value, item], index)
  void focus('label' + index, true)
}

function move(index: number, step: -1 | 1) {
  const next = items.value.slice()
  const to = index + step
  if (!next[to]) return
  const [item] = next.splice(index, 1)
  next.splice(to, 0, item)
  change(next, to)
  void focus('choice' + to)
}

function confirmRemoval(index: number) {
  removing.value = index
  void focus('cancel')
}

function cancel() {
  const index = removing.value
  removing.value = undefined
  if (index !== undefined) void focus('delete' + index)
}

function remove(index: number) {
  if (removing.value !== index || items.value.length <= 1) return
  const next = items.value.filter((_, i) => i !== index)
  removing.value = undefined
  const to = index < active.value ? active.value - 1 : Math.min(active.value, next.length - 1)
  change(next, to)
  void focus('choice' + to)
}

function setAsset(index: number, asset?: string) {
  if (asset && !Object.hasOwn(choices.value, asset)) return
  const { label, value } = items.value[index]
  update(index, asset ? { label, value, asset } : { label, value })
  if (!asset) void focus('label' + index)
}
</script>

<template>
  <div class="widget-editor" @keydown="onKey">
    <div class="widget-editor-heading">
      {{ widgetLabels[config.kind] }}
      <span class="widget-editor-count">{{ items.length }} / {{ limit }}</span>
    </div>
    <NButton
      v-if="config.kind === 'table' || config.kind === 'chart'"
      block
      size="small"
      @click="emit('dataset')"
    >
      <template #icon><IconStorage /></template>{{ config.dataset ? '管理数据集' : '绑定数据集' }}
    </NButton>
    <div ref="list" class="widget-editor-list" role="group" :aria-label="widgetLabels[config.kind] + '项目'">
      <div
        v-for="(item, index) in items"
        :key="index"
        class="widget-editor-item"
        :class="{ 'widget-editor-selected': index === active }"
        role="group"
        :aria-label="'第 ' + (index + 1) + ' 项'"
      >
        <div v-if="removing === index" class="widget-editor-actions">
          <span class="widget-editor-title">删除第 {{ index + 1 }} 项？</span>
          <NButton :id="id + '-cancel'" size="small" @click="cancel">取消</NButton>
          <NButton size="small" type="error" secondary @click="remove(index)">确认删除</NButton>
        </div>
        <template v-else>
          <NButton
            :id="id + '-choice' + index"
            text
            class="widget-editor-choice"
            :tabindex="active === index ? 0 : -1"
            :aria-label="'编辑第 ' + (index + 1) + ' 项：' + item.label"
            :aria-pressed="active === index"
            :aria-controls="id + '-fields'"
            :title="item.label"
            @click="choose(index)"
            @keydown="onChoiceKey($event, index)"
          >
            <span class="widget-editor-number">{{ index + 1 }}</span>
            <span v-if="config.kind === 'carousel'" class="widget-editor-thumb">
              <img
                v-if="thumbnails[index]"
                :src="thumbnails[index]"
                class="widget-editor-photo"
                alt=""
                decoding="async"
                :draggable="false"
              />
              <IconImage v-else aria-hidden="true" />
            </span>
            <span class="widget-editor-name">{{ item.label }}</span>
          </NButton>
          <Tool
            size="small"
            class="widget-editor-action"
            :label="'上移第 ' + (index + 1) + ' 项'"
            :tabindex="active === index ? 0 : -1"
            :disabled="index === 0"
            @click="move(index, -1)"
            ><IconArrowUp
          /></Tool>
          <Tool
            size="small"
            class="widget-editor-action"
            :label="'下移第 ' + (index + 1) + ' 项'"
            :tabindex="active === index ? 0 : -1"
            :disabled="index === items.length - 1"
            @click="move(index, 1)"
            ><IconArrowDown
          /></Tool>
          <Tool
            :id="id + '-delete' + index"
            size="small"
            class="widget-editor-action"
            :label="'删除第 ' + (index + 1) + ' 项'"
            :tabindex="active === index ? 0 : -1"
            :disabled="items.length === 1"
            @click="confirmRemoval(index)"
            ><IconDelete
          /></Tool>
        </template>
      </div>
    </div>
    <NButton size="small" type="primary" secondary :disabled="items.length >= limit" @click="add">
      <template #icon><IconPlus /></template>添加项目
    </NButton>
    <div
      v-if="current"
      :id="id + '-fields'"
      :key="active"
      class="widget-editor-fields"
      role="group"
      :aria-label="'编辑第 ' + (active + 1) + ' 项'"
    >
      <label :for="id + '-label' + active">{{ fields.label }} {{ active + 1 }}</label>
      <NInput size="small" v-bind="input(active, 'label')" />
      <label :for="id + '-value' + active">{{ fields.value }}</label>
      <NInput
        size="small"
        v-bind="input(active, 'value')"
        :type="config.kind === 'chart' ? 'text' : 'textarea'"
        :rows="2"
      />
      <span v-if="draft?.index === active && error" :id="id + '-error'" class="widget-editor-error" role="alert">
        {{ error }}，离开输入框时将恢复原值。
      </span>
      <div v-if="config.kind === 'carousel'" class="widget-editor-image">
        <InspectorAsset
          :label="'轮播图片 ' + (active + 1)"
          :value="current.asset"
          :assets="choices"
          @change="setAsset(active, $event)"
        />
        <Tool
          v-if="current.asset"
          size="small"
          class="widget-editor-action"
          :label="'移除轮播图片 ' + (active + 1)"
          @click="setAsset(active)"
          ><IconImageClose
        /></Tool>
      </div>
    </div>
  </div>
</template>

<style scoped>
.widget-editor,
.widget-editor-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  min-width: 0;
}
.widget-editor {
  gap: 12px;
  color: var(--body);
  container: widget-editor / inline-size;
}
.widget-editor-heading,
.widget-editor-actions {
  display: flex;
  gap: 4px;
  align-items: center;
  flex-wrap: wrap;
}
.widget-editor-heading {
  justify-content: space-between;
  color: var(--ink);
  font-weight: 600;
}
.widget-editor-count {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.widget-editor-fields {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.widget-editor-list {
  position: relative;
  max-height: 202px;
  overflow: auto;
  overscroll-behavior: contain;
}
.widget-editor-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(3, 30px);
  align-items: center;
  min-height: 42px;
  padding: 2px 3px;
  border-radius: 6px;
}
.widget-editor-item:hover {
  background: var(--subtle);
}
.widget-editor-item.widget-editor-selected {
  background: var(--wash);
  box-shadow: inset 3px 0 var(--accent);
}
.widget-editor-choice {
  width: 100%;
  min-width: 0;
  min-height: 38px;
  justify-content: flex-start;
  color: var(--ink);
  font-size: 13px;
}
.widget-editor-choice[aria-pressed='true'] {
  font-weight: 600;
}
.widget-editor-choice:focus-visible,
.widget-editor-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.widget-editor-number {
  flex: none;
  width: 24px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.widget-editor-thumb {
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 28px;
  margin-right: 6px;
  overflow: hidden;
  background: var(--surface);
  border-radius: 4px;
}
.widget-editor-photo {
  width: 100%;
  height: 100%;
  object-fit: cover;
  min-width: 0;
  min-height: 0;
}
.widget-editor-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.widget-editor-actions {
  grid-column: 1 / -1;
}
.widget-editor-title {
  margin-right: auto;
}
.widget-editor .widget-editor-action {
  flex: none;
  width: 30px;
  height: 30px;
  padding: 0;
}
.widget-editor-image {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: start;
}
.widget-editor-error {
  font-size: 12px;
  color: light-dark(#b12b34, #ffa2a7);
}
@container widget-editor (max-width: 224px) {
  .widget-editor-item {
    grid-template-columns: minmax(0, 1fr) repeat(2, 30px);
  }
  .widget-editor-choice {
    grid-column: 1 / -1;
  }
  .widget-editor-action {
    justify-self: end;
  }
}
</style>
