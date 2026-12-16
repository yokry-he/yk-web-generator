<script setup lang="ts">
import { computed, inject, ref, shallowRef, toRaw, watch } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { executeBuilderCommand, findBuilderNode, type PublicBuilderCommand } from '../core/commands'
import { canPlaceProjectDefinition, createProjectInstance } from '../core/projectComponents'
import type { BuilderDocument, ProjectComponentDefinition } from '../core/types'
import { paletteKey } from '../dnd/palette'
import type { TemplatePackage } from '../packages/types'
import { isManagementComponent } from '../core/managementPage'
import { nodeTitle, projectT, sourceParent, subtree } from './authoring'
import ProjectDefinitionEditor from './ProjectDefinitionEditor.vue'
import ProjectInstanceEditor from './ProjectInstanceEditor.vue'

const props = withDefaults(defineProps<{
  document: BuilderDocument
  templatePackage: TemplatePackage
  selectedNodeId: string | null
  canAuthor?: boolean
  targetParentId?: string
  targetSlot?: string
  targetIndex?: number
}>(), { canAuthor: true })
const emit = defineEmits<{ dispatch: [command: PublicBuilderCommand]; selectNode: [id: string] }>()
const palette = inject(paletteKey, null)
const search = ref('')
const error = ref('')
const editInstance = ref(false)
const editing = shallowRef<{ id: string; definition: ProjectComponentDefinition; source?: string }>()
const definitions = computed(() => Object.entries(props.document.projectComponents ?? {}))
const matches = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  return definitions.value.filter(([, item]) => item.name.toLocaleLowerCase().includes(query))
})
const selected = computed(() => props.selectedNodeId ? findBuilderNode(props.document, props.selectedNodeId) : undefined)
const target = computed(() => props.targetParentId ? findBuilderNode(props.document, props.targetParentId) : undefined)
const registry = computed(() => toRaw(props.templatePackage.components))
const capture = computed(() => {
  const root = selected.value
  if (!props.canAuthor || !root || root.kind === 'page-root' || root.editor.locked || root.componentType === 'project.instance' || definitions.value.length >= 64) return
  const location = sourceParent(props.document, root.id)
  if (!location || location.parent.editor.locked) return
  const definition = { name: nodeTitle(root, props.templatePackage), root, fields: [] }
  if (!canPlaceProjectDefinition(registry.value, definition, location.parent.componentType, location.slot)) return
  const nodes = [...subtree(root)]
  if (nodes.length > 128 || nodes.some(node => node.componentType === 'project.instance' || isManagementComponent(node.componentType))) return
  return definition
})
function canInsert(definition: ProjectComponentDefinition) {
  const parent = target.value
  const slot = props.targetSlot
  if (!props.canAuthor || !parent || !slot || !parent.children[slot] || parent.editor.locked || props.targetIndex === undefined) return false
  return canPlaceProjectDefinition(registry.value, definition, parent.componentType, slot)
}
function create() {
  if (!capture.value) return
  error.value = ''
  editing.value = { id: 'component_' + crypto.randomUUID(), definition: capture.value, source: capture.value.root.id }
}
function edit(id: string, definition: ProjectComponentDefinition) {
  if (!props.canAuthor) return
  editing.value = { id, definition }
  error.value = ''
}
function insert(id: string, definition: ProjectComponentDefinition) {
  if (!canInsert(definition)) return
  try {
    const node = createProjectInstance(id, 'bnode_' + crypto.randomUUID())
    const command = { type: 'InsertNode' as const, node, parentId: props.targetParentId!, slot: props.targetSlot!, index: props.targetIndex! }
    executeBuilderCommand(props.document, registry.value, command)
    error.value = ''
    emit('dispatch', command)
    emit('selectNode', node.id)
  } catch {
    error.value = projectT('placement')
  }
}
watch(() => props.canAuthor, value => { if (!value) editing.value = undefined })
watch(() => props.selectedNodeId, () => {
  editInstance.value = false
  if (editing.value?.source) editing.value = undefined
  error.value = ''
})
</script>

<template>
  <section class="project-components" :aria-label="projectT('title')">
    <h2 class="project-components__title">{{ projectT('title') }}</h2>
    <ProjectDefinitionEditor v-if="editing" :key="editing.id" :document="document" :template-package="templatePackage"
      :initial="editing.definition" :definition-id="editing.id" :source-node-id="editing.source"
      @dispatch="emit('dispatch', $event)" @close="editing = undefined" />
    <template v-else>
      <template v-if="selected?.componentType === 'project.instance'">
        <NButton data-project-edit-instance size="small" secondary :aria-expanded="editInstance"
          @click="editInstance = !editInstance">{{ projectT(editInstance ? 'closeInstance' : 'editInstance') }}</NButton>
        <ProjectInstanceEditor v-if="editInstance" :document="document" :template-package="templatePackage" :node="selected"
          @dispatch="emit('dispatch', $event)" />
      </template>
      <template v-else>
        <p v-if="!canAuthor" class="project-components__help">{{ projectT('desktopOnly') }}</p>
        <p v-else-if="!capture" class="project-components__help">{{ projectT('select') }}</p>
        <p v-else class="project-components__help">{{ projectT('selection', { name: capture.name }) }}</p>
        <NButton data-project-create size="small" secondary :disabled="!capture" @click="create">{{ projectT('capture') }}</NButton>
      </template>
      <NInput v-if="definitions.length" v-model:value="search" data-project-search size="small" clearable
        :placeholder="projectT('search')" :input-props="{ 'aria-label': projectT('search') }" />
      <ul v-if="matches.length" class="project-components__list">
        <li v-for="[id, definition] in matches" :key="id" class="project-components__entry">
          <component :is="palette.source" v-if="palette && canAuthor" :component-type="'project:' + id" :label="definition.name" />
          <NButton class="project-components__insert" :data-project-insert="id" size="small" secondary
            :disabled="!canInsert(definition)" :aria-label="projectT('insert', { name: definition.name })"
            @click="insert(id, definition)"><span class="project-components__name">{{ definition.name }}</span></NButton>
          <NButton :data-project-edit="id" size="small" quaternary :disabled="!canAuthor" :aria-label="projectT('editName', { name: definition.name })"
            @click="edit(id, definition)">{{ projectT('edit') }}</NButton>
        </li>
      </ul>
      <p v-if="definitions.length && !matches.length" class="project-components__help" role="status">{{ projectT('noMatches') }}</p>
      <p v-else-if="canAuthor && matches.some(([, item]) => !canInsert(item))" class="project-components__help">{{ projectT('placement') }}</p>
      <p v-if="error" role="alert" class="project-form__error">{{ error }}</p>
    </template>
  </section>
</template>

<style scoped>
.project-components { display: grid; gap: .55rem; min-width: 0; margin-block-end: .85rem; padding-bottom: .85rem; border-bottom: 1px solid var(--builder-muted-border, #c6ccd5); }
.project-components__title { margin: 0; font-size: 1rem; }
.project-components__help, .project-form__error { margin: 0; color: var(--builder-muted-text, #4c5667); font-size: .8rem; line-height: 1.5; }
.project-form__error { color: var(--builder-error-text, #8f2630); }
.project-components__list { display: grid; gap: .35rem; margin: 0; padding: 0; list-style: none; }
.project-components__entry { display: flex; align-items: center; gap: .25rem; min-width: 0; }
.project-components__insert { flex: 1; min-width: 0; min-height: 2rem; height: auto; white-space: normal; }
.project-components__name { overflow-wrap: anywhere; }
</style>
