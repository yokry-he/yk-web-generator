<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { NButton, NCheckbox, NInput, NPopconfirm, NSelect, type InputInst } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconArrowRight, IconDelete, IconDown, IconPlus, IconRight } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { datasetPath } from './datasetBinding'
import {
  addDraftCollection, addDraftField, clearPublicField, presets, type DraftCollection, type DraftField,
} from './collectionDraft'

const props = defineProps<{ items: DraftCollection[]; readOnly: boolean }>()
const kinds = { text: '文本', body: '正文', number: '数字', date: '日期', ref: '关联' }
const types = Object.entries(kinds).map(([value, label]) => ({ value, label }))
const columns = { label: '名称列', value: '数值列' }
const active = ref<number>()
const expanded = ref<number>()
const nameInput = ref<InputInst>()
const fieldInput = ref<InputInst[]>()
const current = computed(() => props.items.find(item => item.uid === active.value) ?? props.items[0])
const options = computed(() => props.items.map(item => ({
  value: item.uid, label: (item.name || '未命名') + ' · ' + item.key,
})))
const targets = computed(() => options.value.filter(option => option.value !== current.value?.uid))
const visible = computed(() => current.value?.fields.filter(f => f.kind !== 'ref') ?? [])
const links = computed(() => props.items.flatMap(source => source.fields
  .filter(f => f.kind === 'ref')
  .map(field => ({ source, field, target: props.items.find(item => item.uid === field.target) }))))
const referenced = computed(() => links.value.some(link => link.target === current.value))

function create(preset: keyof typeof presets) {
  if (props.readOnly) return
  active.value = addDraftCollection(props.items, preset)
  expanded.value = undefined
  nextTick(() => nameInput.value?.focus())
}
function remove(item: DraftCollection) {
  const index = props.items.indexOf(item)
  if (props.readOnly || referenced.value || index < 0) return
  props.items.splice(index, 1)
  active.value = props.items[Math.min(index, props.items.length - 1)]?.uid
}
function add(item: DraftCollection) {
  if (props.readOnly) return
  expanded.value = addDraftField(item)
  nextTick(() => fieldInput.value?.[0]?.focus())
}
function changeKind(item: DraftCollection, field: DraftField, kind: DraftField['kind']) {
  if (props.readOnly || field.kind === kind) return
  field.kind = kind
  field.target = null
  if (kind === 'ref') clearPublicField(item, field.uid)
}
function move(item: DraftCollection, index: number, delta: number) {
  const to = index + delta
  if (props.readOnly || !item.fields[to]) return
  item.fields.splice(to, 0, ...item.fields.splice(index, 1))
}
function removeField(item: DraftCollection, index: number) {
  if (props.readOnly || item.fields.length <= 2) return
  clearPublicField(item, item.fields[index]!.uid)
  item.fields.splice(index, 1)
}
</script>

