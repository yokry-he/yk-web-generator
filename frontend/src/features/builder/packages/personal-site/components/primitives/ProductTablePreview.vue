<script setup lang="ts">
import { priceInYuan } from '../../../../../management/price'
import { useProductSample } from '../../../../business/productPreview'
const props = defineProps<{actionId?: string}>()
const { rows, message } = useProductSample(() => props.actionId)
</script>
<template>
  <section class="product-block-preview" aria-label="商品表格预览" data-product-table-preview>
    <header class="product-block-preview__header">
      <h3 class="product-block-preview__heading">商品表格</h3>
      <span v-if="rows.length" class="product-block-preview__caption">预览 {{ Math.min(rows.length, 3) }} 条</span>
    </header>
    <table class="product-block-preview__table">
      <thead><tr><th scope="col" class="product-block-preview__name">商品名称</th><th scope="col">价格</th><th scope="col">上架状态</th></tr></thead>
      <tbody>
        <tr v-for="row in rows.slice(0,3)" :key="row.id" class="product-block-preview__row">
          <td class="product-block-preview__title">{{ row.title }}</td>
          <td class="product-block-preview__money">¥{{ priceInYuan(row.priceCents) }}</td>
          <td><span class="product-block-preview__status" :data-listed="row.listed">{{ row.listed ? '已上架' : '已下架' }}</span></td>
        </tr>
      </tbody>
    </table>
    <p v-if="message" role="status" class="product-block-preview__note">{{ message }}</p>
  </section>
</template>
<style src="./productPreview.css" scoped></style>
