<script setup lang="ts">
import { computed, defineAsyncComponent, onUnmounted, provide, ref, shallowRef, watchEffect } from 'vue'
import CanvasSurface from '../designer/CanvasSurface.vue'
import { localizedTitle, siteLocaleKey, type SiteLocale } from '../designer/presentation'
import FlowNotice from '../designer/FlowNotice.vue'
import { flowHostKey } from '../designer/interaction'
import { sourcesFor } from '../designer/instances'
import { projectSurface } from '../designer/designSystem'
import { deviceForWidth } from '../designer/responsive'
import type { DesignDoc } from '../designer/model'
import { liveSite } from '../designer/visitor'

const { site } = defineProps<{ site: { name: string; design: DesignDoc; builtins: string[] } }>()
const doc = site.design
// 保留原始设计的站点无需在首屏加载侧栏、抽屉与语言菜单。
const PresentedPage = defineAsyncComponent(() => import('../designer/PresentedPage.vue'))
const locale = ref<SiteLocale>(doc.presentation?.locale ?? 'zh-CN')
provide(siteLocaleKey, locale)
const originalLang = document.documentElement.lang
const text = (zh: string, tw: string, en: string) => locale.value === 'en' ? en : locale.value === 'zh-TW' ? tw : zh
const sources = sourcesFor(doc)
const surfaceStyle = projectSurface(sources)
const assets: Record<string, string> = Object.fromEntries(
  site.builtins.map((id) => [id, '/media/' + id + '.webp']),
)
for (const item of doc.media ?? []) assets[item.id] = item.src
const main = shallowRef<HTMLElement>()
const notice = shallowRef<InstanceType<typeof FlowNotice>>()
const current = ref(location.hash)
const width = ref(window.innerWidth)
const page = computed(() =>
  current.value && current.value !== '#/' ? doc.pages.find((p) => route(p.id) === current.value) : doc.pages[0],
)
watchEffect(() => {
  document.documentElement.lang = locale.value
  document.title = page.value ? localizedTitle(page.value, locale.value, doc.presentation) + ' · ' + site.name : site.name
})
provide(
  liveSite,
  defineAsyncComponent(() => import('./Booking.vue')),
)
function focus() {
  main.value?.focus({ preventScroll: true })
}
provide(flowHostKey, {
  active: () => !!page.value,
  focus,
  announce: (messages, destination) => notice.value?.show(messages, destination),
})
function route(id: string) {
  return '#/page/' + encodeURIComponent(id)
}
function change() {
  current.value = location.hash
  focus()
  window.scrollTo(0, 0)
}
function resize() {
  width.value = window.innerWidth
}
function navigate(id: string) {
  if (!doc.pages.some((p) => p.id === id)) return
  if (id === page.value?.id) return change()
  location.hash = route(id)
}
window.addEventListener('hashchange', change)
window.addEventListener('resize', resize)
onUnmounted(() => {
  document.documentElement.lang = originalLang
  window.removeEventListener('hashchange', change)
  window.removeEventListener('resize', resize)
})
</script>

<template>
  <div class="site-body" ref="main" tabindex="-1" :style="surfaceStyle">
    <CanvasSurface
      v-if="page?.nodes.length && !doc.presentation"
      :page="page" :assets="assets" :sources="sources" :device="deviceForWidth(width, doc.breakpoints)"
      :variables="doc.variables" :stack-at="doc.breakpoints?.stackAt" :selected-id="null" preview
      @navigate="navigate"
    />
    <PresentedPage
      v-else-if="page?.nodes.length"
      :doc="doc"
      :page="page"
      :assets="assets"
      :sources="sources"
      :device="deviceForWidth(width, doc.breakpoints)"
      @language="locale = $event"
      @navigate="navigate"
    />
    <section v-else class="site-empty">
      <p role="status">{{ page ? text('此页面暂无内容', '此頁面暫無內容', 'This page is empty') : text('页面不存在', '頁面不存在', 'Page not found') }}</p>
      <a class="site-home" href="#/">{{ text('返回首页', '返回首頁', 'Back home') }}</a>
    </section>
    <FlowNotice v-if="page" ref="notice" :page-id="page.id" @restore="focus" />
  </div>
</template>
<style>
.site-body .arco-icon {
  display: inline-block;
  vertical-align: middle;
  flex: none;
  height: 18px;
  width: 18px;
}
</style>
<style scoped>
.site-body {
  min-height: 100dvh;
  overflow-x: clip;
  outline: none;
  background: var(--yk-theme-bg, white);
  color: var(--yk-theme-text, inherit);
  color-scheme: var(--yk-theme-scheme, light);
  --accent: #335cec;
}
.site-empty {
  text-align: center;
  padding: 64px 16px;
  font:
    16px/1.5 system-ui,
    sans-serif;
}
.site-home {
  color: var(--yk-theme-text, revert);
}
</style>