<template>
  <section class="models" aria-label="数据模型编辑器">
    <div class="model-stack">
      <div class="model-line"><strong>新建集合</strong><small class="model-meta">{{ items.length }} / 12</small></div>
      <div class="model-presets">
        <NButton v-for="(name, key) in presets" :key="key" size="small" :aria-label="'新建' + name + '集合'"
          :disabled="readOnly || items.length >= 12 || (key === 'page-copy' && items.some(i => i.key === key))" @click="create(key)">
          <template #icon><IconPlus /></template>{{ name }}
        </NButton>
      </div>
    </div>
    <p v-if="!current" class="model-note">暂无集合</p>
    <template v-else>
      <div class="model-stack">
        <div class="model-line">
          <NSelect :value="current.uid" :options="options" aria-label="当前集合" @update:value="active = $event" />
          <NPopconfirm :disabled="readOnly || referenced" positive-text="删除" negative-text="取消" @positive-click="remove(current)">
            <template #trigger>
              <Tool label="删除集合" :disabled="readOnly || referenced"><IconDelete /></Tool>
            </template>
            删除此集合及全部字段？
          </NPopconfirm>
        </div>
        <small v-if="referenced" class="model-meta">此集合被引用，解除关联后可删除。</small>
        <small v-if="current.key === 'page-copy'" class="model-meta">公开 variable 和 copy 两列后，已发布文案替换同名项目变量。</small>
        <div class="model-pair">
          <label class="model-label">集合名称
            <NInput ref="nameInput" v-model:value="current.name" :readonly="readOnly" size="small"
              :input-props="{ 'aria-label': '集合名称' }" />
          </label>
          <label class="model-label">集合标识
            <NInput v-model:value="current.key" :readonly="readOnly" size="small"
              :input-props="{ 'aria-label': '集合标识' }" />
          </label>
        </div>
      </div>
      <div class="model-stack">
        <div class="model-line">
          <strong>字段 <small class="model-meta">{{ current.fields.length }} / 8</small></strong>
          <NButton text type="primary" :disabled="readOnly || current.fields.length >= 8" @click="add(current)">
            <template #icon><IconPlus /></template>新增字段
          </NButton>
        </div>
        <div v-for="(field, i) of current.fields" :key="field.uid" class="model-field">
          <div class="model-summary">
            <NButton text class="model-toggle" :aria-label="'编辑字段 ' + (i + 1) + ' ' + field.label"
              :aria-expanded="expanded === field.uid" @click="expanded = expanded === field.uid ? undefined : field.uid">
              <template #icon><IconDown v-if="expanded === field.uid" /><IconRight v-else /></template>
              <span class="model-caption">{{ field.label || '未命名' }}</span>
            </NButton>
            <small class="model-meta">{{ field.required ? '必填 · ' : '' }}{{ kinds[field.kind] }}</small>
            <Tool :label="'上移字段 ' + (i + 1)" :disabled="readOnly || !i" @click="move(current, i, -1)"><IconArrowUp /></Tool>
            <Tool :label="'下移字段 ' + (i + 1)" :disabled="readOnly || i === current.fields.length - 1" @click="move(current, i, 1)"><IconArrowDown /></Tool>
          </div>
          <div v-if="expanded === field.uid" class="model-details">
            <div class="model-pair">
              <label class="model-label">字段名称
                <NInput ref="fieldInput" v-model:value="field.label" size="small" :readonly="readOnly"
                  :input-props="{ 'aria-label': '字段名称' }" />
              </label>
              <label class="model-label">字段标识
                <NInput v-model:value="field.key" size="small" :readonly="readOnly"
                  :input-props="{ 'aria-label': '字段标识' }" />
              </label>
            </div>
            <div class="model-line">
              <NSelect :value="field.kind" :options="types" size="small" aria-label="字段类型"
                :disabled="readOnly" @update:value="changeKind(current, field, $event)" />
              <NCheckbox v-model:checked="field.required" :disabled="readOnly" class="model-required">必填</NCheckbox>
              <Tool label="删除字段" :disabled="readOnly || current.fields.length <= 2" @click="removeField(current, i)"><IconDelete /></Tool>
            </div>
            <NSelect v-if="field.kind === 'ref'" v-model:value="field.target" :options="targets" aria-label="关联集合"
              :disabled="readOnly || !targets.length" :placeholder="targets.length ? '选择关联集合' : '请先新建其他集合'" />
          </div>
        </div>
      </div>
      <div class="model-stack">
        <NCheckbox :checked="!!current.publish" :disabled="readOnly"
          @update:checked="current.publish = $event ? { label: null, value: null } : undefined">公开两列</NCheckbox>
        <template v-if="current.publish">
          <div v-for="(name, col) in columns" :key="col" class="model-column">
            {{ name }}
            <NSelect v-model:value="current.publish[col]" size="small" :aria-label="name" :disabled="readOnly"
              :options="visible.map(f => ({ label: f.label + ' · ' + f.key, value: f.uid,
                disabled: f.uid === current?.publish?.[col === 'value' ? 'label' : 'value'] }))" />
          </div>
          <code class="model-path">GET {{ datasetPath(current.key) }}</code>
          <small class="model-meta">仅返回已发布记录的所选两列，列名为原字段标识，不含草稿。</small>
        </template>
      </div>
      <div class="model-stack">
        <div class="model-line"><strong>关联概览</strong><small class="model-meta">{{ links.length }} 条</small></div>
        <small v-if="!links.length" class="model-meta">暂无关联</small>
        <div v-for="{ source, field, target } in links" :key="field.uid" class="model-link">
          <span>{{ source.name }} · {{ field.label }}</span>
          <IconArrowRight aria-label="指向" />
          <span>{{ target?.name || '待选择' }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.models, .model-stack, .model-details, .model-label {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.models {
  container-type: inline-size;
  gap: 18px;
  padding-block: 6px 16px;
  overflow-wrap: anywhere;
}
.model-stack + .model-stack { padding-top: 14px; border-top: 1px solid var(--line); }
.model-line, .model-summary, .model-column, .model-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.model-meta, .model-note { color: var(--muted); font-size: 12px; }
.model-required { flex: none; }
.model-pair, .model-presets { display: grid; gap: 8px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.model-presets { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.model-label { font-size: 12px; gap: 4px; }
.model-field { border: 1px solid var(--line); border-radius: 7px; }
.model-summary { gap: 2px; padding: 4px; }
.model-toggle { flex: 1; min-width: 0; justify-content: flex-start; min-height: 34px; padding-inline: 4px; }
.model-caption { white-space: normal; text-align: left; line-height: 1.45; }
.model-details, .model-path, .model-link { padding: 10px; background: var(--subtle); border-radius: 6px; }
.model-column, .model-link { display: grid; grid-template-columns: auto minmax(0, 1fr); font-size: 13px; }
.model-link { grid-template-columns: minmax(0, 1.5fr) auto minmax(0, 1fr); }
.model-path { font-size: 12px; }
@container (max-width: 335px) {
  .model-presets { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
