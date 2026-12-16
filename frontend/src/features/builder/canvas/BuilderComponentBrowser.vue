<script setup lang="ts">
import { computed, inject, ref, toRaw } from 'vue'
import { NButton, NInput } from 'naive-ui'

import {
  assertPublicBuilderCommandShape,
  executeBuilderCommand,
  findBuilderNode,
  type PublicBuilderCommand,
} from '../core/commands'
import { i18n } from '../../../i18n'
import { paletteKey } from '../dnd/palette'
import { createPaletteNode } from './createComponentNode'
import { builderT } from '../builderI18n'
import type { BuilderDocument } from '../core/types'
import type {
  EditorComponentDescriptor,
  TemplatePackage,
} from '../packages/types'

import { isManagementComponent, PRODUCT_MANAGEMENT_ROUTE } from '../core/managementPage'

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

const palette = inject(paletteKey, null)
const search = ref('')
const errorMessage = ref('')

type PaletteCategory = EditorComponentDescriptor['category'] | 'management'
const categoryLabels = computed<Record<PaletteCategory, string>>(() => ({
  management: builderT('builder.category.management'),
  layout: builderT('builder.category.layout'),
  content: builderT('builder.category.content'),
  media: builderT('builder.category.media'),
  interaction: builderT('builder.category.interaction'),
}))

function componentName(descriptor: EditorComponentDescriptor) {
  const key = 'studio.block.' + descriptor.type
  return props.templatePackage.id === 'personal-site' && i18n.global.te(key) ? builderT(key) : descriptor.displayName
}
const groupedComponents = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  const groups = new Map<
    PaletteCategory,
    EditorComponentDescriptor[]
  >()
  const parent = findBuilderNode(props.document, props.parentId)
  const managementPage = props.document.pages.find(page => page.routePath === PRODUCT_MANAGEMENT_ROUTE)
  const managementTarget = !!managementPage && !!findBuilderNode({ ...props.document, pages: [managementPage] }, props.parentId)
  const slot = parent && toRaw(props.templatePackage.components).get(parent.componentType, parent.componentVersion)?.slots[props.slot]
  for (const descriptor of props.templatePackage.editorComponents.values()) {
    if (isManagementComponent(descriptor.type) && !managementTarget) continue
    if (descriptor.type === 'project.instance') continue
    if (!parent || !slot || !slot.accepts.includes(descriptor.type) || !descriptor.allowedParents.includes(parent.componentType)) continue
    if (
      query !== '' &&
      !componentName(descriptor).toLocaleLowerCase().includes(query) &&
      !descriptor.displayName.toLocaleLowerCase().includes(query) &&
      !descriptor.type.toLocaleLowerCase().includes(query)
    ) {
      continue
    }
    const category = isManagementComponent(descriptor.type) ? 'management' : descriptor.category
    const entries = groups.get(category) ?? []
    entries.push(descriptor)
    groups.set(category, entries)
  }
  const ordered = [...groups.entries()].sort(([left], [right]) => Number(right === 'management') - Number(left === 'management'))
  return ordered.map(([category, entries]) => ({
    category,
    label: categoryLabels.value[category],
    entries: entries.sort((left, right) =>
      left.displayName.localeCompare(right.displayName),
    ),
  }))
})

function insertComponent(descriptor: EditorComponentDescriptor): void {
  try {
    const registry = toRaw(props.templatePackage.components)
    const command = {
      type: 'InsertNode' as const,
      parentId: props.parentId,
      slot: props.slot,
      index: props.index,
      node: createPaletteNode(props.document, props.templatePackage, descriptor),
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
          <div
            v-for="descriptor in group.entries"
            :key="`${descriptor.type}@${descriptor.version}`"
            class="builder-components__entry"
          >
            <component v-if="palette" :is="palette.source" :component-type="descriptor.type" :label="componentName(descriptor)" />
            <NButton
              class="builder-components__button"
              secondary
              size="small"
              :aria-label="builderT('builder.components.insert', { component: componentName(descriptor) })"
              @click="insertComponent(descriptor)"
            >
              <span class="builder-components__button-content">
                <span class="builder-components__name">{{ componentName(descriptor) }}</span>
              </span>
            </NButton>
          </div>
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

.builder-components__entry { display: flex; min-width: 0; }

.builder-components__button {
  flex: 1;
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
