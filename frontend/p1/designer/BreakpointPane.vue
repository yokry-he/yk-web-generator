<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from 'vue'
import type { Device } from './model'
import { useElementSize } from '@vueuse/core'
import { NAlert, NButton, NDropdown, NEmpty } from 'naive-ui'
import { IconDown } from '@arco-design/web-vue/es/icon'
import CanvasSurface from './CanvasSurface.vue'
import { previewPresets, previewPercent, type PreviewInput, type PreviewZoom } from './breakpointPreview'
import { flowHostKey } from './interaction'
import { liveSite } from './visitor'

const props = defineProps<PreviewInput & {
  zoom: PreviewZoom
  frameOffset: number
  highlights: ReadonlyMap<string, ReadonlySet<Device>>
}>()
const emit = defineEmits<{ menu: [key: string, open: boolean]; away: [different: boolean] }>()
// 父级按设备设 key，栏内的试填、交互、宽度和页码均随该栏销毁。
const preset = previewPresets(props.doc.breakpoints)[props.device]
const width = ref(preset.width)
const sizes = preset.sizes.map((size) => ({ key: size, label: size + ' px' }))
const pageId = ref(props.pageId)
const page = computed(() => props.doc.pages.find((item) => item.id === pageId.value))
const pages = computed(() => props.doc.pages.map(({ id, name }) => ({ key: id, label: name })))
const viewport = ref<HTMLElement>()
const paper = ref<HTMLElement>()
const { width: available } = useElementSize(viewport)
const percent = computed(() => previewPercent(props.zoom, available.value, width.value))
const notice = ref('')
let destination: string | undefined

// 三份长页面不要在同一帧内建立所有图层。只延迟首次挂载，增减相邻栏时不重置已挂载的画布。
const ready = ref(false)
let frame: number | undefined
onMounted(() => {
  let remaining = props.frameOffset
  function mount() {
    if (remaining > 0) {
      remaining--
      frame = requestAnimationFrame(mount)
    } else {
      frame = undefined
      ready.value = true
    }
  }
  mount()
})
onBeforeUnmount(() => {
  if (frame !== undefined) cancelAnimationFrame(frame)
  if (pageId.value !== props.pageId) emit('away', false)
})

// 预览画布保留访客交互，不注入编辑选区。实例内的源节点可能重用同一个 ID。
watch([paper, page, () => props.highlights], ([sheet, current, marks], _, cleanup) => {
  if (!sheet || !marks.size || current?.id !== props.pageId) return
  const surface = sheet.querySelector('.yk-canvas-surface')
  const marked: HTMLElement[] = []
  for (const layer of sheet.querySelectorAll<HTMLElement>('.yk-canvas-node[data-node-id]')) {
    const different = marks.get(layer.dataset.nodeId!)
    if (!different || layer.closest('.yk-canvas-surface') !== surface) continue
    layer.dataset.linkHighlight = different.has(props.device) ? 'different' : 'selected'
    marked.push(layer)
  }
  cleanup(() => { for (const layer of marked) delete layer.dataset.linkHighlight })
}, { flush: 'post' })

function focus() {
  viewport.value?.focus({ preventScroll: true })
}
function announce(messages: string[], target?: string) {
  destination = target
  notice.value = messages.join('\n')
}
// 屏蔽交付工程的业务注入。流程通知留在所属栏内，不使用画布默认的全局 Teleport。
provide<Component | null>(liveSite, null)
provide(flowHostKey, { active: () => !!page.value, focus, announce })

function navigate(id: string) {
  if (!props.doc.pages.some((item) => item.id === id)) return announce(['目标页面不存在'])
  if (destination !== id) notice.value = ''
  destination = undefined
  const inside = viewport.value?.contains(document.activeElement)
  pageId.value = id
  emit('away', id !== props.pageId)
  nextTick(() => {
    viewport.value?.scrollTo(0, 0)
    if (inside) focus()
  })
}
function preventLink(event: MouseEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('a[href]')) return
  event.preventDefault()
  announce(['对照预览不打开外部链接'])
}

