<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NCheckbox, NInput, NModal, NPagination, NRadioButton, NRadioGroup } from 'naive-ui'
import type { ComponentProp, DesignNode } from './model'
import { labels } from './canvasStyle'

const props = defineProps<{
  source: DesignNode
  layers: DesignNode[]
  remaining: number
  legacyCounts: ReadonlyMap<string, number>
  locked: boolean
  apply: (items: ComponentProp[]) => boolean
}>()
const emit = defineEmits<{ close: [] }>()
const open = ref(true)
const id = useId()
const search = ref('')
const legacyOnly = ref(false)
const filter = ref('all')
const page = ref(1)
const pageSize = 8
const names = ref(new Map<string, string>())
const failure = ref('')
const room = computed(() => props.remaining - names.value.size)
const count = (value: string) => Array.from(value).length
const existing = computed(() => new Set(props.source.componentProps?.map(field => field.name.trim())))
const rows = computed(() => props.layers.map((node, index) => ({
  node,
  kind: node.kind === 'section' ? 'visible' as const : 'text' as const,
  label: [index + 1, labels[node.kind], node.name?.trim()].filter(Boolean).join(' · '),
  value: node.kind === 'section' ? (node.hidden ? '隐藏' : '显示') : node.text,
  legacy: props.legacyCounts.get(node.id) ?? 0,
})))
const selected = computed(() => rows.value.filter(row => names.value.has(row.node.id)))
const matches = computed(() => {
  if (filter.value === 'selected') return selected.value
  const term = search.value.trim().toLowerCase()
  return rows.value.filter(row => (!legacyOnly.value || row.legacy > 0) && (filter.value === 'all' || filter.value === row.kind)
    && (!term || row.label.toLowerCase().includes(term) || row.value.toLowerCase().includes(term)))
})
const visible = computed(() => matches.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const unchecked = computed(() => visible.value.filter(row => !names.value.has(row.node.id)))
const pending = computed(() => unchecked.value.slice(0, room.value))
const errors = computed(() => {
  const issues = new Map<string, string>()
  const used = new Set(existing.value)
  for (const [key, raw] of names.value) {
    const name = raw.trim()
    if (!name || count(name) > 32) issues.set(key, '属性名需为 1 至 32 个字符')
    else if (used.has(name)) issues.set(key, '属性名已存在')
    used.add(name)
  }
  return issues
})
watch([search, filter, legacyOnly], () => { page.value = 1 }, { flush: 'sync' })
watch(() => matches.value.length, size => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(size / pageSize)))
})
// 源被撤销或替换后，原来的图层与名称快照不再适用。
watch([() => props.source, () => props.locked], () => { open.value = false })

function toggle(node: DesignNode, checked: boolean) {
  if (!checked) {
    names.value.delete(node.id)
    if (!names.value.size && filter.value === 'selected') filter.value = 'all'
    return
  }
  if (room.value <= 0 || names.value.has(node.id)) return
  const used = new Set([...existing.value, ...Array.from(names.value.values(), name => name.trim())])
  const base = Array.from((node.name?.trim() || labels[node.kind]).replace(/\s+/g, ' '))
  let name = base.slice(0, 32).join('').trimEnd()
  // 后缀也占用码点预算，不能直接按 UTF-16 下标截断图层名。
  for (let i = 2; used.has(name); i++) {
    const suffix = ' ' + i
    name = base.slice(0, 32 - suffix.length).join('').trimEnd() + suffix
  }
  names.value.set(node.id, name)
}
function showErrors() {
  filter.value = 'selected'
  page.value = Math.floor(selected.value.findIndex(row => errors.value.has(row.node.id)) / pageSize) + 1
}
function save() {
  if (!open.value || props.locked || !names.value.size || room.value < 0 || errors.value.size) return
  let items: ComponentProp[]
  try {
    items = selected.value.map(({ node, kind }) => ({
      id: crypto.randomUUID(), kind, targetId: node.id, name: names.value.get(node.id)!.trim(),
    }))
  } catch {
    failure.value = '无法生成属性标识，请在安全连接中重试。'
    return
  }
  if (props.apply(items)) open.value = false
  else failure.value = '未能添加属性，已保留本次选择。'
}
</script>

