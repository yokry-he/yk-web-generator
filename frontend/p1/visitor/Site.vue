<script setup lang="ts">
import { computed, defineAsyncComponent, onUnmounted, provide, ref, shallowRef, watchEffect } from 'vue'
import CanvasSurface from '../designer/CanvasSurface.vue'
import FlowNotice from '../designer/FlowNotice.vue'
import { flowHostKey } from '../designer/interaction'
import { sourcesFor } from '../designer/instances'
import { deviceForWidth } from '../designer/responsive'
import type { DesignDoc } from '../designer/model'
import { liveSite } from '../designer/visitor'

const { site } = defineProps<{ site: { name: string; design: DesignDoc; builtins: string[] } }>()
const doc = site.design
const sources = sourcesFor(doc)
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
  document.title = page.value ? page.value.name + ' · ' + site.name : site.name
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
  window.removeEventListener('hashchange', change)
  window.removeEventListener('resize', resize)
})
</script>

<template>
  <div class="site-body" ref="main" tabindex="-1">
    <CanvasSurface
      v-if="page?.nodes.length"
      :page="page"
      :assets="assets"
      :variables="doc.variables"
      :sources="sources"
      :device="deviceForWidth(width, doc.breakpoints)"
      :stack-at="doc.breakpoints?.stackAt"
      preview
      :selected-id="null"
      @navigate="navigate"
    />
    <section v-else class="site-empty">
      <p role="status">{{ page ? '此页面暂无内容' : '页面不存在' }}</p>
      <a href="#/">返回首页</a>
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
  background: white;
  color-scheme: light;
  --accent: #335cec;
}
.site-empty {
  text-align: center;
  padding: 64px 16px;
  font:
    16px/1.5 system-ui,
    sans-serif;
}
</style>
