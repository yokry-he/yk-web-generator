<script setup lang="ts">
import { computed, provide, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useWindowSize, useTitle } from '@vueuse/core'
import { deviceForWidth } from './responsive'
import { NEmpty, useMessage } from 'naive-ui'
import { IconArrowLeft } from '@arco-design/web-vue/es/icon'
import { canEdit, projects, snapshot } from '../studio'
import { mergeMedia, useAssets } from './assets'
import { validateDesign } from './engine'
import { startDesign } from './presets'
import PresentedPage from './PresentedPage.vue'
import { sourcesFor } from './instances'
import { projectSurface } from './designSystem'
import { flowHostKey } from './interaction'
import FlowNotice from './FlowNotice.vue'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const message = useMessage()
const builtin = useAssets()
const assets = computed(() => mergeMedia(builtin.value, preview.value.doc?.media))
const { width } = useWindowSize()
const project = computed(() => projects.value.find((p) => p.id === route.params.id))
const preview = computed(() => {
  const source = project.value
  if (!canEdit.value) return { error: t('denied') }
  if (!source || source.archived || source.summaryOnly) return { error: t('error') }
  if (!source.design) return { error: '项目暂无已保存的设计' }
  try {
    // 仅在副本上兼容旧版文档，不创建编辑历史、自动保存或更新最近打开时间。
    const doc = startDesign(snapshot(source))
    validateDesign(doc)
    return { doc, name: source.name }
  } catch {
    return { error: t('invalidProject') }
  }
})
const sources = computed(() => sourcesFor(preview.value.doc))
const surfaceStyle = computed(() => projectSurface(sources.value))
const page = computed(() => {
  const pages = preview.value.doc?.pages
  const id = route.params.pageId
  return id ? pages?.find((p) => p.id === id) : pages?.[0]
})
useTitle(() => (page.value ? page.value.name + ' · ' + preview.value.name : t('preview')), {
  restoreOnUnmount: false,
})

// 空页没有画布。提示由独立预览持有，确保表单跳转到空页后仍可读到结果。
const main = shallowRef<HTMLElement>()
const notice = shallowRef<InstanceType<typeof FlowNotice>>()
function focusPage() {
  main.value?.focus({ preventScroll: true })
}
provide(flowHostKey, {
  active: () => !!page.value,
  focus: focusPage,
  announce: (messages, destination) => notice.value?.show(messages, destination),
})

function navigate(pageId: string) {
  if (!preview.value.doc?.pages.some((p) => p.id === pageId)) return message.warning('目标页面不存在')
  if (pageId === page.value?.id) return window.scrollTo(0, 0)
  void router.push({ name: 'preview', params: { id: route.params.id, pageId } })
}
</script>

<template>
  <main
    ref="main"
    tabindex="-1"
    :class="page?.nodes.length ? 'project-preview' : 'preview-empty'"
    :style="page?.nodes.length ? surfaceStyle : undefined"
  >
    <PresentedPage
      v-if="preview.doc && page?.nodes.length"
      :doc="preview.doc"
      :page="page"
      :assets="assets"
      :sources="sources"
      :device="deviceForWidth(width, preview.doc?.breakpoints)"
      @navigate="navigate"
    />
    <NEmpty v-else role="status" :description="preview.error || (page ? '此页面暂无内容' : '目标页面不存在')">
      <template #extra>
        <RouterLink
          v-if="preview.doc && page !== preview.doc.pages[0]"
          class="back-link"
          :to="{ name: 'preview', params: { id: route.params.id, pageId: '' } }"
        >
          <IconArrowLeft aria-hidden="true" />返回作品首页
        </RouterLink>
        <RouterLink v-else class="back-link" to="/">
          <IconArrowLeft aria-hidden="true" />{{ t('backHome') }}
        </RouterLink>
      </template>
    </NEmpty>
    <FlowNotice v-if="page" :key="String(route.params.id)" ref="notice" :page-id="page.id" @restore="focusPage" />
  </main>
</template>

<style scoped>
.project-preview,
.preview-empty {
  min-height: 100vh;
  min-height: 100dvh;
}

.project-preview {
  color-scheme: var(--yk-theme-scheme, light);
  background: var(--yk-theme-bg, #fff);
  color: var(--yk-theme-text, inherit);
  overflow-x: clip;
}

.preview-empty {
  display: grid;
  place-items: center;
  padding: var(--space);
  text-align: center;
}
</style>
