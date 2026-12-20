<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NButton, NInput, type InputInst } from 'naive-ui'
import { IconDown, IconSearch, IconUp } from '@arco-design/web-vue/es/icon'
import type { indexLayers } from './layerMove'
import { layerSearchText } from './layerSearch'
import type { DesignNode, Variable } from './model'

const props = defineProps<{
  layers: ReturnType<typeof indexLayers>
  selectedId: string | null
  sources?: ReadonlyMap<string, DesignNode>
  variables?: Variable[]
  disabled: boolean
}>()
const emit = defineEmits<{ select: [id: string] }>()
const input = ref<InputInst | null>(null)
const statusId = useId()
const query = ref('')
const keyword = computed(() => query.value.trim().toLowerCase())

// 复用页面索引的先序顺序。无搜索词时不构建文本，换词或改选不重复解析变量和实例。
const entries = computed(() =>
  Array.from(props.layers.values(), ({ node }) => ({
    id: node.id,
    text: layerSearchText(node, props.variables, props.sources),
  })),
)
const matches = computed(() => {
  const term = keyword.value
  return term ? entries.value.filter((item) => item.text.includes(term)) : []
})
const current = computed(() => {
  const id = props.selectedId
  return id ? matches.value.findIndex((item) => item.id === id) : -1
})
const count = computed(() => matches.value.length)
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
  emit('select', matches.value[next].id)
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
      placeholder="搜索图层"
      :input-props="{
        'aria-label': '搜索图层',
        'aria-describedby': statusId,
        autocomplete: 'off',
        enterkeyhint: 'search',
      }"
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
</style>
