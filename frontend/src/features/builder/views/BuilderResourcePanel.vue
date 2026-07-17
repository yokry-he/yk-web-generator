<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NSelect } from 'naive-ui'

import BuilderComponentBrowser from '../canvas/BuilderComponentBrowser.vue'
import BuilderLayers from '../canvas/BuilderLayers.vue'
import BuilderPagesPanel from '../canvas/BuilderPagesPanel.vue'
import { findBuilderNode, type PublicBuilderCommand } from '../core/commands'
import type { BreakpointId, BuilderDocument, BuilderNode, BuilderPage } from '../core/types'
import { planDrop } from '../dnd/planner'
import type { TemplatePackage } from '../packages/types'

export type BuilderResourceKind = 'pages' | 'components' | 'layers'

const props = withDefaults(defineProps<{
  kind: BuilderResourceKind
  document: BuilderDocument
  selectedPageId: string
  selectedNodeId: string | null
  templatePackage: TemplatePackage
  createPage: (sortOrder: number) => BuilderPage
  breakpoint?: BreakpointId
}>(), { breakpoint: 'desktop' })

const emit = defineEmits<{
  dispatch: [command: PublicBuilderCommand]
  'select-page': [pageId: string]
  'select-node': [nodeId: string]
  unavailable: [message: string]
}>()

const selectedSlot = ref<string | null>(null)
const page = computed(() => props.document.pages.find((candidate) => candidate.id === props.selectedPageId) ?? props.document.pages[0])
const selectedNode = computed(() => props.selectedNodeId === null ? undefined : findBuilderNode(props.document, props.selectedNodeId))
const slotOptions = computed(() => {
  const node = selectedNode.value
  if (node === undefined) return []
  const descriptor = props.templatePackage.components.get(node.componentType, node.componentVersion)
  if (descriptor === undefined) return []
  return Object.entries(descriptor.slots)
    .filter(([slot, rule]) => {
      const count = node.children[slot]?.length
      return count !== undefined && (rule.max === undefined || count < rule.max)
    })
    .map(([slot]) => ({ label: slot, value: slot }))
})

watch([() => props.selectedNodeId, () => props.selectedPageId], () => { selectedSlot.value = null })
watch(slotOptions, (options) => {
  if (selectedSlot.value !== null && !options.some((option) => option.value === selectedSlot.value)) selectedSlot.value = null
})

interface LayerLocation {
  node: BuilderNode
  parent?: BuilderNode
  slot?: string
  index?: number
}

function locateLayerNode(root: BuilderNode, nodeId: string): LayerLocation | undefined {
  const pending: LayerLocation[] = [{ node: root }]
  while (pending.length > 0) {
    const current = pending.pop()!
    if (current.node.id === nodeId) return current
    for (const [slot, children] of Object.entries(current.node.children)) {
      for (let index = children.length - 1; index >= 0; index -= 1) {
        pending.push({ node: children[index]!, parent: current.node, slot, index })
      }
    }
  }
  return undefined
}

function layerMoveOperation(nodeId: string, action: string) {
  const currentPage = page.value
  if (currentPage === undefined) return undefined
  const active = locateLayerNode(currentPage.root, nodeId)
  if (active?.parent === undefined || active.slot === undefined || active.index === undefined) return undefined
  const siblings = active.parent.children[active.slot]!
  if (action === 'move-up' && active.index > 0) {
    return { activeNodeId: nodeId, targetNodeId: siblings[active.index - 1]!.id, targetSlot: null, placement: 'before' as const }
  }
  if (action === 'move-down' && active.index + 1 < siblings.length) {
    return { activeNodeId: nodeId, targetNodeId: siblings[active.index + 1]!.id, targetSlot: null, placement: 'after' as const }
  }
  if (action === 'move-inside' && active.index > 0) {
    return { activeNodeId: nodeId, targetNodeId: siblings[active.index - 1]!.id, targetSlot: null, placement: 'inside' as const }
  }
  if (action === 'move-outside') {
    const parent = locateLayerNode(currentPage.root, active.parent.id)
    if (parent?.parent !== undefined) {
      return { activeNodeId: nodeId, targetNodeId: active.parent.id, targetSlot: null, placement: 'after' as const }
    }
  }
  return undefined
}

function handleLayerAction(nodeId: string, action: string): void {
  if (action === 'remove') {
    emit('dispatch', { type: 'RemoveNode', nodeId })
    return
  }
  if (action === 'duplicate') {
    emit('unavailable', '复制操作暂不可用。')
    return
  }
  const operation = layerMoveOperation(nodeId, action)
  if (operation === undefined) {
    emit('unavailable', '当前组件无法向该方向移动。')
    return
  }
  try {
    emit('dispatch', planDrop(
      props.document,
      props.templatePackage.components,
      props.breakpoint,
      operation,
    ) as PublicBuilderCommand)
  } catch {
    emit('unavailable', '当前组件无法移动到目标位置。')
  }
}
</script>

<template>
  <aside id="builder-resource-panel" class="builder-resource-panel" :aria-label="`${kind}资源面板`">
    <BuilderPagesPanel
      v-if="kind === 'pages'"
      :document="document"
      :registry="templatePackage.components"
      :selected-page-id="selectedPageId"
      :create-page="createPage"
      @dispatch="emit('dispatch', $event)"
      @select="emit('select-page', $event)"
    />
    <template v-else-if="kind === 'components'">
      <label class="builder-resource-panel__label" for="builder-insertion-slot">插入到所选容器的插槽</label>
      <NSelect
        id="builder-insertion-slot"
        v-model:value="selectedSlot"
        :options="slotOptions"
        :disabled="slotOptions.length === 0"
        placeholder="选择插槽"
        aria-label="插入目标插槽"
      />
      <p v-if="selectedNode === undefined || slotOptions.length === 0" class="builder-resource-panel__empty" role="status">
        请选择具有可用插槽的容器。
      </p>
      <p v-else-if="selectedSlot === null" class="builder-resource-panel__empty" role="status">
        选择目标插槽后可以插入组件。
      </p>
      <BuilderComponentBrowser
        v-else
        :document="document"
        :template-package="templatePackage"
        :parent-id="selectedNode!.id"
        :slot="selectedSlot"
        :index="selectedNode!.children[selectedSlot]!.length"
        @dispatch="emit('dispatch', $event)"
      />
    </template>
    <BuilderLayers
      v-else-if="page"
      :page="page"
      :selected-node-id="selectedNodeId"
      @select="emit('select-node', $event)"
      @action="handleLayerAction"
    />
  </aside>
</template>
