<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useMediaQuery, usePreferredReducedMotion, useWindowScroll } from '@vueuse/core'
import { NButton, NConfigProvider, NSelect, NSpin, zhCN, type GlobalThemeOverrides } from 'naive-ui'
import ProductTable from './ProductTable.vue'
import ProductEditForm from './ProductEditForm.vue'
import { useProductCatalog } from './useProductCatalog'

const props = defineProps<{ documentId: string }>()
const { catalog, loading, saving, loadError, notice, selectedId, selected, draft, revealIndex, select, load, loadMore, save } =
  useProductCatalog(() => props.documentId)
const editor = ref<HTMLElement | null>(null)
const { y } = useWindowScroll()
const reducedMotion = usePreferredReducedMotion()
const hasTable = computed(() => catalog.value?.layout.includes('business.table'))
const hasForm = computed(() => catalog.value?.layout.includes('business.edit-form'))
const compact = useMediaQuery('(max-width: 640px)')
const mobilePair = computed(() => hasTable.value && hasForm.value && (catalog.value?.columns?.base ?? 1) >= 2)
const gridStyle = computed(() => {
  const columns = catalog.value?.columns
  if (!columns || !hasTable.value || !hasForm.value) return undefined
  const tracks = (count: number) => count >= 2 ? 'var(--catalog-pair)' : 'var(--catalog-stack)'
  return {
    '--catalog-base-tracks': tracks(columns.base),
    '--catalog-tablet-tracks': tracks(columns.tablet),
    '--catalog-desktop-tracks': tracks(columns.desktop),
  }
})
const listedCount = computed(() => catalog.value?.rows.filter(row => row.listed).length ?? 0)
const options = computed(() => catalog.value?.rows.map(row => ({ label: row.title, value: row.id })) ?? [])
const theme: GlobalThemeOverrides = { common: {
  primaryColor:'#4a3847', primaryColorHover:'#594554', primaryColorPressed:'#332731', primaryColorSuppl:'#4a3847',
  textColorBase:'#302d2b', borderRadius:'6px', fontFamily:'var(--font)', fontWeightStrong:'650',
}, Table: { thColor:'#f6f4ef', tdColor:'#fffefa', borderColor:'#e7e1d9' } }
async function selectFromTable(id: string) {
  select(id)
  if (!window.matchMedia('(max-width: 760px)').matches || !hasForm.value) return
  await nextTick()
  editor.value?.focus()
}
function backToTop() {
  window.scrollTo({ top:0, behavior: reducedMotion.value === 'reduce' ? 'auto' : 'smooth' })
}
</script>

<template>
  <NConfigProvider :theme-overrides="theme" :locale="zhCN">
    <div class="catalog-workspace">
      <a class="catalog-skip" href="#catalog-content">跳至商品管理</a>
      <header class="catalog-top">
        <div class="catalog-top-inner">
          <div class="catalog-brand"><span class="catalog-brand-mark" aria-hidden="true"></span>目录工作台</div>
          <a v-if="catalog" data-product-site class="catalog-site-link" :href="'/s/' + encodeURIComponent(documentId)" target="_blank" rel="noopener noreferrer">
            查看公开站点 <span aria-hidden="true">↗</span>
          </a>
        </div>
      </header>
      <main id="catalog-content" tabindex="-1" class="catalog-content">
        <header class="catalog-intro">
          <div class="catalog-heading-group">
            <p v-if="catalog" class="catalog-action-name">{{ catalog.name }}</p>
            <h1 class="catalog-page-title">商品管理</h1>
          </div>
          <dl v-if="catalog" class="catalog-counts" aria-label="商品数量">
            <div class="catalog-count"><dt class="catalog-count-label">已上架</dt><dd class="catalog-count-value">{{ listedCount }}</dd></div>
            <div class="catalog-count"><dt class="catalog-count-label">已下架</dt><dd class="catalog-count-value">{{ catalog.rows.length - listedCount }}</dd></div>
          </dl>
        </header>
        <div v-if="loadError" class="catalog-feedback catalog-feedback--error" role="alert">
          {{ loadError }}
          <NButton v-if="!catalog" size="small" :disabled="loading" @click="load">重新读取</NButton>
        </div>
        <div v-if="loading && !catalog" class="catalog-feedback" role="status"><NSpin size="small" /> 正在读取商品…</div>
        <template v-if="catalog">
          <div v-if="catalog.nextCursor || catalog.rows.length > 100" class="catalog-batches">
            <span role="status">已载入 {{ catalog.rows.length }} 件商品{{ catalog.nextCursor ? '，上、下架数量按已载入商品统计。' : '。' }}</span>
            <NButton v-if="catalog.nextCursor" data-product-more size="small" :disabled="loading || saving" @click="loadMore">加载更多商品</NButton>
          </div>
          <p v-if="!catalog.canEdit" class="catalog-access-note">当前账号可查看商品。</p>
          <div :class="['catalog-blocks', { 'catalog-blocks--both': hasTable && hasForm, 'catalog-blocks--swipe': mobilePair,
            'catalog-blocks--form-first': catalog.layout[0] === 'business.edit-form' }]" :style="gridStyle"
            :tabindex="mobilePair && compact ? 0 : undefined" role="region"
            :aria-label="mobilePair && compact ? '商品工作区，可以左右滚动' : '商品工作区'">
            <template v-for="(block, index) in catalog.layout" :key="block + index">
              <ProductTable v-if="block === 'business.table'" :rows="catalog.rows" :selected-id="selectedId" :reveal-index="revealIndex" :selectable="hasForm"
                :disabled="loading || saving" @select="selectFromTable" />
              <div v-else-if="block === 'business.edit-form'" :ref="el => { editor = el as HTMLElement | null }"
                tabindex="-1" class="catalog-editor" :aria-label="catalog.canEdit ? '编辑商品' : '商品详情'">
                <label v-if="!hasTable && catalog.rows.length > 1" class="catalog-record-picker">
                  选择商品
                  <NSelect filterable :input-props="{ 'aria-label': '选择商品' }" :value="selectedId" :options="options" :disabled="loading || saving" @update:value="select" />
                </label>
                <ProductEditForm :row="selected" :draft="draft" :can-edit="catalog.canEdit" :saving="saving" :loading="loading"
                  @price="value => { if (draft) { draft.price = value; notice = '' } }"
                  @listed="value => { if (draft) { draft.listed = value; notice = '' } }" @save="save" @reload="load" />
                <p v-if="notice" class="catalog-saved" data-product-notice role="status">{{ notice }}</p>
              </div>
            </template>
          </div>
        </template>
      </main>
      <NButton v-if="y > 480" circle class="catalog-back-top" aria-label="回到顶部" @click="backToTop">↑</NButton>
    </div>
  </NConfigProvider>
</template>

<style src="./products.css"></style>
