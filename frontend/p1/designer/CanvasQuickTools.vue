<script setup lang="ts">
import { nextTick } from 'vue'
import { IconArrowUp, IconArrowDown, IconCopy, IconDelete, IconLock, IconUnlock, IconLayers, IconScan } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'

const props = defineProps<{
  viewport: HTMLElement
  count: number
  locked: boolean
  parentLock: boolean
  hasParent?: boolean
  hasChildren: boolean
  mixed?: boolean
}>()
const emit = defineEmits<{ action: [key: string] }>()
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
  <div class="canvas-quick-tools" role="group" aria-label="画布快捷操作" @keydown.esc.prevent.stop="focusSelection">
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