// 缩放前记录当前阅读位置，等 CSS zoom 布局更新后还原到同一设计坐标。
watch(percent, (next, previous) => {
  const box = viewport.value
  if (!box) return
  const x = box.scrollLeft * next / previous
  const y = box.scrollTop * next / previous
  nextTick(() => {
    if (box === viewport.value) box.scrollTo(x, y)
  })
})
</script>

<template>
  <section class="compare-pane" :class="'pane-' + device" :aria-label="preset.label + '对照预览'">
    <header class="pane-bar">
      <NDropdown
        trigger="click" :options="sizes" :value="width"
        @update:show="emit('menu', device + ':size', $event)" @select="width = $event"
      >
        <NButton
          quaternary size="small" class="pane-size"
          :aria-label="preset.label + '预览宽度'" :data-preview-trigger="device + ':size'"
        >
          {{ preset.label }} · {{ width }} px<IconDown class="pane-chevron" />
        </NButton>
      </NDropdown>
      <NDropdown
        trigger="click" :options="pages" :value="pageId" scrollable
        @update:show="emit('menu', device + ':page', $event)" @select="navigate"
      >
        <NButton
          quaternary size="small" class="pane-page" :data-preview-trigger="device + ':page'"
          :aria-label="preset.label + '预览页面'" :title="page?.name"
        >
          <span class="pane-page-name truncate">{{ page?.name }}</span><IconDown class="pane-chevron" />
        </NButton>
      </NDropdown>
      <span class="pane-scale">{{ percent }}%</span>
    </header>
    <NAlert v-if="notice" type="info" role="status" class="pane-notice" closable @close="notice = ''; focus()">
      {{ notice }}
    </NAlert>
    <div
      ref="viewport"
      class="pane-scroll"
      role="region"
      tabindex="0"
      :aria-busy="!ready"
      :aria-label="preset.label + '预览内容'"
      @click.capture="preventLink"
      @auxclick.capture="preventLink"
      @contextmenu.capture="preventLink"
    >
      <div
        v-if="ready && available && page?.nodes.length" ref="paper" class="pane-paper"
        :style="{ width: width + 'px', zoom: percent / 100 }"
      >
        <CanvasSurface
          :page="page"
          :device="device"
          :stack-at="doc.breakpoints?.stackAt"
          :assets="assets"
          :sources="sources"
          :variables="doc.variables"
          :selected-id="null"
          :preview="true"
          @navigate="navigate"
        />
      </div>
      <NEmpty v-else-if="ready && available" class="pane-empty" role="status">
        <span class="pane-empty-text">{{ page ? '此页面暂无内容' : '目标页面不存在' }}</span>
      </NEmpty>
    </div>
  </section>
</template>

<style scoped>
.compare-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
}
.pane-mobile:not(:only-child) {
  flex-grow: 0.9;
  max-width: 430px;
}
.pane-desktop {
  flex-grow: 1.2;
}
.pane-bar {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.pane-size,
.pane-page {
  padding: 0 6px;
}
.pane-size {
  font-weight: 600;
}
.pane-page {
  width: fit-content;
  max-width: 100%;
}
.pane-page-name {
  max-width: 132px;
}
.pane-chevron {
  width: 13px;
  height: 13px;
  margin-left: 4px;
}
.pane-scale {
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  padding-right: 6px;
}
.pane-notice {
  flex: none;
  max-height: 30%;
  overflow: auto;
  white-space: pre-line;
  overflow-wrap: anywhere;
  margin-bottom: 6px;
}
.pane-scroll {
  min-height: 0;
  flex: 1;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: 6px;
}
.pane-paper {
  margin-inline: auto;
  min-height: 100%;
  background: #fff;
  color-scheme: light;
  overflow-x: clip;
}
.pane-paper :deep(.yk-canvas-node[data-link-highlight]) {
  outline: 3px dashed var(--accent);
  outline-offset: -3px;
}
.pane-paper :deep(.yk-canvas-node[data-link-highlight='different']) {
  outline-style: solid;
}
.pane-empty {
  padding-top: 48px;
}
.pane-empty-text {
  color: var(--ink);
}
</style>
