<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { NButton, NDropdown, NModal, useMessage } from 'naive-ui'
import { IconDesktop, IconDown, IconMobile, IconRefresh, IconClose, IconLink, IconSettings, IconUndo, IconRedo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { Command, DesignDoc, Device } from './model'
import {
  breakpoints, devices, previewPreferences, toggleDevice, type PreviewInput, type PreviewWidths, type PreviewZoom,
} from './breakpointPreview'
import BreakpointPane from './BreakpointPane.vue'
import BreakpointWidths from './BreakpointWidths.vue'
import BreakpointLinkPanel from './BreakpointLinkPanel.vue'
import { breakpointLink, type BreakpointLink } from './breakpointLink'
import { systemEditorKey } from './systemEditor'

const props = withDefaults(defineProps<PreviewInput & {
  readOnly?: boolean
  canUndo?: boolean
  canRedo?: boolean
  returnToCanvas?: (width: number) => void
}>(), { readOnly: true })
const emit = defineEmits<{ close: []; rewind: [dir: 'undo' | 'redo'] }>()
const editor = inject(systemEditorKey, null)
const expanded = ref(true)
const draft = shallowRef<DesignDoc>()
const message = useMessage()
const storageKey = 'yk-designer-compare-v1'
function restore() {
  try {
    return previewPreferences(localStorage.getItem(storageKey), props.doc.breakpoints)
  } catch {
    message.warning('无法读取对照组合，已使用默认宽度')
    return previewPreferences(null, props.doc.breakpoints)
  }
}
const preferences = ref(restore())
const editingWidths = ref(false)
const synced = ref(false)
const pages = ref<Partial<Record<Device, string>>>({})
const away = computed(() => visible.value.some((device) => (pages.value[device] ?? props.pageId) !== props.pageId))
const link = computed(() => {
  const selection = editor?.selected.value ?? []
  const result = breakpointLink(props.doc, props.pageId, selection, props.readOnly || !!editor?.locked.value, props.sources)
  if (!result.issue && away.value) return { ...result, issue: '对照栏已切页，返回选区页面后可编辑' }
  return result
})
const highlights = computed(() => {
  const marks = new Map<string, Set<Device>>()
  if (!expanded.value) return marks
  for (const node of link.value.nodes) marks.set(node.id, new Set())
  for (const row of link.value.rows) {
    for (const { node, cells } of row.members) {
      if (cells.mobile.different) marks.get(node.id)?.add('mobile')
      if (cells.tablet.different) marks.get(node.id)?.add('tablet')
    }
  }
  return marks
})
function applyLink(command: Command, snapshot: BreakpointLink) {
  // 选区由注入的编辑器提供，更新可能早于弹层的下一次渲染。
  if (!editor || !show.value || props.readOnly || editor.locked.value || away.value || link.value.issue ||
      snapshot !== link.value) return false
  return editor.execute(command)
}
const show = ref(true)
const dialog = ref<HTMLElement>()
const narrow = useMediaQuery('(max-width: 1024px)')
const selected = computed(() => preferences.value.selected)
const single = ref(selected.value.includes(props.device) ? props.device : selected.value[0])
const visible = computed(() => narrow.value ? [single.value] : selected.value)
watch(link, () => { draft.value = undefined })
const panes = ref<InstanceType<typeof BreakpointPane>[]>([])
const revision = ref(0)
const zoom = ref<PreviewZoom>('fit')
const zoomOptions = [
  { key: 'fit', label: '适合宽度' },
  ...[25, 50, 75, 100, 125, 150, 200].map((n) => ({ key: n, label: n + '%' })),
]
// 下拉菜单自己接收 Escape。切换断点时菜单可能随整栏卸载，不再发出关闭事件。
const openMenu = ref('')
function menuChange(name: string, open: boolean) {
  if (open) openMenu.value = name
  else if (openMenu.value === name) {
    openMenu.value = ''
    // 点击传送到 body 的选项可能丢失焦点；用户主动移到其他控件时不抢焦点。
    nextTick(() => {
      if (show.value && !openMenu.value && document.activeElement === document.body) {
        dialog.value?.querySelector<HTMLElement>(`[data-preview-trigger="${name}"]`)?.focus({ preventScroll: true })
      }
    })
  }
}
watch(visible, (current) => {
  openMenu.value = ''
  if (!synced.value) {
    for (const device of devices) if (!current.includes(device)) delete pages.value[device]
  }
})

function remember(clear = false) {
  try {
    if (clear) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, JSON.stringify(preferences.value))
  } catch {
    message.warning('无法保存对照组合，本次预览仍可调整')
  }
}
function applyWidths(widths: PreviewWidths) {
  preferences.value.widths = widths
  remember()
}
function returnAt(device: Device) {
  if (!props.returnToCanvas || !show.value || (pages.value[device] ?? props.pageId) !== props.pageId) return
  props.returnToCanvas(preferences.value.widths[device])
  show.value = false
}

