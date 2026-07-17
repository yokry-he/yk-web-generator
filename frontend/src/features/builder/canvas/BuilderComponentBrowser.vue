<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'
import { NButton, NInput } from 'naive-ui'

import {
  assertPublicBuilderCommandShape,
  cloneBuilderValue,
  executeBuilderCommand,
  findBuilderNode,
  type PublicBuilderCommand,
} from '../core/commands'
import { builderT } from '../builderI18n'
import type { BuilderDocument, BuilderJsonValue, BuilderNode } from '../core/types'
import { componentDescriptorsAgree } from '../core/registry'
import type {
  EditorComponentDescriptor,
  TemplatePackage,
} from '../packages/types'

const props = defineProps<{
  document: BuilderDocument
  templatePackage: TemplatePackage
  parentId: string
  slot: string
  index: number
}>()

const emit = defineEmits<{
  dispatch: [command: Extract<PublicBuilderCommand, { type: 'InsertNode' }>]
}>()

const search = ref('')
const errorMessage = ref('')

const categoryLabels = computed<Record<EditorComponentDescriptor['category'], string>>(() => ({
  layout: builderT('builder.category.layout'),
  content: builderT('builder.category.content'),
  media: builderT('builder.category.media'),
  interaction: builderT('builder.category.interaction'),
}))

const groupedComponents = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  const groups = new Map<
    EditorComponentDescriptor['category'],
    EditorComponentDescriptor[]
  >()
  for (const descriptor of props.templatePackage.editorComponents.values()) {
    if (
      query !== '' &&
      !descriptor.displayName.toLocaleLowerCase().includes(query) &&
      !descriptor.type.toLocaleLowerCase().includes(query)
    ) {
      continue
    }
    const entries = groups.get(descriptor.category) ?? []
    entries.push(descriptor)
    groups.set(descriptor.category, entries)
  }
  return [...groups.entries()].map(([category, entries]) => ({
    category,
    label: categoryLabels.value[category],
    entries: entries.sort((left, right) =>
      left.displayName.localeCompare(right.displayName),
    ),
  }))
})

function createNodeId(): string {
  if (typeof globalThis.crypto?.randomUUID !== 'function') {
    throw new Error('Secure node IDs are unavailable')
  }
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const candidate = `bnode_${globalThis.crypto.randomUUID()}`
    if (findBuilderNode(props.document, candidate) === undefined) return candidate
  }
  throw new Error('Unable to allocate a unique node ID')
}

function createNode(descriptor: EditorComponentDescriptor): BuilderNode {
  const children: BuilderNode['children'] = {}
  for (const slotName of Object.keys(descriptor.slots)) children[slotName] = []
  return {
    id: createNodeId(),
    kind: descriptor.nodeKind,
    componentType: descriptor.type,
    componentVersion: descriptor.version,
    props: cloneBuilderValue(descriptor.defaultProps) as Record<
      string,
      BuilderJsonValue
    >,
    styles: {},
    responsive: {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: { locked: false, label: descriptor.displayName },
    children,
  }
}

function insertComponent(descriptor: EditorComponentDescriptor): void {
  try {
    const registry = toRaw(props.templatePackage.components)
    const registered = registry.get(
      descriptor.type,
      descriptor.version,
    )
    if (
      registered === undefined ||
      !componentDescriptorsAgree(registered, toRaw(descriptor))
    ) {
      throw new Error('Component version unavailable')
    }
    const command = {
      type: 'InsertNode' as const,
      parentId: props.parentId,
      slot: props.slot,
      index: props.index,
      node: createNode(descriptor),
    }
    assertPublicBuilderCommandShape(command)
    executeBuilderCommand(
      props.document,
      registry,
      command,
    )
    errorMessage.value = ''
    emit('dispatch', command)
  } catch {
    errorMessage.value = builderT('builder.components.insertError')
  }
}
</script>

<template>
  <section class="builder-components" aria-labelledby="builder-components-title">
    <h2 id="builder-components-title" class="builder-components__title">{{ builderT('builder.panels.components') }}</h2>
    <NInput
      v-model:value="search"
      clearable
      size="small"
      :placeholder="builderT('builder.components.searchPlaceholder')"
      :input-props="{ 'aria-label': builderT('builder.components.searchLabel') }"
    />

    <p v-if="errorMessage" class="builder-components__error" role="alert">
      {{ errorMessage }}
    </p>
    <p
      v-if="groupedComponents.length === 0"
      class="builder-components__empty"
      role="status"
    >
      {{ builderT('builder.components.empty') }}
    </p>
    <div v-else class="builder-components__groups">
      <section
        v-for="group in groupedComponents"
        :key="group.category"
        class="builder-components__group"
        :aria-labelledby="`builder-category-${group.category}`"
      >
        <h3
          :id="`builder-category-${group.category}`"
          class="builder-components__category"
        >
          {{ group.label }}
        </h3>
        <div class="builder-components__list">
          <NButton
            v-for="descriptor in group.entries"
            :key="`${descriptor.type}@${descriptor.version}`"
            class="builder-components__button"
            secondary
            size="small"
            :aria-label="builderT('builder.components.insert', { component: descriptor.displayName })"
            @click="insertComponent(descriptor)"
          >
            <span class="builder-components__button-content">
              <span class="builder-components__name">{{ descriptor.displayName }}</span>
              <span class="builder-components__type">{{ descriptor.type }}</span>
            </span>
          </NButton>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.builder-components {
  min-width: 0;
  color: var(--builder-panel-text, #29313d);
}

.builder-components__title {
  margin: 0 0 0.5rem;
  font-size: 1rem;
}

.builder-components__error {
  margin: 0.5rem 0;
  color: var(--builder-error-text, #8f2630);
  font-size: 0.8125rem;
}

.builder-components__empty {
  padding: 1rem 0;
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.8125rem;
}

.builder-components__groups {
  display: grid;
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.builder-components__category {
  margin: 0 0 0.375rem;
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.75rem;
  font-weight: 650;
}

.builder-components__list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
  gap: 0.375rem;
}

.builder-components__button {
  min-width: 0;
  height: auto;
  min-height: 2.75rem;
}

.builder-components__button-content {
  display: grid;
  justify-items: start;
  min-width: 0;
}

.builder-components__name,
.builder-components__type {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.builder-components__type {
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.6875rem;
}
</style>
