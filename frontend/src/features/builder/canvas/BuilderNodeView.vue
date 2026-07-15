<script setup lang="ts">
import { computed, defineAsyncComponent, toRaw } from 'vue'

import type { BuilderNode } from '../core/types'
import { componentDescriptorsAgree } from '../core/registry'
import type { EditorComponentDescriptor, TemplatePackage } from '../packages/types'
import BuilderNodeBoundary from './BuilderNodeBoundary.vue'

defineOptions({ name: 'BuilderNodeView' })

const props = defineProps<{
  node: BuilderNode
  templatePackage: TemplatePackage
}>()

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
  return defineAsyncComponent({
    loader: current.preview,
    delay: 0,
    timeout: 15_000,
  })
})

const slotNames = computed(() => Object.keys(descriptor.value?.slots ?? {}))
const resetKey = computed(
  () => `${props.node.id}:${props.node.componentType}@${props.node.componentVersion}`,
)
</script>

<template>
  <div
    class="builder-node-view"
    :data-builder-node-id="node.id"
    @click.stop="emit('select', node.id)"
  >
    <BuilderNodeBoundary
      :component-type="node.componentType"
      :reset-key="resetKey"
    >
      <div
        v-if="asyncPreview === undefined"
        class="builder-node-view__missing"
        role="alert"
      >
        组件 {{ node.componentType }} 的版本 {{ node.componentVersion }} 不可用。
      </div>
      <Suspense v-else>
        <component :is="asyncPreview" v-bind="node.props">
          <template v-for="slotName in slotNames" #[slotName]>
            <BuilderNodeView
              v-for="child in node.children[slotName] ?? []"
              :key="child.id"
              :node="child"
              :template-package="templatePackage"
              @select="emit('select', $event)"
            />
          </template>
        </component>
        <template #fallback>
          <div
            class="builder-node-view__loading"
            role="status"
            aria-live="polite"
          >
            正在加载 {{ node.componentType }}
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
.builder-node-view__loading {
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
