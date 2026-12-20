<script setup lang="ts">
import { computed, nextTick, ref, watch, onBeforeUnmount } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { IconAlignLeft, IconAlignRight, IconAlignCenter, IconBold, IconPushpin, IconRobot } from '@arco-design/web-vue/es/icon'
import { deviceStyle } from './canvasStyle'
import type { DesignNode, Device } from './model'
import { IconArrowUp, IconArrowDown, IconCopy, IconDelete, IconLock, IconUnlock, IconLayers, IconScan } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'

const props = defineProps<{
  viewport: HTMLElement
  node: DesignNode
  device?: Device
  count: number
  locked: boolean
  parentLock: boolean
  hasParent?: boolean
  hasChildren: boolean
  mixed?: boolean
}>()
const emit = defineEmits<{ action: [key: string] }>()
const text = computed(() => props.count === 1 && ['heading', 'text', 'button'].includes(props.node.kind))
const style = computed(() => deviceStyle(props.node, props.device ?? 'desktop'))
const bold = computed(() => (style.value.weight ?? (props.node.kind === 'heading' ? 700 : 400)) >= 600)
const align = computed(() => style.value.textAlign ?? 'left')
const ai = computed(() => {
  if (props.count === 1 && ['button', 'form'].includes(props.node.kind)) return { label: 'AI 编排选区交互', action: 'quick-flow' }
  if (text.value) return { label: 'AI 改写选区', action: 'quick-writing' }
  return { label: 'AI 重设计选区', action: 'quick-redesign' }
})
const bar = ref<HTMLElement>()
const follow = ref(false)
const anchor = ref<{ left: string; top: string }>()
let frame = 0
// 跟随为可选模式。避开缩放柄，空间不足时回到底部停靠，不拦截画布指针。
function place() {
  cancelAnimationFrame(frame)
  if (!follow.value || props.count !== 1) {
    anchor.value = undefined
    return
  }
  frame = requestAnimationFrame(() => {
    const selection = props.viewport.querySelector('.yk-canvas-selected')
    if (!selection || !bar.value) return void (anchor.value = undefined)
    const viewport = props.viewport.getBoundingClientRect()
    const rect = selection.getBoundingClientRect()
    const { width, height } = bar.value.getBoundingClientRect()
    // 旋转柄距边缘 34px，短层还会向外伸出；靠近纸张顶部时它会翻转到底边。
    const gap = 54 + Math.max(0, 24 - rect.height / 2)
    const above = rect.top - viewport.top - height - gap
    const top = above > 12 ? above : rect.bottom - viewport.top + gap
    if (viewport.width < width + 40 || top < 12 || top + height > viewport.height - 12 ||
      rect.left > viewport.right || rect.right < viewport.left || rect.bottom < viewport.top || rect.top > viewport.bottom ||
      props.viewport.parentElement?.querySelector('.canvas-minimap')) return void (anchor.value = undefined)
    const left = Math.min(viewport.width - width - 14, Math.max(14, (rect.left + rect.right - width) / 2 - viewport.left))
    anchor.value = { left: 'calc(' + left + 'px + var(--rail, 0px))', top: top + 'px' }
  })
}
useEventListener(() => props.viewport, 'scroll', place, { passive: true })
useResizeObserver([bar, () => props.viewport, () => follow.value ? props.viewport.querySelector<HTMLElement>('.design-sheet') : null], place)
watch([follow, () => props.node, () => props.count, () => props.device], place, { flush: 'post' })
onBeforeUnmount(() => cancelAnimationFrame(frame))
function keys(event: KeyboardEvent) {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
  const tools = Array.from(bar.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  if (!tools.length) return
  event.preventDefault()
  event.stopPropagation()
  const i = tools.indexOf(document.activeElement as HTMLButtonElement)
  const step = event.key === 'ArrowRight' ? 1 : -1
  tools[event.key === 'Home' ? 0 : event.key === 'End' ? tools.length - 1 : (i + step + tools.length) % tools.length].focus()
}
function focusSelection() {
  const surface = props.viewport.querySelector<HTMLElement>('.yk-canvas-design')
  const selected = surface?.querySelector<HTMLElement>('.yk-canvas-selected')
  const target = selected ?? surface
  target?.focus({ preventScroll: true })
}
function run(key: string) {
  emit('action', key)
  nextTick(focusSelection)
}
</script>

<template>
  <div ref="bar" class="canvas-quick-tools" :class="{ 'quick-anchored': anchor }" :style="anchor" @keydown="keys" role="group" aria-label="画布快捷操作" @keydown.esc.prevent.stop="focusSelection">
    <template v-if="!locked">
      <Tool v-if="!node.reusable && node.kind !== 'instance'" class="quick-ai" :label="ai.label" @click="emit('action', ai.action)"><IconRobot /></Tool>
      <template v-if="text">
        <Tool label="整层加粗" :aria-pressed="bold" :disabled="node.tokenRefs?.some(r => r.field === 'weight')" @click="emit('action', 'quickBold')"><IconBold /></Tool>
        <Tool :label="align === 'center' ? '文字改为右对齐' : align === 'right' ? '文字改为左对齐' : '文字改为居中'" @click="emit('action', 'quickAlign')">
          <component :is="align === 'center' ? IconAlignCenter : align === 'right' ? IconAlignRight : IconAlignLeft" />
        </Tool>
      </template>
    </template>
    <Tool label="聚焦当前选区" @click="run('fitSelection')"><IconScan /></Tool>
    <template v-if="count === 1">
      <Tool v-if="hasParent" label="选中上一级" @click="run('ancestor')"><IconArrowUp /></Tool>
      <Tool v-if="hasChildren" label="选中首个子层" @click="run('enter')"><IconArrowDown /></Tool>
      <Tool :label="locked ? '解锁当前层' : '锁定当前层'" :disabled="parentLock" @click="run('lock')">
        <IconUnlock v-if="locked" /><IconLock v-else />
      </Tool>
    </template>
    <Tool v-else label="组合选区" :disabled="locked || mixed" @click="run('group')"><IconLayers /></Tool>
    <Tool label="复制选区副本" :disabled="locked || mixed" @click="run('duplicate')"><IconCopy /></Tool>
    <Tool label="删除选区" :disabled="locked" @click="run('remove')"><IconDelete /></Tool>
    <Tool v-if="count === 1" label="工具栏跟随选区" :aria-pressed="follow" @click="follow = !follow"><IconPushpin /></Tool>
  </div>
</template>

<style scoped>
.canvas-quick-tools {
  position: absolute;
  grid-area: 2 / 1;
  z-index: 6;
  bottom: max(14px, env(safe-area-inset-bottom));
  left: calc(14px + var(--rail, 0px));
  right: 14px;
  margin-inline: auto;
  width: fit-content;
  max-width: calc(100% - 28px - var(--rail, 0px));
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 4px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: var(--shadow);
}
.canvas-quick-tools.quick-anchored { margin: 0; right: auto; bottom: auto; }
.canvas-quick-tools .quick-ai,
.canvas-quick-tools .icon-tool[aria-pressed=true] { color: var(--accent); background: var(--wash); }
.canvas-quick-tools { justify-content: center; }
.canvas-quick-tools .icon-tool {
  flex: none;
  width: 34px;
  height: 34px;
}
.design-workarea:has(.copy-mask, .pick-mask, .pick-moving, .transform-preview, .yk-canvas-dropping) .canvas-quick-tools {
  visibility: hidden;
}
@media (min-width: 601px) and (min-height: 461px) {
  .design-workarea:has(.canvas-minimap) .canvas-quick-tools {
    right: 198px;
  }
}
</style>