<template>
  <NModal
    v-model:show="open" preset="card" size="small" title="批量添加组件属性" aria-label="批量添加组件属性"
    class="component-property-batch-modal" style="width: min(620px, 94%)" :mask-closable="false"
    @after-leave="emit('close')" @keydown.delete.stop
  >
    <div class="batch-body">
      <NRadioGroup v-model:value="filter" size="small" :name="id" aria-label="属性类型">
        <NRadioButton value="all">全部</NRadioButton>
        <NRadioButton value="text">文本</NRadioButton>
        <NRadioButton value="visible">显隐</NRadioButton>
        <NRadioButton value="selected">已选 {{ names.size }}</NRadioButton>
      </NRadioGroup>
      <NInput v-if="filter !== 'selected'" v-model:value="search" clearable size="small"
        placeholder="搜索图层或源值" :input-props="{ 'aria-label': '搜索图层或源值' }" />
      <NCheckbox v-if="filter !== 'selected' && legacyCounts.size" v-model:checked="legacyOnly" size="small">
        仅看已有实例文案的图层
      </NCheckbox>
      <div class="batch-line">
        <span role="status">已选 {{ names.size }} 项，还可添加 {{ room }} 项</span>
        <NButton v-if="pending.length" size="small" text type="primary"
          @click="pending.forEach(row => toggle(row.node, true))">
          {{ pending.length < unchecked.length ? '选前' : '选本页' }}
          {{ pending.length }} 项
        </NButton>
      </div>
      <div v-if="!visible.length" class="batch-note" role="status">
        {{ filter === 'selected' ? '尚未选择图层' : '没有匹配的图层' }}
      </div>
      <div v-for="row in visible" :key="row.node.id" class="batch-row">
        <div class="batch-target">
          <NCheckbox :checked="names.has(row.node.id)" :disabled="!room && !names.has(row.node.id)"
            :aria-label="'选择图层：' + row.label" @update:checked="toggle(row.node, $event)">
            <span class="batch-title" :title="row.label">{{ row.label }}</span>
          </NCheckbox>
          <small class="batch-note">
            {{ row.kind === 'visible' ? '初始显隐' : '文本' }}
            <template v-if="row.legacy"> · 保留 {{ row.legacy }} 个实例文案</template>
          </small>
          <small class="batch-source" :title="row.value">{{ row.value || '空文案' }}</small>
        </div>
        <div v-if="names.has(row.node.id)" class="batch-name">
          <NInput size="small" :value="names.get(row.node.id)" :maxlength="32" :count-graphemes="count"
            placeholder="属性名" :status="errors.has(row.node.id) ? 'error' : undefined"
            :input-props="{ 'aria-label': '属性名：' + row.label, 'aria-invalid': errors.has(row.node.id) }"
            @update:value="names.set(row.node.id, $event)" />
          <small v-if="errors.has(row.node.id)" role="alert">{{ errors.get(row.node.id) }}</small>
        </div>
      </div>
      <NPagination v-if="matches.length > pageSize" v-model:page="page" size="small" simple
        :page-size="pageSize" :item-count="matches.length" />
    </div>
    <template #footer>
      <div class="batch-actions">
        <small v-if="failure" role="alert">{{ failure }}</small>
        <NButton v-if="errors.size" text type="error" size="small" @click="showErrors">
          {{ errors.size }} 个属性名有误
        </NButton>
        <NButton size="small" @click="open = false">取消</NButton>
        <NButton size="small" type="primary" :disabled="!names.size || !!errors.size || locked" @click="save">
          添加 {{ names.size }} 个属性
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
@media (max-width: 760px) {
  /* 弹窗挂载到 body，不带 scoped 标记。操作区对齐工作台窄屏通知预留的底部 76px。 */
  :global(.component-property-batch-modal) {
    margin-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  }
}
.batch-body, .batch-target, .batch-name {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  overflow-wrap: anywhere;
}
.batch-body {
  gap: 10px;
  max-height: calc(100dvh - 174px);
  overflow-y: auto;
  padding: 3px;
  font-size: 13px;
}
.batch-line, .batch-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: space-between;
}
.batch-actions {
  justify-content: flex-end;
}
.batch-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  align-items: center;
  gap: 8px;
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.batch-note, .batch-source {
  color: var(--muted);
}
.batch-title, .batch-source {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
</style>
