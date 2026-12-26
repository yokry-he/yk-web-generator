<script setup lang="ts">
import { computed, nextTick, provide, ref, shallowRef, watch, type Component } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NButton, NEmpty, NRadioButton, NRadioGroup, NSelect } from 'naive-ui'
import {
  IconDesktop, IconLocation, IconMobile, IconPlayArrow, IconRefresh, IconZoomIn, IconZoomOut,
} from '@arco-design/web-vue/es/icon'
import { samples } from '../../src/features/studio-v2/runtime/images'
import Tool from '../Tool.vue'
import PresentedPage from './PresentedPage.vue'
import { previewPresets } from './breakpointPreview'
import { assetUrl } from './canvasStyle'
import { sourcesFor } from './instances'
import { flowHostKey } from './interaction'
import { indexLayers } from './layerMove'
import type { DesignDoc, Device } from './model'
import { advancePreview, previewSteps, visibleLayer } from './proposalPreview'
import { componentTitle } from './reusableCatalog'
import { liveSite } from './visitor'

const props = defineProps<{
  original: DesignDoc
  draft: DesignDoc
  pageId: string
  ids: string[]
  device: Device
  assets: Record<string, string>
  mode: 'redesign' | 'flow' | 'theme'
  replay?: number
}>()

// 作品本身不接收输入；关闭内层实例的运行态和业务注入，试演只能从外部控件推进。
provide<Component | null>(liveSite, null)
provide(flowHostKey, { active: () => false, focus() {}, announce() {} })
// 与 useAssets 的静态资源一致，沿用 Vite 解析的构建地址；同源不等于可信，不能放行任意接口。
const builtins = { ...samples, forest: '/auth-brand/v1/login-forest-1024.webp' }
const localAssets = computed(() => Object.fromEntries(
  Object.entries(props.assets).filter(([key, url]) => {
    if (/^(data:image\/|blob:)/i.test(url)) return true
    const trusted = assetUrl(builtins, key)
    return trusted && trusted === assetUrl(props.assets, key)
  }),
))

const version = ref<'original' | 'draft'>('draft')
const device = ref(props.device)
const picked = ref<string>()
const actualSize = ref(false)
const frame = ref<HTMLElement>()
const { width } = useElementSize(frame)
const rehearsal = shallowRef<ReturnType<typeof advancePreview>>()

// 每个版本首次打开时才构造索引，断点、缩放和逐步试演共用。不要为试演快照重扫项目。
function snapshot(key: 'original' | 'draft') {
  const sources = computed(() => sourcesFor(props[key]))
  const page = computed(() => props[key].pages.find((item) => item.id === props.pageId))
  const layers = computed(() => indexLayers(page.value?.nodes ?? []))
  return computed(() => ({ doc: props[key], page: page.value, sources: sources.value, layers: layers.value }))
}
const versions = { original: snapshot('original'), draft: snapshot('draft') }
const current = computed(() => versions[version.value].value)
const preset = computed(() => previewPresets(current.value.doc.breakpoints)[device.value])
const zoom = computed(() => actualSize.value ? 1 : Math.min(1, (width.value || 270) / preset.value.width))
const options = computed(() => {
  const { layers } = current.value
  return [...new Set(props.ids)].flatMap((value) => {
    const layer = layers.get(value)
    if (!layer) return []
    const steps = props.mode === 'flow' ? previewSteps(layer.node, device.value) : []
    const visible = visibleLayer(layer)
    const title = componentTitle(layer.node).slice(0, 60)
    const label = layer.number + ' · ' + title + (visible ? '' : '（隐藏）')
    return [{ value, label, visible, steps, form: layer.node.kind === 'form' }]
  })
})
const selected = computed(() => {
  const list = options.value
  return list.find((item) => item.value === picked.value)
    ?? list.find((item) => item.visible && item.steps.length)
    ?? list.find((item) => item.visible)
    ?? list[0]
})
const page = computed(() => rehearsal.value?.page ?? current.value.page)
const target = computed(() => page.value?.id === props.pageId
  ? rehearsal.value?.focusId ?? selected.value?.value
  : undefined)