let active = single.value
let progress = 0
let frame: number | undefined
function cancelScroll() {
  if (frame !== undefined) cancelAnimationFrame(frame)
  frame = undefined
}
onBeforeUnmount(cancelScroll)
// 只在新栏完成挂载时读取上次进度，滚动时不触发整组画布重新渲染。
function alignNewPane(follow: (ratio: number) => void) {
  if (synced.value) follow(progress)
}
function scrollFrom(device: Device) {
  active = device
  if (!synced.value || frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    const source = panes.value.find((pane) => pane.device === active)
    if (!source) return
    progress = source.progress()
    for (const pane of panes.value) if (pane !== source) pane.follow(progress)
  })
}
function changePage(device: Device, id: string) {
  active = device
  cancelScroll()
  progress = 0
  for (const item of synced.value ? devices : [device]) pages.value[item] = id
}
function toggleSync() {
  cancelScroll()
  synced.value = !synced.value
  if (synced.value) {
    const source = visible.value.includes(active) ? active : visible.value[0]
    changePage(source, pages.value[source] ?? props.pageId)
    scrollFrom(source)
  } else {
    for (const device of devices) if (!visible.value.includes(device)) delete pages.value[device]
  }
}
async function locate(id?: string) {
  cancelScroll()
  progress = 0
  pages.value = {}
  expanded.value = true
  await nextTick()
  const missing = panes.value.filter((pane) => !pane.locate(id)).map((pane) => breakpoints[pane.device].label)
  if (missing.length) message.info(missing.join('、') + '未找到可见的选中图层')
}
function choose(device: Device) {
  if (narrow.value) {
    single.value = device
    active = device
  }
  else {
    preferences.value.selected = toggleDevice(selected.value, device)
    remember()
    // 宽屏收起一栏后缩窄窗口，优先保留仍在对照的设备。
    if (!selected.value.includes(single.value)) single.value = selected.value[0]
  }
}
function reset() {
  cancelScroll()
  draft.value = undefined
  synced.value = false
  pages.value = {}
  active = props.device
  progress = 0
  single.value = props.device
  preferences.value = previewPreferences(null, props.doc.breakpoints)
  remember(true)
  zoom.value = 'fit'
  revision.value++
}
useEventListener(window, 'keydown', (event) => {
  // 访客输入框保留自己的复制、撤销和方向键，不能让保存动作落到原稿或浏览器。
  if ((event.ctrlKey || event.metaKey) && ['s', 'k'].includes(event.key.toLowerCase())) {
    event.preventDefault()
    event.stopPropagation()
  }
}, { capture: true })
</script>

