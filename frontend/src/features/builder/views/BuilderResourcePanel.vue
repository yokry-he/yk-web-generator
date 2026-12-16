<script setup lang="ts">
import { computed, ref, toRaw, watch } from 'vue'
import { NButton, NSelect } from 'naive-ui'

import BuilderComponentBrowser from '../canvas/BuilderComponentBrowser.vue'
import BusinessDataPanel from '../business/BusinessDataPanel.vue'
import ProjectComponentsPanel from '../project/ProjectComponentsPanel.vue'
import { builderT } from '../builderI18n'
import BuilderLayers from '../canvas/BuilderLayers.vue'
import BuilderPagesPanel from '../canvas/BuilderPagesPanel.vue'
import {
  planBuilderLayerAction,
  type BuilderLayerAction,
  type BuilderLayerActionPlan,
} from '../canvas/layerActions'
import { type PublicBuilderCommand } from '../core/commands'
import type { BreakpointId, BuilderDocument, BuilderJsonValue, BuilderNode, BuilderPage } from '../core/types'
import { capabilityFor } from '../session/capabilities'
import type { TemplatePackage } from '../packages/types'

export type BuilderResourceKind = 'pages' | 'components' | 'layers' | 'assets' | 'data' | 'themes' | 'history'

const props = withDefaults(defineProps<{
  kind: BuilderResourceKind
  document: BuilderDocument
  selectedPageId: string
  selectedNodeId: string | null
  templatePackage: TemplatePackage
  createPage: (sortOrder: number, mode: 'blank' | 'copy') => BuilderPage
  breakpoint?: BreakpointId
  canUndo?: boolean
  canRedo?: boolean
}>(), { breakpoint: 'desktop' })

const emit = defineEmits<{
  dispatch: [command: PublicBuilderCommand]
  'select-page': [pageId: string]
  'select-node': [nodeId: string]
  inspect: [pageId: string, nodeId: string]
  unavailable: [message: string]
  undo: []
  redo: []
}>()

const chosenTarget = ref("")
const page = computed(() => props.document.pages.find((candidate) => candidate.id === props.selectedPageId) ?? props.document.pages[0])
const documentAssetIds = computed(() => new Set(props.document.assetIds))
const dataSourceEntries = computed(() => Object.keys(props.document.dataSources).sort().map((id) => ({
  id,
  kind: Array.isArray(props.document.dataSources[id]) ? 'list' : typeof props.document.dataSources[id],
})))
type Usage = { pageId: string; nodeId: string; label: string }
const references = computed(() => {
  const assets = new Map<string, Usage[]>()
  const sources = new Map<string, Usage[]>()
  const knownPaths = new Set(props.templatePackage.catalog.assets.map(asset => asset.path))
  function collectPaths(value: BuilderJsonValue, paths: Set<string>) {
    if (typeof value === 'string') {
      if (value.startsWith('/') && knownPaths.has(value)) paths.add(value)
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(child => collectPaths(child, paths))
    }
  }
  function visit(node: BuilderNode, page: BuilderPage) {
    const title = props.templatePackage.editorComponents.get(node.componentType)?.displayName ?? node.componentType
    const usage = { pageId: page.id, nodeId: node.id, label: page.title + ' · ' + title }
    const paths = new Set<string>()
    collectPaths(node.props, paths)
    for (const path of paths) assets.set(path, [...(assets.get(path) ?? []), usage])
    for (const id of new Set(Object.values(node.bindings).map(binding => binding.sourceId))) {
      sources.set(id, [...(sources.get(id) ?? []), usage])
    }
    Object.values(node.children).forEach(children => children.forEach(child => visit(child, page)))
  }
  props.document.pages.forEach(page => visit(page.root, page))
  return {assets,sources}
})
// Find insertion targets from the actual page tree and the package's placement rules.
const targets = computed(() => {
  if (!page.value) return [];
  const result: Array<{node: BuilderNode; slot: string; value: string; label: string; containsSelection: boolean; content: boolean}> = [];
  function visit(node: BuilderNode): boolean {
    let containsSelection = node.id === props.selectedNodeId;
    for (const children of Object.values(node.children)) {
      for (const child of children) if (visit(child)) containsSelection = true;
    }
    const descriptor = toRaw(props.templatePackage.components).get(node.componentType, node.componentVersion);
    if (!descriptor || node.editor.locked) return containsSelection;
    for (const [slot, rule] of Object.entries(descriptor.slots)) {
      const items = node.children[slot];
      if (!items || (rule.max !== undefined && items.length >= rule.max)) continue;
      const compatible = [...props.templatePackage.editorComponents.values()].filter(item =>
        rule.accepts.includes(item.type) && item.allowedParents.includes(node.componentType));
      if (!compatible.length) continue;
      const name = [...props.templatePackage.editorComponents.values()].find(item =>
        item.type === node.componentType && item.version === node.componentVersion)?.displayName ?? node.componentType;
      const label = slot === 'default' ? name : name + ' / ' + slot;
      result.push({ node, slot, value: JSON.stringify([node.id, slot]), label,
        containsSelection, content: compatible.some(item => item.category !== 'layout') });
    }
    return containsSelection;
  }
  visit(page.value.root);
  return result;
});
const target = computed(() => targets.value.find(item => item.value === chosenTarget.value)
  ?? targets.value.find(item => item.containsSelection)
  ?? targets.value.find(item => item.content)
  ?? targets.value[0]);
