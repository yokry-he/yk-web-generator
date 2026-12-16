<script setup lang="ts">
import {
  computed,
  inject,
  markRaw,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  reactive,
  ref,
  toRaw,
  watch,
} from 'vue'

import type { BreakpointId, BuilderDocument, BuilderNode, BuilderPage } from '../core/types'
import { businessQueryIDs } from '../core/businessRepeat'
import { businessPreviewKey } from '../business/previewContext'
import { expandProjectPage } from '../core/projectComponents'
import { boundPage } from './boundPage'
import { builderT } from '../builderI18n'
import type { TemplatePackage } from '../packages/types'
import BuilderNodeView from './BuilderNodeView.vue'

const props = withDefaults(defineProps<{
  documentId?: string
  breakpoint?: BreakpointId
  dataSources?: BuilderDocument['dataSources']
  projectComponents?: BuilderDocument['projectComponents']
  page: BuilderPage
  templatePackage: TemplatePackage
  selectedNodeId: string | null
  scale?: number
  interactive?: boolean
  themeId?: string
  visitorThemeSwitcher?: boolean
  navigationMode?: 'native' | 'host'
}>(), {
  breakpoint: 'desktop',
  scale: 1,
  interactive: true,
  themeId: '',
  visitorThemeSwitcher: false,
  navigationMode: 'native',
})

const emit = defineEmits<{
  select: [nodeId: string | null]
  'apply-theme': [themeId: string]
  navigate: [route: string]
}>()

// These limits keep editor DOM and Vue component depth bounded while leaving
// ample room for ordinary personal-site documents.
const MAX_RENDERED_NODES = 1000
const MAX_RENDER_DEPTH = 64

interface RenderPlan {
  allowedNodeIds: Set<string>
  truncatedSlots: Map<string, Set<string>>
}

function markTruncated(
  truncatedSlots: Map<string, Set<string>>,
  parentId: string,
  slot: string,
): void {
  const slots = truncatedSlots.get(parentId) ?? new Set<string>()
  slots.add(slot)
  truncatedSlots.set(parentId, slots)
}

function createRenderPlan(root: BuilderNode): RenderPlan {
  const allowedNodeIds = new Set<string>()
  const truncatedSlots = new Map<string, Set<string>>()
  const pending: Array<{
    node: BuilderNode
    depth: number
    parentId?: string
    slot?: string
  }> = [{ node: root, depth: 0 }]
  while (pending.length > 0) {
    const item = pending.pop()!
    if (
      item.depth > MAX_RENDER_DEPTH ||
      allowedNodeIds.size >= MAX_RENDERED_NODES
    ) {
      if (item.parentId !== undefined && item.slot !== undefined) {
        markTruncated(truncatedSlots, item.parentId, item.slot)
      }
      continue
    }
    if (allowedNodeIds.has(item.node.id)) continue
    allowedNodeIds.add(item.node.id)
    const slots = Object.entries(item.node.children)
    for (let slotIndex = slots.length - 1; slotIndex >= 0; slotIndex -= 1) {
      const [slot, children] = slots[slotIndex]!
      for (let index = children.length - 1; index >= 0; index -= 1) {
        pending.push({
          node: children[index]!,
          depth: item.depth + 1,
          parentId: item.node.id,
          slot,
        })
      }
    }
  }
  return markRaw({ allowedNodeIds, truncatedSlots })
}

const preview = inject(businessPreviewKey, null)
const queryIDs = computed(() => preview && props.documentId ? businessQueryIDs(props.page) : [])
watch([queryIDs, () => props.documentId], ([ids]) => {
  for (const id of ids) void preview?.load(id)
}, { immediate: true })
const queryStates = computed(() => queryIDs.value.map(id => ({ id, state: preview?.states.get(id) })))
const projection = computed(() => {
  if (!queryIDs.value.length) return { ...expandProjectPage(props.page, props.projectComponents), failed: false }
  const rows = Object.fromEntries(queryStates.value.map(({id,state}) => [id, state?.status === 'ready' ? state.rows : []]))
  const registry = toRaw(props.templatePackage.components)
  try {
    return { ...expandProjectPage(props.page, props.projectComponents, rows, registry), failed: false }
  } catch {
    const emptyRows = Object.fromEntries(queryIDs.value.map(id => [id, []]))
    return { ...expandProjectPage(props.page, props.projectComponents, emptyRows, registry), failed: true }
  }
})
const outputPage = computed(() => props.dataSources ? boundPage(projection.value.page, props.dataSources) : projection.value.page)
const renderPlan = computed(() => ({
  ...createRenderPlan(outputPage.value.root), owners: projection.value.owners, definitions: props.projectComponents,
}))

