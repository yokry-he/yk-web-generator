<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { NButton, NDropdown, NModal } from 'naive-ui'
import { IconDesktop, IconDown, IconMobile, IconRefresh, IconClose } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { Command, Device } from './model'
import { breakpoints, devices, toggleDevice, type PreviewInput, type PreviewZoom } from './breakpointPreview'
import BreakpointPane from './BreakpointPane.vue'
import BreakpointLinkPanel from './BreakpointLinkPanel.vue'
import { breakpointLink, type BreakpointLink } from './breakpointLink'
import { systemEditorKey } from './systemEditor'

const props = withDefaults(defineProps<PreviewInput & { readOnly?: boolean }>(), { readOnly: true })
const emit = defineEmits<{ close: [] }>()
const editor = inject(systemEditorKey, null)
const expanded = ref(true)
const away = ref(new Set<Device>())
function changePage(device: Device, different: boolean) {
  if (different) away.value.add(device)
  else away.value.delete(device)
}
const link = computed(() => {
  const selection = editor?.selected.value ?? []
  const result = breakpointLink(props.doc, props.pageId, selection, props.readOnly || !!editor?.locked.value, props.sources)
  if (!result.issue && away.value.size) return { ...result, issue: '对照栏已切页，返回选区页面后可编辑' }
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
  if (!editor || !show.value || props.readOnly || editor.locked.value || away.value.size || link.value.issue ||
      snapshot !== link.value) return false
  return editor.execute(command)
}
const show = ref(true)
const dialog = ref<HTMLElement>()
const narrow = useMediaQuery('(max-width: 1024px)')
const selected = ref([...devices])
const single = ref(props.device)
const visible = computed(() => narrow.value ? [single.value] : selected.value)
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
watch(visible, () => {
  openMenu.value = ''
})

function choose(device: Device) {
  if (narrow.value) single.value = device
  else {
    selected.value = toggleDevice(selected.value, device)
    // 宽屏收起一栏后缩窄窗口，优先保留仍在对照的设备。
    if (!selected.value.includes(single.value)) single.value = selected.value[0]
  }
}
function reset() {
  single.value = props.device
  selected.value = [...devices]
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
  <NModal v-model:show="show" :close-on-esc="!openMenu" transform-origin="center" @after-leave="emit('close')">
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
          <Tool label="重置对照预览" @click="reset"><IconRefresh /></Tool>
          <Tool label="关闭对照预览" @click="show = false"><IconClose /></Tool>
        </div>
      </header>
      <BreakpointLinkPanel
        v-if="editor" :key="revision" v-model:expanded="expanded"
        :link="link" :device="device" :media="doc.media" :execute="applyLink"
      />
      <div class="compare-stage">
        <BreakpointPane
          v-for="(item, index) in visible"
          :key="revision + ':' + item"
          :frame-offset="index"
          :device="item"
          :doc="doc"
          :page-id="pageId"
          :assets="assets"
          :sources="sources"
          :zoom="zoom"
          :highlights="highlights"
          @away="changePage(item, $event)"
          @menu="menuChange"
        />
      </div>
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
@media (max-width: 650px) {
  .compare-bar {
    grid-template-columns: 1fr auto;
    padding: 6px 8px;
    gap: 4px;
  }
  .compare-actions {
    grid-area: 1 / 2;
  }
  .compare-devices {
    justify-self: start;
    gap: 2px;
  }
  .compare-device {
    padding-inline: 6px;
  }
  .compare-zoom {
    padding-inline: 4px;
    width: 88px;
  }
}
</style>