watch(() => props.device, (next) => { device.value = next })
watch([() => props.pageId, () => props.mode], () => {
  picked.value = undefined
  version.value = 'draft'
})
watch([current, device, () => selected.value?.value, () => props.mode], () => { rehearsal.value = undefined })

function advance() {
  const { page, layers, doc } = current.value
  if (!page || !selected.value?.steps.length) return
  rehearsal.value = advancePreview(page, layers, doc.pages, selected.value.steps, rehearsal.value)
}

let highlighted: HTMLElement | undefined
function locate() {
  const box = frame.value
  if (!box) return
  highlighted?.removeAttribute('data-proposal-focus')
  highlighted = undefined
  if (!target.value) {
    box.scrollTop = box.scrollLeft = 0
    return
  }
  // 实例内会再次出现源 ID；只定位真实图层。直接设置预览框滚动量，避免带动外层抽屉。
  const selector = '[data-node-id="' + CSS.escape(target.value) + '"]:not(.yk-instance-scope *)'
  const layer = box.querySelector<HTMLElement>(selector)
  if (!layer || !layer.getClientRects().length) return
  highlighted = layer
  layer.setAttribute('data-proposal-focus', '')
  const area = box.getBoundingClientRect()
  const rect = layer.getBoundingClientRect()
  box.scrollTop += rect.top - area.top - Math.max(8, (box.clientHeight - rect.height) / 2)
  box.scrollLeft += rect.left - area.left - Math.max(8, (box.clientWidth - rect.width) / 2)
}
// v-show 的 updated 钩子也在 post 队列；等整轮刷新结束后才能测量刚展开的容器。
watch([frame, () => props.mode === 'theme' ? page.value?.id : page.value, target, zoom, device, rehearsal], () => nextTick(locate))

function reset() {
  if (rehearsal.value) rehearsal.value = undefined
  else locate()
}

function compare(next: 'original' | 'draft') {
  picked.value = selected.value?.value
  version.value = next
}
</script>

