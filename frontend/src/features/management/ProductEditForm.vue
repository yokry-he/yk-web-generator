<script setup lang="ts">
import { computed, useId, type InputHTMLAttributes } from 'vue'
import { NButton, NInput, NSwitch } from 'naive-ui'
import { priceInCents, priceInYuan, type ProductDraft, type ProductRow } from './products'

const props = defineProps<{ row?: ProductRow; canEdit: boolean; draft?: ProductDraft; saving?: boolean; loading?: boolean }>()
defineEmits<{ price: [value: string]; listed: [value: boolean]; save: []; reload: [] }>()
const id = useId()
const cents = computed(() => priceInCents(props.draft?.price ?? ''))
const priceInput = computed(() => ({
  id: id + '-price', inputmode: 'decimal', maxlength: 24, 'data-product-price': '',
  'aria-invalid': cents.value === null, 'aria-describedby': cents.value === null ? id + '-price-error' : undefined,
} satisfies InputHTMLAttributes & { 'data-product-price': string }))
const changed = computed(() => props.row && props.draft && (cents.value !== props.row.priceCents || props.draft.listed !== props.row.listed))
</script>

<template>
  <section class="catalog-panel catalog-edit-panel" data-product-form aria-label="商品详情">
    <header class="catalog-panel-heading">
      <h2 class="catalog-panel-title">{{ canEdit ? '编辑商品' : '商品详情' }}</h2>
      <span v-if="row" class="catalog-identifier">#{{ row.id }}</span>
    </header>
    <div v-if="row" class="catalog-edit-body">
      <h3 class="catalog-edit-name">{{ row.title }}</h3>
      <form v-if="canEdit && draft" class="catalog-form" @submit.prevent="$emit('save')">
        <div class="catalog-field">
          <label class="catalog-field-title" :for="id+'-price'">售价（元）</label>
          <NInput size="large" :value="draft.price" :disabled="saving || loading"
            :status="cents === null ? 'error' : undefined" @update:value="$emit('price', $event)"
            :input-props="priceInput">
            <template #prefix>¥</template>
          </NInput>
          <span v-if="cents === null" :id="id+'-price-error'" class="catalog-error">请输入有效的非负金额，最多保留两位小数。</span>
        </div>
        <div class="catalog-visibility">
          <span class="catalog-field-title">上架状态</span>
          <span class="catalog-switch-value">{{ draft.listed ? '已上架' : '已下架' }}
            <NSwitch :value="draft.listed" data-product-listed aria-label="商品上架" :disabled="saving || loading"
              @update:value="$emit('listed', $event)" />
          </span>
        </div>
        <p v-if="draft.error" class="catalog-error" role="alert">{{ draft.error }}</p>
        <NButton v-if="draft.conflict" data-product-reload :loading="loading" :disabled="loading" @click="$emit('reload')">
          重新读取商品
        </NButton>
        <NButton type="primary" attr-type="submit" size="large" block data-product-save
          :loading="saving" :disabled="!changed || cents === null || draft.conflict || saving || loading">保存更改</NButton>
      </form>
      <dl v-else class="catalog-facts">
        <div class="catalog-fact"><dt>售价（元）</dt><dd class="catalog-fact-value">{{ priceInYuan(row.priceCents) }}</dd></div>
        <div class="catalog-fact"><dt>上架状态</dt><dd class="catalog-fact-value">{{ row.listed ? '已上架' : '已下架' }}</dd></div>
      </dl>
    </div>
    <p v-else class="catalog-empty">暂无商品</p>
  </section>
</template>

<style src="./products.css"></style>
