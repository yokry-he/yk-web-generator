<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, useMessage } from 'naive-ui'
import { IconPlus } from '@arco-design/web-vue/es/icon'
import { canEdit, persist, saving, session } from '../studio'
import { useAssets } from '../designer/assets'
import { createShowcase, showcases } from './index'
import Thumbnail from './Thumbnail.vue'

const assets = useAssets()
const router = useRouter()
const route = useRoute()
const message = useMessage()
const creating = ref('')
const cards = showcases.map((item) => ({ item, sample: item.design() }))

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
    <h2 id="showcase-heading" class="subheading">多页设计案例</h2>
    <div class="card-grid">
      <article v-for="{ item, sample } in cards" :key="item.label" class="project-card">
        <Thumbnail :design="sample" :assets="assets" />
        <div class="showcase-meta">
          <div class="section-line">
            <strong>{{ item.name }}</strong>
            <span class="muted">{{ sample.pages.length }} 页</span>
          </div>
          <NButton
            block type="primary" secondary size="large"
            :aria-label="'创建' + item.label + '案例'"
            :loading="creating === item.label"
            :disabled="!canEdit || saving || !!creating"
            @click="create(item)"
          >
            <template #icon><IconPlus /></template>
            创建{{ item.label }}案例
          </NButton>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.showcase-meta {
  display: grid;
  gap: 12px;
  padding: 16px;
}
</style>
