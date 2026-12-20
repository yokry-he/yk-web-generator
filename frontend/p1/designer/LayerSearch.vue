<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NInput, NVirtualList, type InputInst, type VirtualListInst } from 'naive-ui'
import { IconDown, IconSearch, IconUp } from '@arco-design/web-vue/es/icon'
import type { indexLayers } from './layerMove'
import { layerSearchPath, layerSearchText } from './layerSearch'
import type { DesignNode, Variable } from './model'

const props = defineProps<{
  layers: ReturnType<typeof indexLayers>
  selectedId: string | null
  label?: (id: string) => string
  isolated?: boolean
  sources?: ReadonlyMap<string, DesignNode>
  variables?: Variable[]
  disabled: boolean
}>()
const emit = defineEmits<{ select: [id: string] }>()
const input = ref<InputInst | null>(null)
const results = ref<VirtualListInst | null>(null)
defineExpose({ focus: () => input.value?.inputElRef?.focus({ preventScroll: true }) })
const statusId = useId()
const inputProps = {
  'aria-label': '搜索图层',
  'aria-describedby': statusId,
  autocomplete: 'off',
  enterkeyhint: 'search',
} as const
const query = defineModel<string>('query', { default: '' })
const keyword = computed(() => query.value.trim().toLowerCase())

// 引擎以不可变快照替换修改路径。变量换版使整批文本失效，源组件换版只影响引用它的实例。
// 按节点而非 ID 弱引用，撤销、删除、复用 ID 都不会读到另一版文案。
const lookup = computed(() => {
  const variables = props.variables
  const cache = new WeakMap<DesignNode, { id: string; source?: DesignNode; text: string }>()
  return (node: DesignNode, sources?: ReadonlyMap<string, DesignNode>) => {
    const source = node.sourceId ? sources?.get(node.sourceId) : undefined
    const entry = cache.get(node)
    if (entry && entry.source === source) return entry
    const next = { id: node.id, source, text: layerSearchText(node, variables, sources) }
    cache.set(node, next)
    return next
  }
})
const entries = computed(() => {
  const entry = lookup.value
  const sources = props.sources
  return Array.from(props.layers.values(), ({ node }) => entry(node, sources))
})
const matches = computed(() => {
  const term = keyword.value
  const ids: string[] = []
  const positions = new Map<string, number>()
  if (term) {
    for (const item of entries.value) {
      if (!item.text.includes(term) && !(term.startsWith('#') && term === '#' + props.layers.get(item.id)?.number))
        continue
      positions.set(item.id, ids.length)
      ids.push(item.id)
    }
  }
  return { ids, positions }
})
const current = computed(() => {
  const id = props.selectedId
  return id ? (matches.value.positions.get(id) ?? -1) : -1
})
const count = computed(() => matches.value.ids.length)
const hits = computed(() => matches.value.ids.map(key => ({ key })))
function path(id: string) {
  return props.label ? layerSearchPath(props.layers, id, props.label) : ''
}
watch([results, current, keyword], () => {
  results.value?.scrollTo({ index: Math.max(current.value, 0), debounce: current.value >= 0 })
}, { flush: 'post' })
const status = computed(() => {
  if (!keyword.value) return ''
  if (!count.value) return '无匹配'
  return current.value < 0 ? count.value + ' 项' : current.value + 1 + '/' + count.value
})

function step(direction: -1 | 1) {
  if (!count.value || props.disabled) return
  let next = current.value + direction
  if (next < 0) next = count.value - 1
  else if (next === count.value) next = 0
  emit('select', matches.value.ids[next])
}

function keydown(event: KeyboardEvent) {
  if (props.disabled) return
  // 输入法确认候选也会发 Enter，部分浏览器此时只保留 229。
  if (event.isComposing || input.value?.isCompositing || event.keyCode === 229) {
    event.stopPropagation()
    return
  }
  if (!query.value) return
  if (event.key === 'Escape') {
    query.value = ''
    input.value?.inputElRef?.focus({ preventScroll: true })
  } else {
    if (!(event.target instanceof HTMLInputElement) || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'ArrowDown') step(1)
    else if (event.key === 'ArrowUp') step(-1)
    else if (event.key === 'Enter') step(event.shiftKey ? -1 : 1)
    else return
  }
  event.preventDefault()
  event.stopPropagation()
}

const actions = [
  { direction: -1, label: '上一个匹配图层', icon: IconUp },
  { direction: 1, label: '下一个匹配图层', icon: IconDown },
] as const
</script>

<template>
  <div class="layer-search" @keydown="keydown">
    <NInput
      ref="input"
      v-model:value="query"
      class="layer-search-field"
      size="small"
      clearable
      :disabled="disabled"
      :placeholder="isolated ? '搜索隔离分支' : '搜索图层'"
      :input-props="inputProps"
    >
      <template #prefix><IconSearch v-if="!query" class="layer-search-icon" aria-hidden="true" /></template>
    </NInput>
    <span :id="statusId" class="layer-search-status" role="status" aria-atomic="true">{{ status }}</span>
    <template v-if="keyword">
      <NButton
        v-for="action in actions"
        :key="action.direction"
        size="small"
        quaternary
        native-focus-behavior
        class="layer-search-step"
        :aria-label="action.label"
        :title="action.label"
        :disabled="disabled || !count"
        @click="step(action.direction)"
      >
        <template #icon><component :is="action.icon" class="layer-search-icon" aria-hidden="true" /></template>
      </NButton>
    </template>
  </div>
  <NVirtualList
    v-if="label && count"
    ref="results"
    class="layer-matches"
    role="group"
    aria-label="匹配图层"
    :items="hits"
    :item-size="42"
    :style="{ height: Math.min(count, 3) * 42 + 'px' }"
    @keydown="keydown"
  >
    <template #default="{ item }">
      <NButton
        quaternary
        native-focus-behavior
        class="layer-hit"
        :aria-current="item.key === selectedId ? 'true' : undefined"
        :aria-label="'定位图层：' + path(item.key) + ' / ' + label(item.key)"
        :title="path(item.key) + ' / ' + label(item.key)"
        :disabled="disabled"
        @click="emit('select', item.key)"
      >
        <span class="layer-hit-content">
          <span class="layer-hit-title">{{ label(item.key) }}</span>
          <span class="layer-hit-path">{{ path(item.key) }}</span>
        </span>
      </NButton>
    </template>
  </NVirtualList>
</template>

<style scoped>
.layer-search {
  display: flex;
  align-items: center;
  min-width: 0;
}
.layer-search-field {
  flex: 1;
  min-width: 0;
}
.layer-search-status {
  flex: none;
  color: var(--body);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.layer-search-status:not(:empty) {
  padding-inline: 6px 2px;
}
.layer-search-step {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--body);
}
.layer-search-step:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.layer-search-icon {
  flex: none;
  width: 15px;
  height: 15px;
}
.layer-matches {
  min-width: 0;
  container-type: inline-size;
  overscroll-behavior: contain;
}
.layer-hit {
  width: 100%;
  height: 42px;
  justify-content: flex-start;
  padding: 0 8px;
}
.layer-hit[aria-current] {
  background: var(--wash);
  color: var(--accent);
}
.layer-hit:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.layer-hit-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: calc(100cqi - 16px);
  line-height: 18px;
  text-align: left;
  font-size: 13px;
}
.layer-hit-title,
.layer-hit-path {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.layer-hit-path {
  color: var(--muted);
  font-size: 12px;
}
</style>
