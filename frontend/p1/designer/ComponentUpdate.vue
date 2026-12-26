<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NAlert, NButton, NCheckbox, NEmpty, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import { accountMode, uploadBudget } from '../repository'
import type { Project } from '../studio'
import type { ComponentFile } from './componentFile'
import { componentDifferences, planComponentUpdate, protectedChanges } from './componentUpdate'
import { resolveInstance } from './instances'
import { variantLabels, variantLimit, variantValue, type VariantField } from './variant'
import { componentImpact } from './componentImpact'
import { reusableCatalog, componentTitle } from './reusableCatalog'
import type { Command, DesignDoc, DesignPage } from './model'
import LibraryPreview from './LibraryPreview.vue'

const props = defineProps<{
  file: ComponentFile
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  locked: boolean
}>()
const emit = defineEmits<{ apply: [command: Command] }>()
const target = ref<string | null>(null)
const keys = ref<string[]>([])
const keep = ref(new Map<string, VariantField[]>())
const preview = ref('')
const before = ref(false)
const options = computed(() => Array.from(reusableCatalog(props.doc).sources.values())
  .filter(({ page, node }) => page.id === props.page.id && node.kind === props.file.root.kind)
  .map(({ node }, i) => ({ label: (i + 1) + ' · ' + componentTitle(node), value: node.id })))
const current = computed(() => options.value.find((entry) => entry.value === target.value)?.value)
const rows = computed(() => current.value ? componentDifferences(props.doc, props.page.id, current.value, props.file) : [])
const impact = computed(() => current.value ? componentImpact(props.doc, current.value) : undefined)
const source = computed(() => impact.value?.source)
const instances = computed(() => impact.value?.rows.filter(row => row.direct) ?? [])
const chosen = computed(() => rows.value.filter(row => keys.value.includes(row.key)))
function isNew(row: typeof rows.value[number]) {
  return 'variant' in row.change && !row.change.local
}
const capacity = computed(() => variantLimit - (source.value?.variants?.length ?? 0) - chosen.value.filter(isNew).length)
const selectable = computed(() => {
  let remaining = capacity.value
  return rows.value.filter(row => !row.reason && !keys.value.includes(row.key) && (!isNew(row) || remaining-- > 0))
})
const protections = computed(() => {
  const map = new Map<string, string[]>()
  const root = source.value
  if (!root) return map
  for (const { node } of instances.value) {
    const fields = chosen.value.flatMap(row => protectedChanges(row, root, node, keep.value.get(row.key) ?? []))
    if (fields.length) map.set(node.id, fields)
  }
  return map
})
function clear() {
  keys.value = []
  keep.value.clear()
  preview.value = ''
  before.value = false
}
watch([current, () => props.doc, () => props.file, () => props.locked], clear, { flush: 'sync' })
const review = computed(() => {
  if (!current.value || props.locked || !keys.value.length) return
  try {
    const plan = planComponentUpdate(props.doc, props.page.id, current.value, props.file, keys.value, keep.value)
    if (accountMode && !uploadBudget({ ...props.project, design: plan.next, pages: plan.next.pages.map((p) => p.name) }))
      return { error: '更新后项目保存空间不足' }
    return { plan }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法应用所选差异' }
  }
})
function toggle(key: string, checked: boolean) {
  if (!checked) keep.value.delete(key)
  keys.value = checked ? [...keys.value, key] : keys.value.filter((item) => item !== key)
}
function acceptField(row: typeof rows.value[number], field: VariantField, accept: boolean) {
  if (!('variant' in row.change)) return
  const retained = keep.value.get(row.key) ?? []
  const next = accept ? retained.filter(item => item !== field) : [...retained, field]
  if (next.length === row.change.fields.length) toggle(row.key, false)
  else keep.value.set(row.key, next)
}
const samples = computed(() => [
  { label: '源组件', value: '' },
  ...chosen.value.flatMap(({ change }) => 'variant' in change
    ? [{ label: '变体 · ' + change.variant.name, value: 'variant:' + change.variant.id }] : []),
  ...instances.value.map(({ page, node }, index) => ({
    label: (index + 1) + ' · ' + page.name + ' · ' + componentTitle(node) + (protections.value.has(node.id) ? ' · 保留覆盖' : ''),
    value: 'instance:' + node.id,
  })),
])
watch(samples, list => {
  if (!list.some(item => item.value === preview.value)) preview.value = ''
})
const sample = computed(() => {
  const root = before.value ? source.value : review.value?.plan?.updated
  if (!root) return
  const instance = instances.value.find(row => 'instance:' + row.node.id === preview.value)?.node
  if (instance) return { node: resolveInstance(instance, root), protected: protections.value.get(instance.id) }
  const item = chosen.value.find(row => row.key === preview.value)?.change
  if (item && 'variant' in item) {
    const variant = root.variants?.find(entry => entry.name.trim() === item.variant.name.trim())
    if (!variant) return
    return { node: resolveInstance({ id: 'sample', kind: 'instance', children: [], text: '', style: {},
      sourceId: root.id, variantId: variant.id }, root) }
  }
  return { node: root }
})
</script>