const viewport = ref<HTMLElement | null>(null)
const output = ref<HTMLElement | null>(null)
const selection = reactive({ visible: false, left: 0, top: 0, width: 0, height: 0 })
const measurementScale = computed(() =>
  Number.isFinite(props.scale) && props.scale > 0 ? props.scale : 1,
)
let resizeObserver: ResizeObserver | undefined
let mutationObserver: MutationObserver | undefined
let animationFrame: number | undefined
let observedTarget: HTMLElement | undefined
let themePreference: ReturnType<TemplatePackage['runtime']['themes']['createPreference']> | undefined
let themeApplication: ReturnType<TemplatePackage['runtime']['themes']['apply']> | undefined
const selectedThemePreference = ref('')
const themeOptions = computed(() => [
  { id: 'follow-system', name: builderT('builder.theme.followSystem') },
  ...props.templatePackage.catalog.themes.map((theme) => ({ id: theme.id, name: theme.name })),
])

function safeVisitorStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  try { return window.localStorage } catch {
    const values = new Map<string, string>()
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value) },
    }
  }
}

function mountThemePreference(): void {
  themePreference?.dispose()
  themePreference = undefined
  themeApplication?.dispose()
  themeApplication = undefined
  const root = output.value
  if (root === null) return
  const projectThemeId = props.themeId || props.templatePackage.themeIds[0]!
  if (!props.visitorThemeSwitcher) {
    themeApplication = props.templatePackage.runtime.themes.apply(root, projectThemeId)
    selectedThemePreference.value = projectThemeId
    return
  }
	let systemColorScheme: MediaQueryList | undefined
	try { systemColorScheme = window.matchMedia?.('(prefers-color-scheme: dark)') } catch { systemColorScheme = undefined }
  themePreference = props.templatePackage.runtime.themes.createPreference({
    root,
    storage: safeVisitorStorage(),
    projectThemeId,
    systemDark: systemColorScheme?.matches ?? false,
    systemColorScheme,
  })
  selectedThemePreference.value = themePreference.preference
}

function applyThemePreference(value: string): void {
  themePreference?.select(value)
  selectedThemePreference.value = value
  if (value !== 'follow-system') emit('apply-theme', value)
}

function selectTheme(event: Event): void {
  applyThemePreference((event.currentTarget as HTMLSelectElement).value)
}

function handleThemeKeydown(event: KeyboardEvent): void {
  const supported = ['Home', 'End', 'ArrowUp', 'ArrowDown']
  if (!supported.includes(event.key)) return
  event.preventDefault()
  const options = themeOptions.value
  const current = Math.max(0, options.findIndex((theme) => theme.id === selectedThemePreference.value))
  const next = event.key === 'Home'
    ? 0
    : event.key === 'End'
      ? options.length - 1
      : event.key === 'ArrowUp'
        ? Math.max(0, current - 1)
        : Math.min(options.length - 1, current + 1)
  applyThemePreference(options[next]!.id)
}

function selectedElement(): HTMLElement | undefined {
  if (props.selectedNodeId === null || output.value === null) return undefined
  return [...output.value.querySelectorAll<HTMLElement>('[data-builder-node-id]')].find(
    (element) => element.dataset.builderNodeId === props.selectedNodeId
      || projection.value.owners.get(element.dataset.builderNodeId ?? '') === props.selectedNodeId,
  )
}

function observeSelectedTarget(target: HTMLElement | undefined): void {
  if (target === observedTarget) return
  if (observedTarget !== undefined) resizeObserver?.unobserve(observedTarget)
  observedTarget = target
  if (observedTarget !== undefined) resizeObserver?.observe(observedTarget)
}

function measureSelection(): void {
  animationFrame = undefined
  const host = viewport.value
  const target = selectedElement()
  observeSelectedTarget(target)
  if (host === null || target === undefined) {
    selection.visible = false
    return
  }
  const hostRect = host.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const scale = measurementScale.value
  selection.left = (targetRect.left - hostRect.left) / scale + host.scrollLeft
  selection.top = (targetRect.top - hostRect.top) / scale + host.scrollTop
  selection.width = targetRect.width / scale
  selection.height = targetRect.height / scale
  selection.visible = true
}

function scheduleSelectionUpdate(): void {
  if (animationFrame !== undefined) return
  animationFrame = requestAnimationFrame(() => {
    measureSelection()
  })
}

function handleViewportClick(event: MouseEvent): void {
  if (props.interactive && event.target === output.value) emit('select', null)
}