<template>
  <NModal v-model:show="show" :close-on-esc="!openMenu && !editingWidths" transform-origin="center" @after-leave="emit('close')">
    <div
      ref="dialog"
      class="breakpoint-preview"
      role="dialog"
      aria-label="多断点对照预览"
      aria-modal="true"
      data-canvas-key-scope
    >
      <header class="compare-bar">
        <h2 class="compare-title">多断点对照预览</h2>
        <div class="compare-devices" role="group" aria-label="对照设备">
          <NButton
            v-for="item in devices"
            :key="item"
            quaternary
            size="small"
            class="compare-device"
            :aria-label="'对照' + breakpoints[item].label"
            :aria-pressed="visible.includes(item)"
            :disabled="!narrow && selected.length === 1 && selected.includes(item)"
            @click="choose(item)"
          >
            <template #icon>
              <IconDesktop v-if="item === 'desktop'" />
              <IconMobile v-else :class="{ 'compare-tablet': item === 'tablet' }" />
            </template>
            {{ breakpoints[item].label }}
          </NButton>
        </div>
        <NDropdown
          trigger="click" :options="zoomOptions" :value="zoom"
          @update:show="menuChange('zoom', $event)" @select="zoom = $event"
        >
          <NButton quaternary class="compare-zoom" aria-label="对照缩放" data-preview-trigger="zoom">
            {{ zoom === 'fit' ? '适合宽度' : zoom + '%' }}<IconDown />
          </NButton>
        </NDropdown>
        <div class="compare-actions">
          <template v-if="!readOnly && (canUndo || canRedo)">
            <Tool label="撤销项目编辑" :disabled="!canUndo || away" @click="emit('rewind', 'undo')"><IconUndo /></Tool>
            <Tool label="重做项目编辑" :disabled="!canRedo || away" @click="emit('rewind', 'redo')"><IconRedo /></Tool>
          </template>
          <Tool label="预览宽度组合" @click="editingWidths = true"><IconSettings /></Tool>
          <Tool label="同步切页与滚动" class="compare-sync" :aria-pressed="synced" @click="toggleSync"><IconLink /></Tool>
          <Tool label="重置对照预览" @click="reset"><IconRefresh /></Tool>
          <Tool label="关闭对照预览" @click="show = false"><IconClose /></Tool>
        </div>
      </header>
      <BreakpointLinkPanel
        v-if="editor" :key="revision" v-model:expanded="expanded"
        :link="link" :device="device" :doc="doc" :page-id="pageId" :widths="preferences.widths" :execute="applyLink"
        @preview="draft = $event"
        @locate="locate"
      />
      <div class="compare-stage">
        <BreakpointPane
          v-for="(item, index) in visible"
          ref="panes"
          :key="revision + ':' + item"
          :frame-offset="index"
          :device="item"
          :doc="draft ?? doc"
          :page-id="pageId"
          :current-page="pages[item] ?? pageId"
          :width="preferences.widths[item]"
          :can-return="!!returnToCanvas"
          :assets="assets"
          :sources="sources"
          :zoom="zoom"
          :highlights="highlights"
          @navigate="changePage(item, $event)"
          @width="applyWidths({ ...preferences.widths, [item]: $event })"
          @custom="editingWidths = true"
          @canvas="returnAt(item)"
          @scrolling="scrollFrom(item)"
          @ready="alignNewPane"
          @menu="menuChange"
        />
      </div>
      <BreakpointWidths v-if="editingWidths" :widths="preferences.widths" :limits="doc.breakpoints"
        @apply="applyWidths" @close="editingWidths = false" />
    </div>
  </NModal>
</template>

<style scoped>
.breakpoint-preview {
  width: 100%;
  height: 100vh;
  height: 100dvh;
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr);
  background: var(--subtle);
  color: var(--ink);
}
.compare-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 10px 18px;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}
.compare-title {
  font-size: 16px;
  margin: 0;
}
.compare-devices,
.compare-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.compare-actions {
  justify-self: end;
}
.compare-devices {
  background: var(--subtle);
  border-radius: 8px;
  padding: 3px;
}
.compare-sync[aria-pressed='true'],
.compare-device[aria-pressed='true'] {
  color: var(--accent);
  background: var(--surface);
  box-shadow: var(--shadow);
}
.compare-tablet {
  transform: rotate(90deg);
}
.compare-zoom {
  width: 104px;
  font-variant-numeric: tabular-nums;
}
.compare-stage {
  grid-row: 3;
  display: flex;
  min-width: 0;
  gap: 16px;
  padding: 16px;
}
@media (max-width: 1024px) {
  .compare-bar {
    grid-template-columns: minmax(0, 1fr) auto auto auto;
    padding: 8px 12px;
    gap: 6px;
  }
  .compare-stage {
    padding: 8px;
  }
}
@media (max-width: 720px) {
  .compare-bar {
    grid-template-columns: minmax(0, 1fr) auto auto;
    padding: 6px 8px;
    gap: 4px;
  }
  .compare-actions {
    grid-area: 1 / 2 / 2 / 4;
    gap: 2px;
  }
  .compare-devices {
    grid-area: 2 / 1 / 3 / 3;
    justify-self: start;
    gap: 2px;
  }
  .compare-device {
    padding-inline: 6px;
  }
  .compare-zoom {
    grid-area: 2 / 3;
    justify-self: end;
    padding-inline: 4px;
    width: 88px;
  }
}
</style>
