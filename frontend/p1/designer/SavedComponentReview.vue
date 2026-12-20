<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { NAlert, NButton, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import { IconCopy } from '@arco-design/web-vue/es/icon'
import { accountMode, uploadBudget } from '../repository'
import type { Project } from '../studio'
import { mergeMedia } from './assets'
import { exportComponent, parseComponent, planComponentImport, type ComponentFile } from './componentFile'
import LibraryPreview from './LibraryPreview.vue'
import { webpPrefix } from './media'
import { decodeMedia } from './mediaImage'
import type { Command, DesignDoc, DesignPage } from './model'

const props = defineProps<{
  id: string
  source: DesignDoc
  doc: DesignDoc
  page: DesignPage
  project: Project
  assets: Record<string, string>
  locked: boolean
}>()
const emit = defineEmits<{ apply: [command: Command] }>()
const file = shallowRef<ComponentFile>()
const ComponentUpdate = defineAsyncComponent(() => import('./ComponentUpdate.vue'))
const updating = ref(false)
const error = ref('')
const targets = ref(new Map<string, string>())
const pages = computed(() => props.doc.pages.map(({ id, name }) => ({ value: id, label: name })))
const previewAssets = computed(() => mergeMedia(props.assets, file.value?.design.media))

// 只预览文件契约允许带出的片段。不同项目可能有相同的组件 ID，刷新时也须清空旧映射。
watch([() => props.source, () => props.id], async ([source, id], _, invalidate) => {
  let stale = false
  invalidate(() => { stale = true })
  file.value = undefined
  updating.value = false
  error.value = ''
  targets.value.clear()
  try {
    const parsed = parseComponent(exportComponent(source, id))
    for (const item of parsed.design.media ?? []) {
      const bytes = Uint8Array.from(atob(item.src.slice(webpPrefix.length)), (c) => c.charCodeAt(0))
      const bitmap = await decodeMedia(new File([bytes], 'image.webp', { type: 'image/webp' }))
      const size = Math.max(bitmap.width, bitmap.height)
      bitmap.close()
      if (stale) return
      if (size > 1600) throw new Error('组件图片长边不能超过 1600px')
    }
    for (const target of parsed.pages) {
      const match = props.doc.pages.find((page) => page.name === target.name)
      if (match) targets.value.set(target.id, match.id)
    }
    file.value = parsed
  } catch (e) {
    if (!stale) error.value = e instanceof Error && !(e instanceof DOMException)
      ? e.message : '组件或引用的图片已损坏'
  }
}, { immediate: true })

const review = computed(() => {
  if (!file.value || updating.value) return
  try {
    const plan = planComponentImport(props.doc, props.page, file.value, targets.value)
    if (accountMode && !uploadBudget({ ...props.project, design: plan.next, pages: plan.next.pages.map((p) => p.name) }))
      return { error: '复制后项目保存空间不足，请精简图层或素材' }
    return { plan }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '无法复制组件' }
  }
})
</script>

<template>
  <NAlert v-if="error" type="error" role="alert">{{ error }}</NAlert>
  <span v-else-if="!file" role="status">正在检查组件和图片</span>
  <section v-else class="saved-review" aria-label="复制组件预览">
    <div class="saved-meta">
      {{ file.root.variants?.length ?? 0 }} 个变体 · {{ file.design.variables?.length ?? 0 }} 个变量 ·
      {{ file.design.styleTokens?.length ?? 0 }} 个令牌 · {{ file.design.media?.length ?? 0 }} 张上传图片
    </div>
    <LibraryPreview :doc="file.design" :node="file.root" :assets="previewAssets" />
    <NRadioGroup v-model:value="updating" size="small" aria-label="使用来源组件">
      <NRadioButton :value="false">独立复制</NRadioButton>
      <NRadioButton :value="true">更新已有组件</NRadioButton>
    </NRadioGroup>
    <ComponentUpdate v-if="updating" :file="file" :doc="doc" :page="page" :project="project"
      :assets="assets" :locked="locked" @apply="emit('apply', $event)" />
    <template v-else>
    <label v-for="target in file.pages" :key="target.id" class="saved-mapping">
      跳转目标：{{ target.name }}
      <NSelect
        :aria-label="'映射页面 ' + target.name" :options="pages" :value="targets.get(target.id) ?? null"
        placeholder="选择对应的项目页面" @update:value="targets.set(target.id, $event)"
      />
    </label>
    <div v-if="file.design.pages[0].nodes.length > 1" class="saved-meta">
      {{ file.design.pages[0].nodes.length - 1 }} 个依赖源将放入初始隐藏的「组件依赖」容器。
    </div>
    <NAlert v-if="review?.error" type="warning" role="alert">{{ review.error }}</NAlert>
    <NAlert v-if="review?.plan?.changes.length" type="info" title="保留本地资源，复制项已改名">
      <div v-for="change in review.plan.changes" :key="change">{{ change }}</div>
    </NAlert>
    <span class="saved-meta">复制为独立源组件，不与来源项目同步。</span>
    <NButton
      block type="primary" :disabled="locked || !review?.plan"
      @click="!locked && review?.plan && emit('apply', review.plan.command)"
    >
      <template #icon><IconCopy /></template>复制到当前页
    </NButton>
    </template>
  </section>
</template>

<style scoped>
.saved-review, .saved-mapping {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  overflow-wrap: anywhere;
}
.saved-mapping {
  gap: 6px;
}
.saved-meta {
  color: var(--muted);
  font-size: 13px;
}
</style>
