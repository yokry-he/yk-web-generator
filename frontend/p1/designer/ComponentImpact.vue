<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NPagination } from 'naive-ui'
import { componentImpact } from './componentImpact'
import { componentTitle } from './reusableCatalog'
import type { DesignDoc } from './model'

const props = defineProps<{ doc: DesignDoc; id: string; canLocate: boolean }>()
const emit = defineEmits<{ locate: [pageId: string, id: string] }>()
const impact = computed(() => componentImpact(props.doc, props.id))
const page = ref(1)
watch(impact, () => { page.value = 1 })
const rows = computed(() => impact.value.rows.slice((page.value - 1) * 6, page.value * 6))
</script>

<template>
  <details class="impact">
    <summary class="impact-summary">
      源影响范围 · {{ impact.pages }} 页 · {{ impact.direct }} 直接 / {{ impact.rows.length - impact.direct }} 间接
    </summary>
    <div class="impact-info" role="status">
      {{ impact.overridden }} 个实例含局部覆盖，覆盖项优先于源。
    </div>
    <div v-for="{ node, page: origin, direct, owner, overrides } in rows" :key="node.id" class="impact-row">
      <div>
        <strong>{{ origin.name }} · {{ componentTitle(node) }}</strong>
        <div class="impact-info">
          {{ direct ? '直接引用' : '间接引用' }}{{ owner ? ' · 嵌入 ' + componentTitle(owner) : '' }}
          {{ overrides ? ' · ' + overrides + ' 项覆盖' : '' }}
        </div>
      </div>
      <NButton v-if="canLocate" text type="primary" size="small" :aria-label="'定位实例：' + componentTitle(node)"
        @click="emit('locate', origin.id, node.id)">定位</NButton>
    </div>
    <NPagination v-if="impact.rows.length > 6" v-model:page="page" simple :page-size="6" :item-count="impact.rows.length" />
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
.impact-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding-block: 6px;
  border-top: 1px solid var(--line);
}
</style>
