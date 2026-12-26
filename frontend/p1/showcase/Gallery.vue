<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NEmpty, NInput, NModal, useMessage } from 'naive-ui'
import { IconEye, IconPlus, IconSearch } from '@arco-design/web-vue/es/icon'
import { canEdit, persist, saving, session } from '../studio'
import { useAssets } from '../designer/assets'
import { specification } from '../visitor/specification'
import { createShowcase, showcases } from './index'
import Thumbnail from './Thumbnail.vue'
import ShowcasePreview from './ShowcasePreview.vue'

const assets = useAssets()
const router = useRouter()
const route = useRoute()
const message = useMessage()
const creating = ref('')
const query = ref('')
const cards = showcases.map((item) => {
  const sample = item.design()
  const { services } = specification(sample)
  const delivery = services.booking ? '预约服务' : services.forms ? '表单服务' : '静态站点'
  const keywords = [item.label, item.name, delivery, item.goal, ...item.data, ...sample.pages.map((p) => p.name)]
  return { item, sample, delivery, keywords: keywords.join(' ').toLowerCase() }
})
const selected = shallowRef<(typeof cards)[number]>()
const results = computed(() => {
  const terms = query.value.trim().toLowerCase().split(/\s+/)
  return cards.filter(({ keywords }) => terms.every((term) => keywords.includes(term)))
})

async function create(item: (typeof showcases)[number]) {
  if (!canEdit.value || saving.value || creating.value) return
  const space = session.value.space
  creating.value = item.label
  try {
    const project = createShowcase(item)
    if (!(await persist(project))) return
    if (route.name === 'resources' && session.value.space === space) {
      await router.push({ name: 'design', params: { id: project.id } })
    }
  } catch (error) {
    console.error('案例创建或打开失败', item.label, error)
    message.error('未能打开案例，请先在全部项目中检查创建结果。')
  } finally {
    creating.value = ''
  }
}
</script>

<template>
  <section aria-labelledby="showcase-heading">
    <div class="showcase-toolbar">
      <h2 id="showcase-heading" class="showcase-heading">多页设计案例
        <span class="count" role="status">{{ results.length }} / {{ cards.length }}</span>
      </h2>
      <NInput v-model:value="query" clearable class="showcase-search" placeholder="搜索案例、页面或业务"
        :input-props="{ 'aria-label': '搜索设计案例' }">
        <template #prefix><IconSearch aria-hidden="true" /></template>
      </NInput>
    </div>
    <NEmpty v-if="!results.length" description="未找到匹配的设计案例" class="empty">
      <template #extra><NButton @click="query = ''">清空搜索</NButton></template>
    </NEmpty>
    <div v-else class="card-grid">
      <article v-for="card in results" :key="card.item.label" class="project-card showcase-card">
        <Thumbnail :design="card.sample" :assets="assets" />
        <div class="showcase-meta">
          <div class="section-line">
            <strong>{{ card.item.name }}</strong>
            <span class="muted">{{ card.sample.pages.length }} 页 · {{ card.delivery }}</span>
          </div>
          <p class="showcase-summary">{{ card.item.goal }}</p>
          <div class="showcase-actions">
            <NButton class="showcase-open" :aria-label="'预览' + card.item.label + '案例'" @click="selected = card">
              <template #icon><IconEye /></template>预览
            </NButton>
            <NButton type="primary" secondary class="showcase-create"
              :aria-label="'创建' + card.item.label + '案例'"
              :loading="creating === card.item.label" :disabled="!canEdit || saving || !!creating"
              @click="create(card.item)">
              <template #icon><IconPlus /></template>创建{{ card.item.label }}案例
            </NButton>
          </div>
        </div>
      </article>
    </div>
    <NModal :show="!!selected" preset="card" style="width: min(1180px, 96vw)" :title="selected?.item.name"
      :content-style="{ padding: '0 12px 12px' }" @update:show="selected = undefined">
      <ShowcasePreview v-if="selected" :doc="selected.sample" :assets="assets">
        <NButton type="primary" :disabled="!canEdit || saving || !!creating" :loading="!!creating"
          @click="selected && create(selected.item)">
          <template #icon><IconPlus /></template>创建{{ selected.item.label }}案例
        </NButton>
      </ShowcasePreview>
    </NModal>
  </section>
</template>

<style scoped>
.showcase-toolbar, .showcase-actions, .showcase-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.showcase-toolbar {
  justify-content: space-between;
  margin: 24px 0 14px;
}
.showcase-heading, .showcase-summary { margin: 0; }
.showcase-summary { color: var(--body); }
.showcase-search { width: min(100%, 320px); }
.showcase-card {
  display: flex;
  flex-direction: column;
}
.showcase-meta {
  display: grid;
  grid-template-rows: auto 1fr auto;
  flex: 1;
  gap: 12px;
  padding: 14px;
}
.showcase-actions { align-self: end; }
.showcase-open { flex: 1 0 auto; }
.showcase-create { flex: 2 0 auto; }
</style>
