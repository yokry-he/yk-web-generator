<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NSelect } from 'naive-ui'

import BuilderComponentBrowser from '../canvas/BuilderComponentBrowser.vue'
import { builderT } from '../builderI18n'
import BuilderLayers from '../canvas/BuilderLayers.vue'
import BuilderPagesPanel from '../canvas/BuilderPagesPanel.vue'
import {
  planBuilderLayerAction,
  type BuilderLayerAction,
  type BuilderLayerActionPlan,
} from '../canvas/layerActions'
import { findBuilderNode, type PublicBuilderCommand } from '../core/commands'
import type { BreakpointId, BuilderDocument, BuilderPage } from '../core/types'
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

function layerActionPlan(nodeId: string, action: BuilderLayerAction, allocateIds = false) {
  return planBuilderLayerAction(
    props.document,
    props.templatePackage.components,
    props.breakpoint,
    nodeId,
    action,
    allocateIds,
  )
}

function layerActionDisabled(nodeId: string, action: BuilderLayerAction): boolean {
  return layerActionPlan(nodeId, action) === undefined
}

function performLayerAction(nodeId: string, action: BuilderLayerAction): BuilderLayerActionPlan | undefined {
  const plan = layerActionPlan(nodeId, action, action === 'duplicate')
  if (plan === undefined) return undefined
  emit('dispatch', plan.command)
  return plan
}
</script>

<template>
  <aside id="builder-resource-panel" class="builder-resource-panel" :aria-label="builderT('builder.resource.label', { kind: builderT(`builder.panels.${kind}`) })">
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
      <label class="builder-resource-panel__label" for="builder-insertion-slot">{{ builderT('builder.resource.slotLabel') }}</label>
      <NSelect
        id="builder-insertion-slot"
        v-model:value="selectedSlot"
        :options="slotOptions"
        :disabled="slotOptions.length === 0"
        :placeholder="builderT('builder.resource.slotPlaceholder')"
        :aria-label="builderT('builder.resource.slotAria')"
      />
      <p v-if="selectedNode === undefined || slotOptions.length === 0" class="builder-resource-panel__empty" role="status">
        {{ builderT('builder.resource.selectContainer') }}
      </p>
      <p v-else-if="selectedSlot === null" class="builder-resource-panel__empty" role="status">
        {{ builderT('builder.resource.selectSlot') }}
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
      :action-disabled="layerActionDisabled"
      :perform-action="performLayerAction"
      @select="emit('select-node', $event)"
    />
  </aside>
</template>
