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
import { computed, markRaw, toRaw } from 'vue'

import type { BuilderNode } from '../core/types'
import { builderT } from '../builderI18n'
import { componentDescriptorsAgree } from '../core/registry'
import type { EditorComponentDescriptor, TemplatePackage } from '../packages/types'
import BuilderNodeBoundary from './BuilderNodeBoundary.vue'

defineOptions({ name: 'BuilderNodeView' })

const props = withDefaults(defineProps<{
  node: BuilderNode
  templatePackage: TemplatePackage
  renderPlan: {
    allowedNodeIds: Set<string>
    truncatedSlots: Map<string, Set<string>>
  }
  interactive?: boolean
}>(), { interactive: true })

const emit = defineEmits<{ select: [nodeId: string] }>()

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

function isTruncated(slotName: string): boolean {
  return props.renderPlan.truncatedSlots.get(props.node.id)?.has(slotName) ?? false
}

function selectCurrentNode(): void {
  if (props.interactive) emit('select', props.node.id)
}
</script>

<template>
  <div
    class="builder-node-view"
    :data-builder-node-id="node.id"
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
            <BuilderNodeView
              v-for="child in visibleChildren(slotName)"
              :key="child.id"
              :node="child"
              :template-package="templatePackage"
              :render-plan="renderPlan"
              :interactive="interactive"
              @select="emit('select', $event)"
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