<template>
  <section class="component-update" aria-label="选择性更新">
    <NEmpty v-if="!options.length" description="当前页暂无同类型源组件" />
    <template v-else>
      <NSelect v-model:value="target" filterable :options="options" placeholder="选择当前页源组件"
        aria-label="更新目标组件" :input-props="{ 'aria-label': '搜索更新目标' }" />
      <div class="update-caption">仅比较根文案、同名属性默认值和变体。未选项、实例覆盖和本地结构保持不变。</div>
      <div v-if="impact" role="status" class="update-caption">
        目标引用范围：{{ impact.pages }} 页 · {{ impact.direct }} 直接 / {{ impact.rows.length - impact.direct }} 间接
      </div>
      <NEmpty v-if="current && !rows.length" description="没有可匹配的差异" />
      <div v-if="rows.length" class="update-actions">
        <NButton size="small" secondary :disabled="locked || !selectable.length"
          @click="keys = [...keys, ...selectable.map(row => row.key)]">选取可用项（{{ selectable.length }}）</NButton>
        <NButton text type="primary" size="small" :disabled="!keys.length" @click="clear">清空选择</NButton>
        <span class="update-caption" role="status">不可更新 {{ rows.filter(row => row.reason).length }} 项 · 剩余 {{ capacity }} 个变体名额</span>
      </div>
      <div v-for="row in rows" :key="row.key" class="update-difference">
        <NCheckbox :checked="keys.includes(row.key)"
          :disabled="locked || !!row.reason || (isNew(row) && !capacity && !keys.includes(row.key))"
          @update:checked="toggle(row.key, $event)"><span class="update-label">{{ row.name }}</span></NCheckbox>
        <div class="update-caption">当前：{{ row.before || '空' }}</div>
        <div>来源：{{ row.after || '空' }}</div>
        <div v-if="row.reason" class="update-caption">{{ row.reason }}</div>
        <template v-else-if="'variant' in row.change && row.change.local && keys.includes(row.key)">
          <strong>采用来源字段 · 其余保留本地</strong>
          <NCheckbox v-for="field in row.change.fields" :key="field" :disabled="locked"
            :checked="!keep.get(row.key)?.includes(field)" @update:checked="acceptField(row, field, $event)">
            <span class="update-label">{{ variantLabels[field] }}：{{ variantValue(field, row.change.local.style) ?? '跟随源' }}
              → {{ variantValue(field, row.change.variant.style) ?? '恢复跟随源' }}</span>
          </NCheckbox>
        </template>
      </div>
      <NAlert v-if="review?.error" role="alert" type="warning">{{ review.error }}</NAlert>
      <template v-if="review?.plan">
        <strong role="status">保留相关局部覆盖 · {{ protections.size }} 个直接实例</strong>
        <NSelect v-if="samples.length > 1" v-model:value="preview" filterable size="small" :options="samples"
          aria-label="更新预览对象" :input-props="{ 'aria-label': '搜索预览变体或实例' }" />
        <NRadioGroup v-model:value="before" size="small" aria-label="更新对照">
          <NRadioButton :value="true">更新前</NRadioButton>
          <NRadioButton :value="false">更新后</NRadioButton>
        </NRadioGroup>
        <div v-if="sample?.protected" class="update-caption">实例优先：{{ sample.protected.join('、') }}</div>
        <LibraryPreview v-if="sample" :doc="before ? doc : review.plan.next" :node="sample.node" :assets="assets" />
        <span v-else class="update-caption">更新前尚无此变体</span>
      </template>
      <NButton block type="primary" :disabled="locked || !review?.plan"
        @click="!locked && review?.plan && emit('apply', review.plan.command)">应用所选更新（{{ keys.length }}）</NButton>
    </template>
  </section>
</template>

<style scoped>
.component-update, .update-difference {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-wrap: anywhere;
  font-size: 13px;
}
.update-difference {
  border-top: 1px solid var(--line);
  padding-top: 10px;
  gap: 4px;
}
.update-caption {
  color: var(--muted);
}
.update-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.update-label {
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