watch(
  () => props.selectedNodeId,
  () => void nextTick(scheduleSelectionUpdate),
)

onMounted(() => {
  resizeObserver = new ResizeObserver(scheduleSelectionUpdate)
  if (viewport.value !== null) resizeObserver.observe(viewport.value)
  if (output.value !== null) resizeObserver.observe(output.value)
  mutationObserver = new MutationObserver(scheduleSelectionUpdate)
  if (output.value !== null) {
    mutationObserver.observe(output.value, { childList: true, subtree: true })
  }
  window.addEventListener('resize', scheduleSelectionUpdate)
  window.addEventListener('scroll', scheduleSelectionUpdate, true)
  scheduleSelectionUpdate()
  mountThemePreference()
})

watch(
  [() => props.themeId, () => props.visitorThemeSwitcher, () => props.templatePackage.runtime.themes],
  () => void nextTick(mountThemePreference),
)

onUpdated(() => scheduleSelectionUpdate())

onBeforeUnmount(() => {
  if (animationFrame !== undefined) cancelAnimationFrame(animationFrame)
  resizeObserver?.disconnect()
  mutationObserver?.disconnect()
  observedTarget = undefined
  window.removeEventListener('resize', scheduleSelectionUpdate)
  window.removeEventListener('scroll', scheduleSelectionUpdate, true)
  themePreference?.dispose()
  themePreference = undefined
  themeApplication?.dispose()
  themeApplication = undefined
})
</script>

<template>
  <div ref="viewport" class="builder-canvas" :aria-label="builderT('builder.canvas.label')">
    <main
      ref="output"
      class="builder-canvas__output"
      data-builder-output
      :data-render-node-limit="MAX_RENDERED_NODES"
      @click="handleViewportClick"
    >
      <label v-if="visitorThemeSwitcher && themeOptions.length > 1" class="builder-canvas__theme-switcher" data-theme-switcher @click.stop>
        <span class="builder-canvas__theme-label">{{ builderT('builder.theme.switcher') }}</span>
        <select
          class="builder-canvas__theme-select"
          :value="selectedThemePreference"
          :aria-label="builderT('builder.theme.switcher')"
          @keydown="handleThemeKeydown"
          @change="selectTheme"
        >
          <option v-for="theme in themeOptions" :key="theme.id" :value="theme.id">{{ theme.name }}</option>
        </select>
      </label>
      <div v-for="{ id, state } in queryStates" :key="id" class="builder-canvas__query-state">
        <p v-if="state?.status === 'error'" role="alert">{{ builderT('builder.canvas.queryError', { id }) }}</p>
        <p v-else-if="state?.status !== 'ready'" role="status">{{ builderT('builder.canvas.queryLoading', { id }) }}</p>
        <p v-else-if="!state.rows.length" role="status">{{ builderT('builder.canvas.queryEmpty', { id }) }}</p>
      </div>
      <p v-if="projection.failed" role="alert" class="builder-canvas__query-state">{{ builderT('builder.canvas.mappingError') }}</p>
      <BuilderNodeView
        :node="outputPage.root"
        :breakpoint="breakpoint"
        :template-package="templatePackage"
        :render-plan="renderPlan"
        :interactive="interactive"
        :navigation-mode="navigationMode"
        @select="emit('select', projection.owners.get($event) ?? $event)"
        @navigate="emit('navigate', $event)"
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
  container: site-page / inline-size;
  position: relative;
  min-width: 20rem;
  min-height: 20rem;
  margin: 1.5rem;
  color: var(--builder-output-text, #202733);
  background: var(--builder-output-surface, #fdfdfc);
}

.builder-canvas__theme-switcher {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.5rem;
  padding: 0.75rem;
  color: var(--personal-color-text, #202733);
  background: var(--personal-color-surface, #fdfdfc);
}

.builder-canvas__theme-label {
  font-size: 0.875rem;
  font-weight: 650;
}

.builder-canvas__theme-select {
  max-width: min(16rem, 60vw);
  min-height: 2.75rem;
  padding-inline: 0.75rem;
  border: 1px solid var(--personal-color-border, #b8c0cc);
  border-radius: var(--personal-radius-control, 0.5rem);
  color: inherit;
  background: var(--personal-color-elevated, #fff);
}

.builder-canvas__theme-select:focus-visible {
  outline: 3px solid var(--personal-color-focus, #246bfd);
  outline-offset: 2px;
}

.builder-canvas__query-state { color: var(--builder-muted-text, #4c5667); font-size: .85rem; overflow-wrap: anywhere; }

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
