<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { NAutoComplete, NButton, type AutoCompleteInst } from 'naive-ui'
import { IconSearch } from '@arco-design/web-vue/es/icon'
import { searchProperties, type InspectorItem } from './inspectorSearch'

const props = defineProps<{ items: () => InspectorItem[] }>()
const emit = defineEmits<{ locate: [item: InspectorItem] }>()
const active = ref(false)
const query = ref('')
const search = ref<AutoCompleteInst>()
const trigger = ref<HTMLElement>()
const items = computed(props.items)
const options = computed(() => searchProperties(items.value, query.value).map((item) => ({
  label: item.label + ' · ' + (item.panel ?? item.category ?? item.group), value: item.key,
})))
async function open() {
  active.value = true
  await nextTick()
  search.value?.focus()
}
function close() {
  query.value = ''
  active.value = false
}
function cancel(event: KeyboardEvent) {
  if (event.isComposing) return
  close()
  nextTick(() => trigger.value?.querySelector('button')?.focus())
}
function select(key: string) {
  const item = items.value.find((entry) => entry.key === key)
  close()
  if (item) emit('locate', item)
}
</script>

<template>
  <div ref="trigger" class="inspector-search">
    <NAutoComplete v-if="active" ref="search" size="small" clearable clear-after-select show-empty
      :input-props="{ 'aria-label': '搜索属性', autocomplete: 'off' }"
      :get-show="() => true" :value="query" :options="options" placeholder="搜索属性"
      @update:value="query = $event ?? ''" @select="select" @blur="close" @keydown.esc.stop="cancel">
      <template #prefix><IconSearch class="inspector-search-icon" aria-hidden="true" /></template>
      <template #suffix>
        <span v-if="query.trim()" class="inspector-matches" role="status">{{ options.length }} 项</span>
      </template>
      <template #empty><span role="status">没有匹配的属性</span></template>
    </NAutoComplete>
    <NButton v-else size="small" class="inspector-search-open" aria-label="搜索属性" @click="open">
      <template #icon><IconSearch class="inspector-search-icon" /></template>搜索属性
    </NButton>
  </div>
</template>

<style scoped>
.inspector-search {
  /* 与侧栏、抽屉共用的固定标题栏对齐：32px 工具、上下各 10px 和底边。 */
  position: sticky;
  top: 53px;
  z-index: 2;
  min-width: 0;
  background: var(--surface);
}
.inspector-search-open {
  width: 100%;
  justify-content: flex-start;
  color: var(--muted);
}
.inspector-search-icon { width: 15px; height: 15px; flex: none; }
.inspector-matches {
  white-space: nowrap;
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