<template>
  <section class="proposal-preview" :class="{ 'theme-preview': mode === 'theme' }" :aria-label="mode === 'theme' ? '主题对照' : '提案对照'">
    <div class="proposal-bar">
      <NRadioGroup :value="version" size="small" aria-label="预览版本" @update:value="compare">
        <NRadioButton value="original">原稿</NRadioButton>
        <NRadioButton value="draft">{{ mode === 'theme' ? '新主题' : '提案' }}</NRadioButton>
      </NRadioGroup>
      <div class="segment proposal-devices" role="group" aria-label="预览设备">
        <Tool label="桌面预览" :aria-pressed="device === 'desktop'" @click="device = 'desktop'"><IconDesktop /></Tool>
        <Tool label="平板预览" :aria-pressed="device === 'tablet'" @click="device = 'tablet'">
          <IconMobile class="proposal-tablet" />
        </Tool>
        <Tool label="手机预览" :aria-pressed="device === 'mobile'" @click="device = 'mobile'"><IconMobile /></Tool>
      </div>
    </div>
    <div v-if="mode === 'theme' || current.page?.nodes.length" class="proposal-bar">
      <slot v-if="mode === 'theme'" name="pages" />
      <NSelect
        v-else-if="options.length > 1"
        class="proposal-layers"
        size="small"
        aria-label="定位修改图层"
        :value="selected?.value"
        :options="options"
        @update:value="picked = $event"
      />
      <span v-else class="proposal-layer truncate" :title="selected?.label">{{ selected?.label ?? '当前页无修改图层' }}</span>
      <Tool v-if="selected" label="定位修改图层" @click="reset"><IconLocation /></Tool>
      <span class="proposal-width">{{ preset.width }} px</span>
      <Tool :label="actualSize ? '适应预览宽度' : '原尺寸预览'" :aria-pressed="actualSize" @click="actualSize = !actualSize">
        <IconZoomOut v-if="actualSize" /><IconZoomIn v-else />
      </Tool>
    </div>
    <div
      ref="frame" class="proposal-frame" :class="{ 'proposal-flow-frame': mode === 'flow' }" role="region" tabindex="0"
      :aria-label="(version === 'draft' ? '提案' : '原稿') + '预览 · ' + preset.label + ' · ' + (page?.name ?? '')"
    >
      <div
        v-if="page?.nodes.length" class="proposal-paper" inert
        :style="{ width: preset.width + 'px', zoom, '--proposal-line': 2 / zoom + 'px' }"
        @submit.capture.stop.prevent
      >
        <PresentedPage :doc="current.doc" :replay="replay"
          :page="page" :device="device" :assets="localAssets" :sources="current.sources"
        />
      </div>
      <NEmpty v-else class="proposal-empty" role="status" :description="page ? '此页面暂无内容' : '目标页面不存在'" />
    </div>
    <template v-if="mode === 'flow' && selected">
      <div v-if="selected.steps.length" class="proposal-bar">
        <NButton
          class="proposal-play" secondary type="primary" size="small" native-focus-behavior
          :disabled="rehearsal?.done" @click="advance"
        >
          <template #icon><IconPlayArrow /></template>
          {{ rehearsal ? (rehearsal.done ? '试演结束' : '下一步') : (selected.form ? '模拟提交成功' : '试演点击') }}
        </NButton>
        <span class="proposal-progress">{{ rehearsal?.count ?? 0 }} / {{ selected.steps.length }}</span>
        <Tool label="重置试演" :disabled="!rehearsal" @click="reset"><IconRefresh /></Tool>
      </div>
      <div class="proposal-status" role="status">
        <template v-if="rehearsal">
          {{ rehearsal.message }}
          <div v-for="(notice, i) in rehearsal.notices" :key="i" class="proposal-notice">{{ notice }}</div>
        </template>
        <template v-else-if="!selected.steps.length">此图层在当前设备上没有可试演的交互</template>
      </div>
    </template>
  </section>
</template>

<style scoped>
.proposal-preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: 6px;
  color: var(--body);
  font-size: 13px;
}
.proposal-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.proposal-devices {
  margin-left: 0;
}
.proposal-tablet {
  transform: rotate(90deg);
}
.proposal-layers, .proposal-layer, .proposal-progress {
  flex: 1 1 80px;
  min-width: 0;
}
.proposal-width, .proposal-progress {
  font-size: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.proposal-frame {
  --proposal-height: clamp(200px, 36dvh, 380px);
  min-height: 140px;
  max-height: var(--proposal-height);
  overflow: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--subtle);
}
.proposal-flow-frame {
  height: var(--proposal-height);
}
.theme-preview {
  grid-template-rows: auto auto minmax(0, 1fr);
  min-height: 0;
  gap: 12px;
}
.theme-preview .proposal-frame {
  max-height: none;
  min-height: 0;
  background: var(--line);
  padding: 12px;
}
.theme-preview .proposal-paper {
  min-height: 0;
  box-shadow: var(--shadow);
}
.proposal-paper {
  min-height: 100%;
  margin-inline: auto;
  background: white;
  color-scheme: light;
  transition-property: none;
}
.proposal-paper :deep(.yk-canvas-node[data-proposal-focus]) {
  outline: var(--proposal-line) solid var(--accent);
  outline-offset: calc(-1 * var(--proposal-line));
}
.proposal-empty {
  padding-top: 60px;
}
.proposal-status {
  overflow-wrap: anywhere;
}
.proposal-status:empty {
  display: none;
}
.proposal-notice {
  color: var(--ink);
  border-left: 2px solid var(--accent);
  padding-left: 8px;
  margin-top: 4px;
}
</style>
