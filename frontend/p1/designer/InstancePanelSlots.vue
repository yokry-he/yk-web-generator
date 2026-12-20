<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NSelect } from 'naive-ui'
import { IconLocation } from '@arco-design/web-vue/es/icon'
import { instanceOverrides, overrideCount } from './instanceOverrides'
import { nestedSlots } from './instanceSlots'
import type { DesignDoc, DesignNode } from './model'
import { componentTitle, type reusableCatalog } from './reusableCatalog'

const props = defineProps<{
  doc: DesignDoc
  source: DesignNode
  sources: ReturnType<typeof reusableCatalog>['sources']
}>()
const emit = defineEmits<{ locate: [pageId: string, nodeId: string] }>()
const expanded = ref(false)
const selected = ref('')
const slots = computed(() => nestedSlots(props.source))
const entries = computed(() => slots.value.map(slot => {
  const target = props.sources.get(slot.node.sourceId ?? '')
  const name = slot.node.name || (target ? componentTitle(target.node) : '未找到源组件')
  return { ...slot, target, value: slot.node.id, label: slot.number + ' · ' + name }
}))
const active = computed(() => entries.value.find(item => item.value === selected.value) ?? entries.value[0])
const changes = computed(() => {
  const item = active.value
  if (!item?.target) return []
  return instanceOverrides(props.doc, item.target.node, item.node)
    .filter(row => /^(prop:|child:|root$|variant$)/.test(row.key))
})
function locate(inner: boolean) {
  const item = active.value
  const source = inner ? props.sources.get(props.source.id) : item?.target
  if (source && item) emit('locate', source.page.id, inner ? item.node.id : source.node.id)
}
</script>

<template>
  <details v-if="slots.length" class="nested-slots" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
    <summary class="nested-summary">嵌套插槽 · {{ slots.length }}</summary>
    <div v-if="expanded && active" class="nested-detail">
      <NSelect
        v-if="entries.length > 1" size="small" filterable aria-label="选择嵌套实例"
        :input-props="{ 'aria-label': '搜索嵌套实例' }" :options="entries"
        :value="active.value" @update:value="selected = $event"
      />
      <strong v-else>{{ active.label }}</strong>
      <span class="nested-path">{{ active.path }} · 覆盖 {{ overrideCount(active.node) }} 项</span>
      <div v-for="row in changes" :key="row.key" class="nested-difference">
        <strong>{{ row.label }}</strong>
        <span>{{ row.restored }} → {{ row.current }}</span>
      </div>
      <div class="nested-actions">
        <NButton size="small" @click="locate(true)">
          <template #icon><IconLocation aria-hidden="true" /></template>定位嵌套实例
        </NButton>
        <NButton size="small" :disabled="!active.target" @click="locate(false)">定位内层源</NButton>
      </div>
    </div>
  </details>
</template>

<style scoped>
.nested-slots {
  min-width: 0;
}
.nested-summary {
  color: var(--accent);
  cursor: pointer;
}
.nested-summary:focus-visible {
  outline: 2px solid var(--accent);
}
.nested-detail,
.nested-difference {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  overflow-wrap: anywhere;
}
.nested-detail {
  padding-block: 8px;
  overflow: auto;
  max-height: 40dvh;
}
.nested-difference {
  gap: 2px;
}
.nested-path {
  color: var(--muted);
}
.nested-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
</style>