const targetOptions = computed(() => targets.value.map((item, index) => ({
  label: targets.value.some((other, i) => i !== index && other.label === item.label) ? item.label + ' · ' + (index + 1) : item.label,
  value: item.value,
})));
watch([() => props.selectedNodeId, () => props.selectedPageId], () => { chosenTarget.value = ''; });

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
      <ProjectComponentsPanel
        v-if="templatePackage.editorComponents.has('project.instance')"
        :document="document" :template-package="templatePackage" :selected-node-id="selectedNodeId"
        :can-author="capabilityFor(breakpoint).layout === true"
        :target-parent-id="target?.node.id" :target-slot="target?.slot" :target-index="target?.node.children[target.slot]?.length"
        @dispatch="emit('dispatch', $event)" @select-node="emit('select-node', $event)"
      />
      <label v-if="target" class="builder-resource-panel__label" for="builder-insertion-slot">{{ builderT('studio.insertInto') }}</label>
      <NSelect v-if="target" id="builder-insertion-slot" :value="target.value" :options="targetOptions"
        :aria-label="builderT('studio.insertInto')" @update:value="chosenTarget = $event" />
      <p v-if="!target" class="builder-resource-panel__empty" role="status">{{ builderT('builder.resource.selectContainer') }}</p>
      <BuilderComponentBrowser v-else
        :document="document" :template-package="templatePackage"
        :parent-id="target.node.id" :slot="target.slot" :index="target.node.children[target.slot].length"
        @dispatch="emit('dispatch', $event)"
      />
    </template>
    <template v-else-if="kind === 'assets'">
      <h2 class="builder-resource-panel__title">{{ builderT('builder.panels.assets') }}</h2>
      <ul v-if="templatePackage.catalog.assets.length > 0" class="builder-resource-panel__list">
        <li v-for="asset in templatePackage.catalog.assets" :key="asset.id" class="builder-resource-panel__item">
          <img v-if="asset.path.startsWith('/personal-site/v1/assets/')" class="builder-resource-panel__thumbnail" :src="asset.path" alt="" loading="lazy" />
          <strong class="builder-resource-panel__item-name">{{ asset.id }}</strong>
          <button v-for="usage in references.assets.get(asset.path) ?? []" :key="usage.nodeId" type="button" class="builder-resource-panel__usage" @click="emit('inspect', usage.pageId, usage.nodeId)">{{ usage.label }}</button>
          <span class="builder-resource-panel__item-meta">{{ documentAssetIds.has(asset.id) ? builderT('builder.resource.assetReferenced') : builderT('builder.resource.packageAsset') }}</span>
        </li>
      </ul>
      <p v-else class="builder-resource-panel__empty" role="status">{{ builderT('builder.resource.noAssets') }}</p>
      <p class="builder-resource-panel__empty" role="status">{{ builderT('studio.mediaHelp') }}</p>
    </template>
    <template v-else-if="kind === 'data'">
      <h2 class="builder-resource-panel__title">{{ builderT('builder.panels.data') }}</h2>
      <BusinessDataPanel v-if="page && templatePackage.editorComponents.has('project.instance')" :key="document.id"
        :document="document" :page="page" :selected-node-id="selectedNodeId" :template-package="templatePackage"
        :create-page="createPage" :can-create="capabilityFor(breakpoint).layout === true" @select-page="emit('select-page', $event)"
        @dispatch="emit('dispatch', $event)" @select-node="emit('select-node', $event)" />
      <dl v-if="dataSourceEntries.length > 0" class="builder-resource-panel__list">
        <div v-for="source in dataSourceEntries" :key="source.id" class="builder-resource-panel__item">
          <dt class="builder-resource-panel__item-name">{{ source.id }}</dt>
          <dd class="builder-resource-panel__item-meta">{{ source.kind }}</dd>
          <dd v-for="usage in references.sources.get(source.id) ?? []" :key="usage.nodeId"><button class="builder-resource-panel__usage" type="button" @click="emit('inspect',usage.pageId,usage.nodeId)">{{ usage.label }}</button></dd>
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
.builder-resource-panel__thumbnail { width: 100%; height: 5.5rem; object-fit: cover; border-radius: .35rem; }
.builder-resource-panel__usage { padding: .25rem 0; border: 0; background: transparent; color: var(--builder-selection); text-align: left; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
</style>
