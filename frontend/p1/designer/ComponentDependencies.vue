<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NButton, NPagination, NRadioButton, NRadioGroup } from 'naive-ui'
import { componentDependencies } from './componentDependencies'
import type { componentIndex } from './componentImpact'
import { componentTitle } from './reusableCatalog'

const props = defineProps<{ index: ReturnType<typeof componentIndex>; id: string; canLocate: boolean }>()
const emit = defineEmits<{ locate: [pageId: string, id: string] }>()
const name = useId()
const direction = ref('out')
const open = ref(false)
const page = ref(1)
const graph = computed(() => componentDependencies(props.index, props.id, direction.value === 'in'))
const visible = computed(() => graph.value.rows.slice((page.value - 1) * 6, page.value * 6))
watch([direction, () => props.index, () => props.id], () => { page.value = 1 })
</script>

<template>
  <details class="dependencies" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary class="dependency-title">嵌套依赖图</summary>
    <div v-if="open" class="dependency-body">
      <div class="dependency-tools">
        <NRadioGroup v-model:value="direction" size="small" :name="name" aria-label="依赖方向">
          <NRadioButton value="out">依赖</NRadioButton>
          <NRadioButton value="in">被依赖</NRadioButton>
        </NRadioGroup>
        <small role="status">{{ graph.rows.length ? graph.count + ' 个源 · ' + graph.rows.length + ' 条关系' : '暂无嵌套关系' }}</small>
      </div>
      <div v-for="row in visible" :key="row.site.id" class="dependency-edge">
        <small>第 {{ row.depth }} 层 · {{ row.page.name }} · {{ row.site.kind === 'instance' ? componentTitle(row.site) : '内嵌源' }}
          {{ row.variant ? ' · ' + row.variant.name : '' }}</small>
        <div class="dependency-chain">
          <strong>{{ componentTitle(row.owner) }}</strong>
          <span class="dependency-arrow" aria-label="依赖">→</span>
          <strong>{{ row.source ? componentTitle(row.source.node) : '源已缺失' }}</strong>
        </div>
        <div v-if="canLocate" class="dependency-tools">
          <NButton v-if="row.destination" text type="primary" size="small"
            :aria-label="'定位依赖源：' + componentTitle(row.destination.node)"
            @click="emit('locate', row.destination.page.id, row.destination.node.id)">
            {{ direction === 'out' ? '查看内层源' : '查看外层源' }}
          </NButton>
          <NButton v-if="row.site.kind === 'instance'" text size="small"
            :aria-label="'定位引用点：' + componentTitle(row.site)"
            @click="emit('locate', row.page.id, row.site.id)">定位引用点</NButton>
        </div>
      </div>
      <NPagination v-if="graph.rows.length > 6" v-model:page="page" simple :page-size="6" :item-count="graph.rows.length" />
    </div>
  </details>
</template>

<style scoped>
.dependencies {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.dependency-title, .dependency-arrow {
  color: var(--accent);
}
.dependency-title { cursor: pointer; }
.dependency-title:focus-visible { outline: 2px solid var(--accent); }
.dependency-body, .dependency-edge {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  padding-block: 6px;
  color: var(--muted);
}
.dependency-edge {
  border-inline-start: 2px solid var(--line);
  padding-inline-start: 10px;
}
.dependency-chain {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 8px;
  align-items: center;
  color: var(--body);
}
.dependency-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
</style>
