<script lang="ts">
import {
  defineAsyncComponent,
  type Component,
} from 'vue'

const asyncPreviewCache = new WeakMap<
  object,
  Map<string, WeakMap<() => Promise<Component>, Component>>
>()

function cachedAsyncPreview(
  packageIdentity: object,
  type: string,
  version: number,
  loader: () => Promise<Component>,
): Component {
  let packageCache = asyncPreviewCache.get(packageIdentity)
  if (packageCache === undefined) {
    packageCache = new Map()
    asyncPreviewCache.set(packageIdentity, packageCache)
  }
  const componentKey = `${type}@${version}`
  let loaderCache = packageCache.get(componentKey)
  if (loaderCache === undefined) {
    loaderCache = new WeakMap()
    packageCache.set(componentKey, loaderCache)
  }
  let component = loaderCache.get(loader)
  if (component === undefined) {
    component = defineAsyncComponent({ loader, delay: 0, timeout: 15_000 })
    loaderCache.set(loader, component)
  }
  return component
}
</script>

<script setup lang="ts">
import { computed, inject, markRaw, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'

import { resolveResponsiveValue } from '../inspector/value'
import type { BreakpointId, BuilderDocument, BuilderNode } from '../core/types'
import { canPlaceProjectDefinition, PROJECT_INSTANCE } from '../core/projectComponents'
import { paletteKey } from '../dnd/palette'
import { builderT } from '../builderI18n'
import { componentDescriptorsAgree } from '../core/registry'
import type { EditorComponentDescriptor, TemplatePackage } from '../packages/types'
import BuilderNodeBoundary from './BuilderNodeBoundary.vue'

defineOptions({ name: 'BuilderNodeView' })

const props = withDefaults(defineProps<{
  breakpoint?: BreakpointId
  node: BuilderNode
  templatePackage: TemplatePackage
  renderPlan: {
    definitions?: BuilderDocument['projectComponents']
    owners?: Map<string, string>
    allowedNodeIds: Set<string>
    truncatedSlots: Map<string, Set<string>>
  }
  interactive?: boolean
  navigationMode?: 'native' | 'host'
}>(), { interactive: true, breakpoint: 'desktop' })

const emit = defineEmits<{ select: [nodeId: string]; navigate: [route: string] }>()
const effectRoot = ref<HTMLElement | null>(null)
const effectFallbacks = ref<string[]>([])
let effectGeneration = 0
let effectControllers: Array<{ dispose(): void }> = []

function disposeEffects(): void {
  effectGeneration += 1
  const controllers = effectControllers
  effectControllers = []
  for (const controller of controllers.reverse()) {
    try { controller.dispose() } catch { /* Best-effort cleanup continues for every controller. */ }
  }
}

function effectCapabilities() {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const fine = window.matchMedia?.('(pointer: fine)').matches ?? true
  return { reducedMotion, pointer: fine ? 'fine' as const : 'coarse' as const, hover: fine, performanceTier: 3 as const }
}

async function synchronizeEffects(): Promise<void> {
  disposeEffects()
  effectFallbacks.value = []
  const generation = effectGeneration
  const root = effectRoot.value
  if (root === null) return
  const ids = props.node.effects.filter((effect) => effect.enabled).map((effect) => effect.id)
  if (ids.length === 0) return
  let resolved
  try {
    resolved = props.templatePackage.runtime.effects.resolve(
      props.node.componentType,
      ids,
      effectCapabilities(),
    )
  } catch {
    effectFallbacks.value = ids
    return
  }
  for (const effect of resolved) {
    let controller: Awaited<ReturnType<typeof effect.create>> | undefined
    try {
      controller = await effect.create()
      if (generation !== effectGeneration || effectRoot.value !== root) {
        controller.dispose()
        continue
      }
      try {
        controller.mount(root)
      } catch {
        try { controller.dispose() } catch { /* Partial mount cleanup is best effort. */ }
        if (generation === effectGeneration && effectRoot.value === root) effectFallbacks.value.push(effect.id)
        continue
      }
      effectControllers.push(controller)
      if (effect.mode === 'static') effectFallbacks.value.push(effect.id)
    } catch {
      if (generation === effectGeneration && effectRoot.value === root) effectFallbacks.value.push(effect.id)
    }
  }
}

onMounted(() => { void synchronizeEffects() })
watch(
  [() => props.node.componentType, () => props.node.effects, () => props.templatePackage.runtime.effects],
  () => { void synchronizeEffects() },
  { deep: true },
)
onBeforeUnmount(disposeEffects)

const descriptor = computed<EditorComponentDescriptor | undefined>(() => {
  const registryDescriptor = toRaw(props.templatePackage.components).get(
    props.node.componentType,
    props.node.componentVersion,
  )
  const editorDescriptor = props.templatePackage.editorComponents.get(
    props.node.componentType,
  )
  if (
    registryDescriptor === undefined ||
    editorDescriptor === undefined ||
    editorDescriptor.type !== props.node.componentType ||
    editorDescriptor.version !== props.node.componentVersion ||
    !componentDescriptorsAgree(registryDescriptor, toRaw(editorDescriptor))
  ) {
    return undefined
  }
  return editorDescriptor
})

const asyncPreview = computed(() => {
  const current = descriptor.value
  if (current === undefined) return undefined
  return cachedAsyncPreview(
    toRaw(props.templatePackage),
    current.type,
    current.version,
    current.preview,
  )
})

const visible = computed(() => resolveResponsiveValue(props.node.visibility, props.breakpoint).value)
const layoutStyle = computed(() => {
  const property = (key: string) => {
    const input = props.node.responsive[key]
    return input && resolveResponsiveValue(input, props.breakpoint).value
  }
  const columns = property('columns')
  const gap = property('gap')
  return {
    '--personal-item-column': typeof columns === 'number' ? 'auto' : undefined,
    '--personal-content-columns': typeof columns === 'number' ? String(Math.max(1, Math.min(12, columns))) : undefined,
    '--personal-section-gap': typeof gap === 'number' ? Math.max(0, gap) + 'px' : undefined,
  }
})
const palette = inject(paletteKey, null)
function acceptsPalette(slot: string): boolean {
  const active = palette?.active.value
  if (!props.interactive || !active || props.node.editor.locked || props.renderPlan.owners?.has(props.node.id)) return false
  const id = active.startsWith('project:') ? active.slice(8) : undefined
  const type = id ? PROJECT_INSTANCE : active
  if (id) {
    const definition = props.renderPlan.definitions?.[id]
    if (!definition || !canPlaceProjectDefinition(toRaw(props.templatePackage.components), definition, props.node.componentType, slot)) return false
  }
  const rule = descriptor.value?.slots[slot]
  const source = props.templatePackage.editorComponents.get(type)
  return !!rule && !!source && source.allowedParents.includes(props.node.componentType)
    && rule.accepts.includes(type) && (rule.max === undefined || props.node.children[slot].length < rule.max)
}

const slotNames = computed(() => Object.keys(descriptor.value?.slots ?? {}))
const resetToken = computed(() =>
  markRaw({
    node: toRaw(props.node),
    props: toRaw(props.node.props),
    templatePackage: toRaw(props.templatePackage),
    loader: descriptor.value?.preview,
  }),
)

function visibleChildren(slotName: string): BuilderNode[] {
  return (props.node.children[slotName] ?? []).filter((child) =>
    props.renderPlan.allowedNodeIds.has(child.id),
  )
}

function showInsertionBefore(node: BuilderNode, slot: string, index: number): boolean {
  if (!acceptsPalette(slot)) return false
  const owner = props.renderPlan.owners?.get(node.id)
  const previous = index > 0 && props.node.children[slot]?.[index - 1]
  return !owner || !previous || props.renderPlan.owners?.get(previous.id) !== owner
}

function isTruncated(slotName: string): boolean {
  return props.renderPlan.truncatedSlots.get(props.node.id)?.has(slotName) ?? false
}

function selectCurrentNode(): void {
  if (props.interactive) emit('select', props.node.id)
}

function internalRoute(href: string): string | undefined {
  const route = href.trim()
  if (!route.startsWith('/') || route.startsWith('//') || /[\\\u0000-\u001f\u007f]/u.test(route)) return undefined
  return route
}

function isSafeExternalAnchor(anchor: HTMLAnchorElement, href: string): boolean {
  try {
	const candidate = href.trim()
	// Relative and backslash paths are ambiguous across editor/visitor hosts.
	// Internal navigation must use an absolute application route beginning `/`.
	if (!/^(?:https?:\/\/|mailto:|tel:)/iu.test(candidate) || /[\\\u0000-\u001f\u007f]/u.test(candidate)) return false
    const url = new URL(candidate, anchor.ownerDocument.baseURI)
    if (!['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)) return false
    if ((url.protocol === 'https:' || url.protocol === 'http:') && (url.username !== '' || url.password !== '')) return false
    if (anchor.target !== '_blank') return true
    const rel = new Set(anchor.rel.split(/\s+/u).filter(Boolean).map((token) => token.toLowerCase()))
    return rel.has('noopener') && rel.has('noreferrer')
  } catch {
    return false
  }
}

function handleNavigation(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest('a')
  if (!(anchor instanceof HTMLAnchorElement) || !event.currentTarget || !(event.currentTarget as Element).contains(anchor)) return
  if (anchor.closest('.builder-node-view[data-builder-node-id]') !== event.currentTarget) return
  if (props.interactive && (props.node.componentType === 'content.button' || props.renderPlan.owners?.has(props.node.id))) {
    event.preventDefault()
    event.stopPropagation()
    selectCurrentNode()
    return
  }
  const href = anchor.getAttribute('href') ?? ''
  const route = internalRoute(href)
  if (route !== undefined) {
    if (props.navigationMode !== 'host') return
    event.preventDefault()
    event.stopPropagation()
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    emit('navigate', route)
    return
  }
  if (!isSafeExternalAnchor(anchor, href)) {
    event.preventDefault()
    event.stopPropagation()
  }
}
</script>

<template>
  <div
    v-show="visible"
    :style="layoutStyle"
    ref="effectRoot"
    class="builder-node-view"
    :data-builder-node-id="node.id"
    :data-effect-fallback="effectFallbacks.length > 0 ? effectFallbacks.join(' ') : undefined"
    @click.capture="handleNavigation"
    @click.stop="selectCurrentNode"
  >
    <BuilderNodeBoundary
      :component-type="node.componentType"
      :reset-token="resetToken"
    >
      <div
        v-if="asyncPreview === undefined"
        class="builder-node-view__missing"
        role="alert"
      >
        {{ builderT('builder.node.versionUnavailable', { component: node.componentType, version: node.componentVersion }) }}
      </div>
      <Suspense v-else>
        <component :is="asyncPreview" v-bind="node.props">
          <template v-for="slotName in slotNames" #[slotName]>
            <template v-for="(child, index) in visibleChildren(slotName)" :key="child.id">
              <component
                v-if="palette && showInsertionBefore(child, slotName, index)"
                :is="palette.target"
                :parent-id="node.id"
                :slot-name="slotName"
                :before-id="renderPlan.owners?.get(child.id) ?? child.id"
              />
              <BuilderNodeView
                :node="child"
                :breakpoint="breakpoint"
                :template-package="templatePackage"
                :render-plan="renderPlan"
                :interactive="interactive"
                :navigation-mode="navigationMode"
                @select="emit('select', $event)"
                @navigate="emit('navigate', $event)"
              />
            </template>
            <component
              v-if="palette && acceptsPalette(slotName)"
              :is="palette.target"
              :parent-id="node.id"
              :slot-name="slotName"
            />
            <div
              v-if="isTruncated(slotName)"
              class="builder-node-view__truncated"
              data-render-truncated
              role="status"
            >
              {{ builderT('builder.node.truncated') }}
            </div>
          </template>
        </component>
        <template #fallback>
          <div
            class="builder-node-view__loading"
            role="status"
            aria-live="polite"
          >
            {{ builderT('builder.node.loading', { component: node.componentType }) }}
          </div>
        </template>
      </Suspense>
    </BuilderNodeBoundary>
  </div>
</template>

<style scoped>
.builder-node-view {
  position: relative;
  min-width: 0;
}

.builder-node-view__missing,
.builder-node-view__loading,
.builder-node-view__truncated {
  box-sizing: border-box;
  min-height: 3rem;
  padding: 0.75rem;
  border: 1px solid var(--builder-muted-border, #b8c0cc);
  border-radius: 0.5rem;
  color: var(--builder-muted-text, #4c5667);
  background: var(--builder-muted-surface, #f5f7fa);
  font-size: 0.875rem;
}
</style>
