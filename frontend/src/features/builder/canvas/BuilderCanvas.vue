<script setup lang="ts">
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  reactive,
  ref,
  watch,
} from 'vue'

import type { BuilderPage } from '../core/types'
import type { TemplatePackage } from '../packages/types'
import BuilderNodeView from './BuilderNodeView.vue'

const props = defineProps<{
  page: BuilderPage
  templatePackage: TemplatePackage
  selectedNodeId: string | null
}>()

const emit = defineEmits<{ select: [nodeId: string | null] }>()

const viewport = ref<HTMLElement | null>(null)
const output = ref<HTMLElement | null>(null)
const selection = reactive({ visible: false, left: 0, top: 0, width: 0, height: 0 })
let resizeObserver: ResizeObserver | undefined
let animationFrame: number | undefined

function selectedElement(): HTMLElement | undefined {
  if (props.selectedNodeId === null || output.value === null) return undefined
  return [...output.value.querySelectorAll<HTMLElement>('[data-builder-node-id]')].find(
    (element) => element.dataset.builderNodeId === props.selectedNodeId,
  )
}

function updateSelection(): void {
  if (animationFrame !== undefined) cancelAnimationFrame(animationFrame)
  animationFrame = requestAnimationFrame(() => {
    animationFrame = undefined
    const host = viewport.value
    const target = selectedElement()
    if (host === null || target === undefined) {
      selection.visible = false
      return
    }
    const hostRect = host.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    selection.left = targetRect.left - hostRect.left + host.scrollLeft
    selection.top = targetRect.top - hostRect.top + host.scrollTop
    selection.width = targetRect.width
    selection.height = targetRect.height
    selection.visible = true
    resizeObserver?.disconnect()
    resizeObserver?.observe(host)
    resizeObserver?.observe(target)
  })
}

function handleViewportClick(event: MouseEvent): void {
  if (event.target === output.value) emit('select', null)
}

watch(
  () => props.selectedNodeId,
  () => void nextTick(updateSelection),
)

onMounted(() => {
  resizeObserver = new ResizeObserver(updateSelection)
  if (output.value !== null) resizeObserver.observe(output.value)
  window.addEventListener('resize', updateSelection)
  window.addEventListener('scroll', updateSelection, true)
  updateSelection()
})

onUpdated(() => updateSelection())

onBeforeUnmount(() => {
  if (animationFrame !== undefined) cancelAnimationFrame(animationFrame)
  resizeObserver?.disconnect()
  window.removeEventListener('resize', updateSelection)
  window.removeEventListener('scroll', updateSelection, true)
})
</script>

<template>
  <div ref="viewport" class="builder-canvas" aria-label="页面画布">
    <main
      ref="output"
      class="builder-canvas__output"
      data-builder-output
      @click="handleViewportClick"
    >
      <BuilderNodeView
        :node="page.root"
        :template-package="templatePackage"
        @select="emit('select', $event)"
      />
    </main>
    <div
      v-if="selection.visible"
      class="builder-canvas__selection"
      data-editor-chrome
      aria-hidden="true"
      :style="{
        left: `${selection.left}px`,
        top: `${selection.top}px`,
        width: `${selection.width}px`,
        height: `${selection.height}px`,
      }"
    >
      <span
        v-for="position in ['north-west', 'north-east', 'south-east', 'south-west']"
        :key="position"
        class="builder-canvas__handle"
        :class="`builder-canvas__handle--${position}`"
        data-editor-handle
      />
    </div>
  </div>
</template>

<style scoped>
.builder-canvas {
  position: relative;
  min-width: 0;
  min-height: 20rem;
  overflow: auto;
  background: var(--builder-canvas-surface, #eef1f5);
}

.builder-canvas__output {
  position: relative;
  min-width: 20rem;
  min-height: 20rem;
  margin: 1.5rem;
  color: var(--builder-output-text, #202733);
  background: var(--builder-output-surface, #fdfdfc);
}

.builder-canvas__selection {
  position: absolute;
  z-index: 2;
  box-sizing: border-box;
  border: 2px solid var(--builder-selection, #246bfd);
  pointer-events: none;
}

.builder-canvas__handle {
  position: absolute;
  width: 0.5rem;
  height: 0.5rem;
  border: 1px solid var(--builder-selection, #246bfd);
  background: var(--builder-output-surface, #fdfdfc);
}

.builder-canvas__handle--north-west {
  top: -0.3125rem;
  left: -0.3125rem;
}

.builder-canvas__handle--north-east {
  top: -0.3125rem;
  right: -0.3125rem;
}

.builder-canvas__handle--south-east {
  right: -0.3125rem;
  bottom: -0.3125rem;
}

.builder-canvas__handle--south-west {
  bottom: -0.3125rem;
  left: -0.3125rem;
}
</style>
