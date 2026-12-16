<script setup lang="ts">
import { computed } from 'vue'
import { priceInYuan } from '../../../../../management/price'
import { useProductSample } from '../../../../business/productPreview'
const props = defineProps<{actionId?: string}>()
const { rows, message } = useProductSample(() => props.actionId)
const row = computed(() => rows.value[0])
</script>
<template>
  <section class="product-block-preview" aria-label="商品编辑表单预览" data-product-form-preview>
    <header class="product-block-preview__header">
      <h3 class="product-block-preview__heading">商品编辑表单</h3>
      <span v-if="row" class="product-block-preview__caption">只读预览</span>
    </header>
    <dl class="product-block-preview__fields">
      <div class="product-block-preview__field product-block-preview__field--name"><dt class="product-block-preview__label">商品名称</dt><dd class="product-block-preview__value">{{ row?.title ?? '—' }}</dd></div>
      <div class="product-block-preview__field"><dt class="product-block-preview__label">价格（元）</dt><dd class="product-block-preview__value product-block-preview__money">{{ row ? priceInYuan(row.priceCents) : '—' }}</dd></div>
      <div class="product-block-preview__field"><dt class="product-block-preview__label">上架状态</dt><dd class="product-block-preview__value"><span v-if="row" class="product-block-preview__status" :data-listed="row.listed">{{ row.listed ? '已上架' : '已下架' }}</span><template v-else>—</template></dd></div>
    </dl>
    <p v-if="message" role="status" class="product-block-preview__note">{{ message }}</p>
  </section>
</template>
<style src="./productPreview.css" scoped></style>
