<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NPagination, NTable, NTag } from 'naive-ui'
import { priceInYuan, type ProductRow } from './products'
const props = withDefaults(defineProps<{ rows: ProductRow[]; selectedId: string; selectable?: boolean; disabled?: boolean; revealIndex?: number }>(), { selectable: true })
defineEmits<{ select: [id: string] }>()
const page = ref(1)
const pageSize = 12
const pageCount = computed(() => Math.max(1, Math.ceil(props.rows.length / pageSize)))
const visibleRows = computed(() => props.rows.slice((page.value - 1) * pageSize, page.value * pageSize))
watch(() => props.revealIndex, index => {
  if (index !== undefined) page.value = Math.floor(index / pageSize) + 1
})
watch(pageCount, count => { page.value = Math.min(page.value, count) })
</script>

<template>
  <section class="catalog-panel catalog-table-panel" data-product-table aria-label="商品清单">
    <header class="catalog-panel-heading">
      <h2 class="catalog-panel-title">商品清单</h2>
      <span class="catalog-counter">{{ rows.length }} 件</span>
    </header>
    <p v-if="!rows.length" class="catalog-empty">暂无商品</p>
    <NTable v-else :bordered="false" :single-line="true" size="small" class="catalog-table" aria-label="商品价格与上架状态">
      <thead>
        <tr>
          <th scope="col" class="catalog-column-title">商品</th>
          <th scope="col" class="catalog-column-price">售价（元）</th>
          <th scope="col" class="catalog-column-status">状态</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in visibleRows" :key="row.id" :class="['catalog-row', { 'catalog-row--selected': selectable && row.id === selectedId }]">
          <td class="catalog-product-cell">
            <NButton v-if="selectable" text class="catalog-row-action" :data-product-row="row.id"
              :disabled="disabled" :aria-pressed="selectedId === row.id" :aria-label="'查看' + row.title"
              @click="$emit('select', row.id)">{{ row.title }}</NButton>
            <span v-else class="catalog-row-label">{{ row.title }}</span>
            <span class="catalog-identifier">#{{ row.id }}</span>
          </td>
          <td class="catalog-price-cell">{{ priceInYuan(row.priceCents) }}</td>
          <td class="catalog-status-cell">
            <NTag round size="small" :bordered="false" :color="row.listed ? { color: '#e5f0e8', textColor: '#2c5942' } : { color: '#f0edeb', textColor: '#5e5652' }">
              {{ row.listed ? '已上架' : '已下架' }}
            </NTag>
          </td>
        </tr>
      </tbody>
    </NTable>
    <nav v-if="pageCount > 1" class="catalog-paging" aria-label="商品清单分页">
      <NPagination v-model:page="page" :page-count="pageCount" :page-slot="3" :disabled="disabled" />
    </nav>
  </section>
</template>

<style src="./products.css"></style>
