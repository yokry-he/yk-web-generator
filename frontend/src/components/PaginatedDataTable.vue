<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue'
import { NDataTable, NPagination } from 'naive-ui'
import type { DataTableColumns } from 'naive-ui'

const props = withDefaults(
  defineProps<{
    columns: DataTableColumns<any>
    data: any[]
    rowKey: (row: any) => string | number
    pageSizes?: number[]
    defaultPageSize?: number
    scrollX?: number
    itemLabel?: string
  }>(),
  {
    pageSizes: () => [5, 8, 12, 20],
    defaultPageSize: 8,
    scrollX: undefined,
    itemLabel: 'items',
  },
)

const page = ref(1)
const pageSize = ref(props.defaultPageSize)

const pageCount = computed(() => Math.max(1, Math.ceil(props.data.length / pageSize.value)))
const paginatedData = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return props.data.slice(start, start + pageSize.value)
})

watchEffect(() => {
  if (page.value <= pageCount.value) return
  page.value = pageCount.value
})
</script>

<template>
  <div class="paginated-data-table">
    <NDataTable
      class="paginated-data-table__table"
      :columns="columns"
      :data="paginatedData"
      :bordered="false"
      :single-line="false"
      :scroll-x="scrollX"
      :row-key="rowKey"
      table-layout="fixed"
    />
    <div class="paginated-data-table__footer">
      <span>{{ data.length }} {{ itemLabel }}</span>
      <NPagination
        v-model:page="page"
        v-model:page-size="pageSize"
        :page-count="pageCount"
        :page-sizes="pageSizes"
        show-size-picker
      />
    </div>
  </div>
</template>
