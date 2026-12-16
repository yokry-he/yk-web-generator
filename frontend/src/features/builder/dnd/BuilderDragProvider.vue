<script setup lang="ts">
import { DragDropProvider, useDraggable, useDroppable, type DragStartEvent, type DragEndEvent } from '@dnd-kit/vue'
import { defineComponent, h, provide, ref } from 'vue'

import type { BuilderDropOperation } from './types'

import { builderT } from '../builderI18n'
import { paletteKey, type PaletteDrop } from './palette'

const PaletteSource = defineComponent({
  props: {
    componentType: { type: String, required: true },
    label: { type: String, required: true },
  },
  setup(props) {
    const element = ref<HTMLElement | null>(null)
    useDraggable({
      id: () => 'palette-' + props.componentType,
      element,
      handle: element,
      data: () => ({ paletteType: props.componentType }),
    })
    return () => h('span', {
      ref: element,
      class: 'builder-palette-grip',
      'data-palette-source': props.componentType,
      'aria-label': props.label,
    }, '⠿')
  },
})

const PaletteTarget = defineComponent({
  props: {
    parentId: { type: String, required: true },
    slotName: { type: String, required: true },
    beforeId: String,
  },
  setup(props) {
    const element = ref<HTMLElement | null>(null)
    const { isDropTarget } = useDroppable({
      id: () => JSON.stringify([props.parentId, props.slotName, props.beforeId]),
      element,
      data: () => ({ paletteParent: props.parentId, paletteSlot: props.slotName, beforeId: props.beforeId }),
    })
    return () => h('div', {
      ref: element,
      class: ['builder-palette-target', { 'builder-palette-target--over': isDropTarget.value }],
      'data-palette-target': props.parentId,
      'data-before-node': props.beforeId,
    }, builderT('builder.components.dropHere'))
  },
})

const active = ref<string | null>(null)
provide(paletteKey, { active, source: PaletteSource, target: PaletteTarget })

const emit = defineEmits<{
  insert: [drop: PaletteDrop]
  drop: [operation: BuilderDropOperation]
}>()

defineOptions({ inheritAttrs: false })

const BuilderDndBoundary = defineComponent({
  name: 'BuilderDndBoundary',
  inheritAttrs: false,
  setup(_props, { attrs, slots }) {
    return () => h(DragDropProvider, attrs, slots)
  },
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function parseOperation(event: DragEndEvent): BuilderDropOperation | null {
  if (event.canceled) return null

  const sourceData: unknown = event.operation.source?.data
  const targetData: unknown = event.operation.target?.data
  if (!isRecord(sourceData) || !isRecord(targetData)) return null

  const dragData = sourceData.builderDrag
  const dropData = targetData.builderDrop
  if (!isRecord(dragData) || !isRecord(dropData)) return null

  const activeNodeId = dragData.nodeId
  const targetNodeId = dropData.nodeId
  const targetSlot = dropData.slot
  const placement = dropData.placement
  if (
    !isNonEmptyString(activeNodeId) ||
    !isNonEmptyString(targetNodeId) ||
    (placement !== 'before' &&
      placement !== 'inside' &&
      placement !== 'after') ||
    (targetSlot !== null && !isNonEmptyString(targetSlot)) ||
    (placement === 'inside' && !isNonEmptyString(targetSlot))
  ) {
    return null
  }

  return {
    activeNodeId,
    targetNodeId,
    targetSlot,
    placement,
  }
}

function handleDragStart(event: DragStartEvent): void {
  const type = event.operation.source?.data?.paletteType
  active.value = isNonEmptyString(type) ? type : null
}

function handleDragEnd(event: DragEndEvent): void {
  const type = active.value
  active.value = null
  if (type) {
    const target = event.operation.target?.data
    if (!event.canceled && isNonEmptyString(target?.paletteParent) && isNonEmptyString(target?.paletteSlot)) {
      emit('insert', {
        type, parentId: target.paletteParent, slot: target.paletteSlot,
        beforeId: isNonEmptyString(target.beforeId) ? target.beforeId : undefined,
      })
    }
    return
  }
  const operation = parseOperation(event)
  if (operation !== null) emit('drop', operation)
}
</script>

<template>
  <BuilderDndBoundary @drag-start="handleDragStart" @drag-end="handleDragEnd">
    <slot />
  </BuilderDndBoundary>
</template>

<style>
.builder-palette-grip {
  display: grid;
  place-items: center;
  min-width: 1.75rem;
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.builder-palette-target {
  display: grid;
  place-items: center;
  min-height: 2.5rem;
  border: 1px dashed #347552;
  border-radius: .35rem;
  background: #edf8ef;
  color: #204b33;
  font: 500 .85rem/1.4 system-ui, sans-serif;
}

.builder-palette-target--over {
  outline: 2px solid #23623e;
  background: #c9ead1;
}
</style>
