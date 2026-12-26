<script setup lang="ts">
import { computed, nextTick, provide, ref, shallowRef, type Component } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NSelect } from 'naive-ui'
import { IconDesktop, IconMobile } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import PresentedPage from '../designer/PresentedPage.vue'
import { sourcesFor } from '../designer/instances'
import type { DesignDoc, Device } from '../designer/model'
import { deviceForWidth } from '../designer/responsive'
import { liveSite } from '../designer/visitor'

const props = defineProps<{ doc: DesignDoc; assets: Record<string, string> }>()
// 案例只运行预览态交互，不继承独立交付工程的业务服务。
provide<Component | null>(liveSite, null)
const sources = sourcesFor(props.doc)
const pages = props.doc.pages.map(({ id, name }) => ({ value: id, label: name }))
const page = shallowRef(props.doc.pages[0])
const frame = ref<HTMLElement>()
const { width } = useElementSize(frame)
const device = ref<Device>(deviceForWidth(window.innerWidth))
const size = computed(() => ({ desktop: 1080, tablet: 768, mobile: Math.min(390, width.value) })[device.value])
const zoom = computed(() => size.value && width.value ? Math.min(1, width.value / size.value) : 1)

async function navigate(id: string) {
  const target = props.doc.pages.find((p) => p.id === id)
  if (!target) return
  page.value = target
  await nextTick()
  frame.value?.scrollTo(0, 0)
  frame.value?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="showcase-preview">
    <div class="preview-tools">
      <NSelect class="preview-pages" aria-label="案例页面" :options="pages" :value="page.id" @update:value="navigate" />
      <div class="segment preview-devices" role="group" aria-label="预览设备">
        <Tool label="桌面预览" :aria-pressed="device === 'desktop'" @click="device = 'desktop'"><IconDesktop /></Tool>
        <Tool label="平板预览" :aria-pressed="device === 'tablet'" @click="device = 'tablet'">
          <IconMobile class="preview-tablet" />
        </Tool>
        <Tool label="手机预览" :aria-pressed="device === 'mobile'" @click="device = 'mobile'"><IconMobile /></Tool>
      </div>
      <slot />
    </div>
    <div ref="frame" class="preview-frame" role="region" tabindex="0" :aria-label="'案例预览 · ' + page.name">
      <div class="preview-paper" :style="{ width: size + 'px', zoom }">
        <PresentedPage :doc="doc" :page="page" :assets="assets" :sources="sources" :device="device"
          @navigate="navigate" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.showcase-preview {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 12px;
  height: min(780px, 90dvh - 68px);
}
.preview-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.preview-pages { flex: 1 1 130px; min-width: 0; }
.preview-devices { margin-left: 0; }
.preview-tablet { transform: rotate(90deg); }
.preview-frame {
  min-width: 0;
  background: var(--subtle);
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
}
.preview-frame:focus-visible { outline: 2px solid var(--accent); }
.preview-paper { min-height: 100%; margin-inline: auto; background: white; color-scheme: light; }
</style>
