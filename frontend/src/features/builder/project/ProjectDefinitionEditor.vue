<script setup lang="ts">
import { computed, ref, toRaw } from 'vue'
import { NButton, NCheckbox, NInput, NSelect } from 'naive-ui'
import { builderValuesEqual } from '../core/jsonEquality'
import { cloneBuilderValue, executeBuilderCommand, type PublicBuilderCommand } from '../core/commands'
import type { BuilderDocument, BuilderNode, ProjectComponentDefinition } from '../core/types'
import type { TemplatePackage } from '../packages/types'
import BuilderCanvas from '../canvas/BuilderCanvas.vue'
import ProjectDefinitionTree from './ProjectDefinitionTree.vue'
import ProjectPropertyEditor from './ProjectPropertyEditor.vue'
import { fieldChoices, nodeTitle, overriddenKeys, projectT, propertyTitle, subtree } from './authoring'

const props = defineProps<{
  document: BuilderDocument
  templatePackage: TemplatePackage
  definitionId: string
  initial: ProjectComponentDefinition
  sourceNodeId?: string
}>()
const emit = defineEmits<{ dispatch: [command: PublicBuilderCommand]; close: [] }>()
const startingDefinition = cloneBuilderValue(props.initial)
const draft = ref(cloneBuilderValue(startingDefinition))
const choices = ref(fieldChoices(draft.value.root, props.templatePackage, draft.value.fields))
const selectedKeys = ref(new Set(props.sourceNodeId
  ? choices.value.filter(item => item.recommended).slice(0, 32).map(item => item.field.key)
  : draft.value.fields.map(field => field.key)))
const nodes = computed(() => [...subtree(draft.value.root)])
const nodeId = ref(draft.value.root.id)
const usedKeys = computed(() => overriddenKeys(props.document, props.definitionId))
const usedFields = computed(() => choices.value.filter(choice => usedKeys.value.has(choice.field.key)).map(choice => choice.field))
const previewOpen = ref(false)
const previewTheme = computed(() => {
  const theme = props.document.globalSettings.defaultThemeId
  return props.templatePackage.themeIds.includes(theme) ? theme : props.templatePackage.themeIds[0]
})
const previewPage = computed(() => ({ ...props.document.pages[0]!, root: draft.value.root }))
const currentNode = computed(() => nodes.value.find(node => node.id === nodeId.value))
const schemas = computed(() => props.templatePackage.editorComponents.get(currentNode.value?.componentType ?? '')?.propertySchemas ?? {})
const rawMode = ref(false)
const rawProps = ref('')
const error = ref('')

