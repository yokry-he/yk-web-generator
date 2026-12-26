<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NCheckbox, NInput, NPagination, NSelect } from 'naive-ui'
import { componentImpact, componentIndex } from './componentImpact'
import ComponentDependencies from './ComponentDependencies.vue'
import { componentTitle } from './reusableCatalog'
import type { DesignDoc } from './model'

const props = defineProps<{ doc: DesignDoc; id: string; canLocate: boolean }>()
const emit = defineEmits<{ locate: [pageId: string, id: string] }>()
const index = computed(() => componentIndex(props.doc))
const all = computed(() => componentImpact(props.doc, props.id, undefined, index.value))
const variant = ref('')
const search = ref('')
const nested = ref(false)
const variants = computed(() => all.value.source?.variants ?? [])
const options = computed(() => [
  { label: '全部变体与跟随源', value: '' },
  ...variants.value.map(item => ({ label: '变体：' + item.name, value: item.id })),
])
const impact = computed(() => variant.value ? componentImpact(props.doc, props.id, variant.value, index.value) : all.value)
const matches = computed(() => {
  const term = search.value.trim().toLowerCase()
  return impact.value.rows.filter(({ node, page, direct, owner, via }) => {
    if (nested.value && direct && !owner) return false
    return !term || [page.name, componentTitle(node), owner && componentTitle(owner), via && componentTitle(via.node)]
      .some(name => name?.toLowerCase().includes(term))
  })
})
const page = ref(1)
function clear() {
  search.value = ''
  variant.value = ''
  nested.value = false
}
watch(() => props.id, clear)
watch(variants, items => { if (!items.some(item => item.id === variant.value)) variant.value = '' })
watch(matches, () => { page.value = 1 })
const rows = computed(() => matches.value.slice((page.value - 1) * 6, page.value * 6))
</script>

<template>
  <ComponentDependencies :index="index" :id="id" :can-locate="canLocate"
    @locate="(pageId, nodeId) => emit('locate', pageId, nodeId)" />
  <details class="impact">
    <summary class="impact-summary">
      源影响范围 · {{ all.pages }} 页 · {{ all.direct }} 直接 / {{ all.rows.length - all.direct }} 间接
    </summary>
    <div v-if="all.rows.length" class="impact-filters">
      <NSelect v-if="variants.length" v-model:value="variant" size="small" filterable
        :input-props="{ 'aria-label': '筛选引用变体' }" :options="options" />
      <NInput v-model:value="search" size="small" clearable placeholder="搜索页面、实例或外层组件"
        :input-props="{ 'aria-label': '搜索引用实例' }" />
      <NCheckbox v-model:checked="nested" size="small">仅看嵌套与间接引用</NCheckbox>
    </div>
    <div class="impact-info" role="status">
      匹配 {{ matches.length }} 个实例，{{ matches.filter(row => row.overrides).length }} 个含局部覆盖
      <NButton v-if="nested || search || variant" size="small" text type="primary" @click="clear">清除筛选</NButton>
    </div>
    <div v-for="{ node, page: origin, direct, owner, overrides, via } in rows" :key="node.id" class="impact-row">
      <div>
        <strong>{{ origin.name }} · {{ componentTitle(node) }}</strong>
        <div class="impact-info">
          {{ direct ? '直接引用' : '间接引用' }}{{ owner ? ' · 嵌入 ' + componentTitle(owner) : '' }}
          {{ via ? ' · 经由 ' + componentTitle(via.node) : '' }}
          {{ direct && node.variantId ? ' · ' + variants.find(item => item.id === node.variantId)?.name : '' }}
          {{ overrides ? ' · ' + overrides + ' 项覆盖' : '' }}
        </div>
      </div>
      <NButton v-if="canLocate" text type="primary" size="small" :aria-label="'定位实例：' + componentTitle(node)"
        @click="emit('locate', origin.id, node.id)">定位</NButton>
      <div v-if="canLocate && (owner || via)" class="impact-links">
        <NButton v-if="owner" size="small" text type="primary" :aria-label="'定位外层源：' + componentTitle(owner)"
          @click="emit('locate', origin.id, owner.id)">定位外层源</NButton>
        <NButton v-if="via" size="small" text type="primary" :aria-label="'定位引用源：' + componentTitle(via.node)"
          @click="emit('locate', via.page.id, via.node.id)">定位引用源</NButton>
      </div>
    </div>
    <NPagination v-if="matches.length > 6" v-model:page="page" simple :page-size="6" :item-count="matches.length" />
  </details>
</template>

<style scoped>
.impact {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.impact-summary {
  cursor: pointer;
  color: var(--accent);
}
.impact-info {
  color: var(--muted);
  margin-block: 4px;
}
.impact-filters {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  margin-block: 8px;
}
.impact-links {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.impact-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding-block: 6px;
  border-top: 1px solid var(--line);
}
</style>
