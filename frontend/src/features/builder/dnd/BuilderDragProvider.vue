<script setup lang="ts">
import { DragDropProvider, type DragEndEvent } from '@dnd-kit/vue'
import { defineComponent, h } from 'vue'

import type { BuilderDropOperation } from './types'

const emit = defineEmits<{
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

function handleDragEnd(event: DragEndEvent): void {
  const operation = parseOperation(event)
  if (operation !== null) emit('drop', operation)
}
</script>

<template>
  <BuilderDndBoundary @drag-end="handleDragEnd">
    <slot />
  </BuilderDndBoundary>
</template>