function readRaw(): boolean {
  if (!rawMode.value || !currentNode.value) return true
  try {
    const parsed = JSON.parse(rawProps.value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
    currentNode.value.props = parsed
    error.value = ''
    return true
  } catch {
    error.value = projectT('invalidJson')
    return false
  }
}
function changeNode(id: string) {
  if (!readRaw()) return
  nodeId.value = id
  if (rawMode.value) rawProps.value = JSON.stringify(currentNode.value?.props, null, 2)
}
function changeStructure(root: BuilderNode, selectedId: string) {
  const previous = choices.value.map(choice => choice.field)
  draft.value.root = root
  choices.value = fieldChoices(root, props.templatePackage, previous)
  selectedKeys.value = new Set(choices.value.map(choice => choice.field.key).filter(key => selectedKeys.value.has(key)))
  nodeId.value = selectedId
  rawMode.value = false
  error.value = ''
}
function showPreview(event: Event) {
  previewOpen.value = (event.currentTarget as HTMLDetailsElement).open
}
function toggleRaw() {
  if (!readRaw()) return
  rawMode.value = !rawMode.value
  if (rawMode.value) rawProps.value = JSON.stringify(currentNode.value?.props, null, 2)
}
function save() {
  if (!readRaw()) return
  if (!props.sourceNodeId && !builderValuesEqual(startingDefinition, props.document.projectComponents?.[props.definitionId])) {
    error.value = projectT('reopen')
    return
  }
  const fields = choices.value.filter(item => selectedKeys.value.has(item.field.key))
    .map(({ field }) => ({ ...field, label: field.label.trim() }))
  if (!draft.value.name.trim() || fields.some(field => !field.label)) {
    error.value = projectT('requiredLabels')
    return
  }
  const command = {
    type: 'SaveProjectComponent' as const, definitionId: props.definitionId,
    definition: { name: draft.value.name.trim(), root: cloneBuilderValue(draft.value.root), fields },
    ...(props.sourceNodeId ? { sourceNodeId: props.sourceNodeId } : {}),
  }
  try {
    executeBuilderCommand(props.document, toRaw(props.templatePackage.components), command)
    emit('dispatch', command)
    emit('close')
  } catch {
    error.value = projectT('saveError')
  }
}
</script>

<template>
  <section class="project-form" :aria-label="projectT(sourceNodeId ? 'capture' : 'editDefaults')">
    <h3 class="project-form__title">{{ projectT(sourceNodeId ? 'capture' : 'editDefaults') }}</h3>
    <label class="project-form__label">
      {{ projectT('name') }}
      <NInput v-model:value="draft.name" autofocus data-project-name size="small" :maxlength="80" :input-props="{ 'aria-label': projectT('name') }" />
    </label>
    <template v-if="!sourceNodeId">
      <ProjectDefinitionTree :root="draft.root" :selected-id="nodeId" :template-package="templatePackage"
        :used-fields="usedFields" :prepare-change="readRaw" @select="changeNode" @change="changeStructure" />
      <details class="project-definition__preview" @toggle="showPreview">
        <summary data-project-preview class="project-definition__summary">{{ projectT('preview') }}</summary>
        <div v-if="previewOpen" class="project-definition__canvas" role="region" tabindex="0" :aria-label="projectT('preview')">
          <BuilderCanvas inert :page="previewPage" :data-sources="document.dataSources" :theme-id="previewTheme"
            :template-package="templatePackage" :interactive="false" :selected-node-id="null" navigation-mode="host" />
        </div>
      </details>
    </template>
    <template v-if="!sourceNodeId && currentNode">
      <label v-if="nodes.length > 1" class="project-form__label">
        {{ projectT('element') }}
        <NSelect data-project-element :value="nodeId" :options="nodes.map((node,i) => ({ label: (i+1) + ' · ' + nodeTitle(node, templatePackage), value: node.id }))"
          size="small" :aria-label="projectT('element')" @update:value="changeNode" />
      </label>
      <div v-if="Object.keys(schemas).length" class="project-form__heading">
        <strong>{{ projectT('defaults') }}</strong>
        <NButton size="tiny" secondary @click="toggleRaw">{{ projectT(rawMode ? 'visual' : 'json') }}</NButton>
      </div>
      <NInput v-if="rawMode" v-model:value="rawProps" data-project-raw type="textarea"
        :input-props="{ 'aria-label': projectT('json') }" :autosize="{ minRows: 3, maxRows: 12 }" />
      <template v-else>
        <ProjectPropertyEditor v-for="(schema, property) in schemas" :key="currentNode.id + property" :data-project-default="property"
          :schema="schema" :model-value="currentNode.props[property]" :label="propertyTitle(currentNode, property, templatePackage)"
          :assets="templatePackage.catalog.assets" @update:model-value="currentNode.props[property] = $event" />
      </template>
    </template>
    <fieldset v-if="choices.length" class="project-form__fields">
      <legend class="project-form__legend">{{ projectT('fields') }}</legend>
      <p class="project-form__help">{{ projectT('fieldsHelp') }}</p>
      <div v-for="choice in choices" :key="choice.field.key" class="project-form__field">
        <NCheckbox :checked="selectedKeys.has(choice.field.key)" :data-project-field="choice.field.property"
          :disabled="usedKeys.has(choice.field.key) || (!selectedKeys.has(choice.field.key) && selectedKeys.size >= 32)"
          @update:checked="$event ? selectedKeys.add(choice.field.key) : selectedKeys.delete(choice.field.key)">
          {{ choice.nodeLabel }} · {{ choice.propertyLabel }}
        </NCheckbox>
        <p v-if="sourceNodeId && choice.preview" class="project-form__help">{{ choice.preview }}</p>
        <p v-if="usedKeys.has(choice.field.key)" class="project-form__help">{{ projectT('restoreFirst', { fields: choice.field.label }) }}</p>
        <NInput v-if="selectedKeys.has(choice.field.key)" v-model:value="choice.field.label"
          :data-project-field-label="choice.field.property" size="small" :maxlength="80"
          :input-props="{ 'aria-label': projectT('fieldLabel', { name: choice.nodeLabel + ' · ' + choice.propertyLabel }) }" />
      </div>
    </fieldset>
    <p v-if="error" class="project-form__error" role="alert">{{ error }}</p>
    <div class="project-form__actions">
      <NButton data-project-save size="small" type="primary" @click="save">{{ projectT('save') }}</NButton>
      <NButton size="small" @click="emit('close')">{{ projectT('cancel') }}</NButton>
    </div>
  </section>
</template>

<style scoped src="./projectForm.css"></style>

<style scoped>
.project-definition__preview { min-width: 0; }
.project-definition__summary { padding-block: .4rem; color: var(--builder-panel-text, #29313d); font-size: .8125rem; font-weight: 600; cursor: pointer; }
/* 定义预览位于资源侧栏，真实画布的页面最小宽度和外边距会遮挡小卡片。 */
.project-definition__canvas :deep(.builder-canvas),
.project-definition__canvas :deep(.builder-canvas__output) { min-width: 0; min-height: 0; margin: 0; }
.project-definition__canvas { max-height: 22rem; overflow: auto; padding: .5rem; border: 1px solid var(--builder-muted-border, #c6ccd5); border-radius: .4rem; }
</style>
