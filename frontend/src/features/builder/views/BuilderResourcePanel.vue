<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NSelect } from 'naive-ui'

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

export type BuilderResourceKind = 'pages' | 'components' | 'layers' | 'assets' | 'data' | 'themes' | 'history'

const props = withDefaults(defineProps<{
  kind: BuilderResourceKind
  document: BuilderDocument
  selectedPageId: string
  selectedNodeId: string | null
  templatePackage: TemplatePackage
  createPage: (sortOrder: number) => BuilderPage
  breakpoint?: BreakpointId
  canUndo?: boolean
  canRedo?: boolean
}>(), { breakpoint: 'desktop' })

const emit = defineEmits<{
  dispatch: [command: PublicBuilderCommand]
  'select-page': [pageId: string]
  'select-node': [nodeId: string]
  unavailable: [message: string]
  undo: []
  redo: []
}>()

const selectedSlot = ref<string | null>(null)
const page = computed(() => props.document.pages.find((candidate) => candidate.id === props.selectedPageId) ?? props.document.pages[0])
const documentAssetIds = computed(() => new Set(props.document.assetIds))
const dataSourceEntries = computed(() => Object.keys(props.document.dataSources).sort().map((id) => ({
  id,
  kind: Array.isArray(props.document.dataSources[id]) ? 'list' : typeof props.document.dataSources[id],
})))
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
    <template v-else-if="kind === 'assets'">
      <h2 class="builder-resource-panel__title">{{ builderT('builder.panels.assets') }}</h2>
      <ul v-if="templatePackage.catalog.assets.length > 0" class="builder-resource-panel__list">
        <li v-for="asset in templatePackage.catalog.assets" :key="asset.id" class="builder-resource-panel__item">
          <strong class="builder-resource-panel__item-name">{{ asset.id }}</strong>
          <span class="builder-resource-panel__item-meta">{{ asset.path }}</span>
          <span class="builder-resource-panel__item-meta">{{ documentAssetIds.has(asset.id) ? builderT('builder.resource.assetReferenced') : builderT('builder.resource.packageAsset') }}</span>
        </li>
      </ul>
      <p v-else class="builder-resource-panel__empty" role="status">{{ builderT('builder.resource.noAssets') }}</p>
      <p class="builder-resource-panel__empty" role="status">{{ builderT('builder.resource.uploadLater') }}</p>
    </template>
    <template v-else-if="kind === 'data'">
      <h2 class="builder-resource-panel__title">{{ builderT('builder.panels.data') }}</h2>
      <dl v-if="dataSourceEntries.length > 0" class="builder-resource-panel__list">
        <div v-for="source in dataSourceEntries" :key="source.id" class="builder-resource-panel__item">
          <dt class="builder-resource-panel__item-name">{{ source.id }}</dt>
          <dd class="builder-resource-panel__item-meta">{{ source.kind }}</dd>
        </div>
      </dl>
      <p v-else class="builder-resource-panel__empty" role="status">{{ builderT('builder.resource.noData') }}</p>
    </template>
    <fieldset v-else-if="kind === 'themes'" class="builder-resource-panel__themes">
      <legend class="builder-resource-panel__title">{{ builderT('builder.panels.themes') }}</legend>
      <button
        v-for="theme in templatePackage.catalog.themes"
        :key="theme.id"
        type="button"
        class="builder-resource-panel__theme"
        :aria-pressed="document.globalSettings.defaultThemeId === theme.id"
        @click="emit('dispatch', { type: 'ApplyTheme', themeId: theme.id })"
      >
        <span class="builder-resource-panel__theme-name">{{ theme.name }}</span>
        <span class="builder-resource-panel__item-meta">{{ theme.mode }}</span>
      </button>
    </fieldset>
    <section v-else-if="kind === 'history'">
      <h2 class="builder-resource-panel__title">{{ builderT('builder.panels.history') }}</h2>
      <div class="builder-resource-panel__history-actions">
        <NButton :disabled="!canUndo" @click="emit('undo')">{{ builderT('builder.history.undo') }}</NButton>
        <NButton :disabled="!canRedo" @click="emit('redo')">{{ builderT('builder.history.redo') }}</NButton>
      </div>
      <p class="builder-resource-panel__empty" role="status">{{ builderT('builder.history.localOnly') }}</p>
    </section>
    <BuilderLayers
      v-else-if="kind === 'layers' && page"
      :page="page"
      :selected-node-id="selectedNodeId"
      :action-disabled="layerActionDisabled"
      :perform-action="performLayerAction"
      @select="emit('select-node', $event)"
    />
  </aside>
</template>

<style scoped>
.builder-resource-panel__title { margin: 0 0 0.75rem; font-size: 1rem; }
.builder-resource-panel__list { display: grid; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
.builder-resource-panel__item { display: grid; gap: 0.25rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--builder-muted-border, #b8c0cc); border-radius: 0.5rem; }
.builder-resource-panel__item-name, .builder-resource-panel__item-meta { overflow-wrap: anywhere; }
.builder-resource-panel__item-meta { margin: 0; color: var(--builder-muted-text, #4c5667); font-size: 0.8rem; }
.builder-resource-panel__themes { display: grid; gap: 0.5rem; min-width: 0; margin: 0; padding: 0; border: 0; }
.builder-resource-panel__theme { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; min-height: 2.75rem; padding: 0.75rem; border: 1px solid var(--builder-muted-border, #b8c0cc); border-radius: 0.5rem; color: inherit; background: var(--builder-output-surface, #fff); text-align: left; }
.builder-resource-panel__theme[aria-pressed='true'] { border-color: var(--builder-selection, #246bfd); box-shadow: 0 0 0 2px color-mix(in srgb, var(--builder-selection, #246bfd) 22%, transparent); }
.builder-resource-panel__theme:focus-visible { outline: 3px solid var(--builder-selection, #246bfd); outline-offset: 2px; }
.builder-resource-panel__theme-name { font-weight: 650; overflow-wrap: anywhere; }
</style>
