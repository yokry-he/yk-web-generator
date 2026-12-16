<script setup lang="ts">
import { computed, ref, watch, toRaw } from 'vue'
import { NButton, NInput } from 'naive-ui'
import { parseBusinessRepeat } from '../core/businessRepeat'
import { executeBuilderCommand, type PublicBuilderCommand } from '../core/commands'
import type { BuilderDocument, BuilderJsonValue, BuilderNode } from '../core/types'
import type { TemplatePackage } from '../packages/types'
import ProjectPropertyEditor from './ProjectPropertyEditor.vue'
import { projectT, subtree } from './authoring'

const props = defineProps<{ node: BuilderNode; document: BuilderDocument; templatePackage: TemplatePackage }>()
type UpdateCommand = Extract<PublicBuilderCommand, { type: 'UpdateProps' }>
const emit = defineEmits<{ dispatch: [command: UpdateCommand] }>()
const definition = computed(() => props.document.projectComponents?.[String(props.node.props.definitionId)])
const repeat = computed(() => parseBusinessRepeat(props.node.props.repeat))
const controls = computed(() => {
  if (!definition.value) return []
  const nodes = new Map([...subtree(definition.value.root)].map(node => [node.id, node]))
  return definition.value.fields.flatMap(field => {
    const node = nodes.get(field.nodeId)
    if (!node) return []
    const schema = props.templatePackage.editorComponents.get(node.componentType)?.propertySchemas[field.property]
    return schema ? [{ field, schema, fallback: node.props[field.property] }] : []
  })
})
const hasEditableFields = computed(() => controls.value.some(({ field }) => !repeat.value?.fields[field.key]))
const values = ref<Record<string, string>>({})
const error = ref('')
const dirty = ref(false)
const rawMode = ref(false)
const rawValues = ref('')
watch([() => props.node.id, () => props.node.props.values, () => props.node.props.repeat, definition], () => {
  error.value = ''
  dirty.value = false
  if (repeat.value) rawMode.value = false
  try {
    values.value = JSON.parse(String(props.node.props.values))
    rawValues.value = JSON.stringify(values.value, null, 2)
  } catch {
    values.value = {}
    error.value = projectT('instanceError')
  }
}, { immediate: true })

function update(key: string, value: BuilderJsonValue) {
  if (typeof value !== 'string') return
  values.value[key] = value
  dirty.value = true
}
function reset(key: string) {
  delete values.value[key]
  dirty.value = true
}
function validatedCommand(): UpdateCommand | undefined {
  try {
    const next = rawMode.value ? JSON.parse(rawValues.value) : values.value
    const command: UpdateCommand = { type: 'UpdateProps', nodeId: props.node.id, patch: { values: JSON.stringify(next) } }
    executeBuilderCommand(props.document, toRaw(props.templatePackage.components), command)
    values.value = next
    error.value = ''
    return command
  } catch {
    error.value = projectT('instanceError')
  }
}
function toggleRaw() {
  if (rawMode.value && !validatedCommand()) return
  rawMode.value = !rawMode.value
  if (rawMode.value) rawValues.value = JSON.stringify(values.value, null, 2)
}
function apply() {
  const command = validatedCommand()
  if (!command) return
  emit('dispatch', command)
  dirty.value = false
}
</script>

<template>
  <section data-project-instance-editor class="project-form" :aria-label="projectT('instance')">
    <h3 class="project-form__title">{{ projectT('instance') }} · {{ definition?.name }}</h3>
    <p v-if="repeat" class="project-form__help">{{ projectT('repeatHelp') }}</p>
    <p v-else-if="controls.length" class="project-form__help">{{ projectT('instanceHelp') }}</p>
    <p v-else class="project-form__help">{{ projectT('noFields') }}</p>
    <NButton v-if="controls.length && !repeat" data-project-raw-toggle size="tiny" secondary @click="toggleRaw">
      {{ projectT(rawMode ? 'visual' : 'json') }}
    </NButton>
    <template v-if="rawMode">
      <p class="project-form__help">{{ controls.map(({ field }) => field.label + ' (' + field.key + ')').join(' · ') }}</p>
      <NInput v-model:value="rawValues" data-project-raw-overrides type="textarea" :disabled="node.editor.locked"
        :input-props="{ 'aria-label': projectT('json') }" :autosize="{ minRows: 3, maxRows: 12 }" @update:value="dirty = true" />
    </template>
    <template v-else>
      <div v-for="{ field, schema, fallback } in controls" :key="field.key" class="project-form__field">
        <p v-if="repeat?.fields[field.key]" :data-project-query-field="field.key" class="project-form__help">
          <strong>{{ field.label }}</strong> · {{ projectT('queryColumn', { column: repeat.fields[field.key]!.column }) }}
        </p>
        <ProjectPropertyEditor v-else :data-project-override="field.key" :schema="schema" :label="field.label"
          :model-value="values[field.key] ?? fallback" :assets="templatePackage.catalog.assets" :disabled="node.editor.locked"
          @update:model-value="update(field.key, $event)" />
        <NButton v-if="!repeat?.fields[field.key] && Object.hasOwn(values, field.key)" :data-project-reset="field.key" size="tiny" secondary
          :disabled="node.editor.locked" @click="reset(field.key)">{{ projectT('reset') }}</NButton>
      </div>
    </template>
    <p v-if="error" class="project-form__error" role="alert">{{ error }}</p>
    <NButton v-if="hasEditableFields" data-project-apply size="small" type="primary" :disabled="!dirty || node.editor.locked"
      @click="apply">{{ projectT('apply') }}</NButton>
  </section>
</template>

<style scoped src="./projectForm.css"></style>
