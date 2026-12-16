<script setup lang="ts">
import ProjectInstanceEditor from '../project/ProjectInstanceEditor.vue'
import { computed, ref, toRaw, watch } from 'vue'

import {
  assertPublicBuilderCommandShape,
  cloneBuilderValue,
  executeBuilderCommand,
  findBuilderNode,
  type PublicBuilderCommand,
} from '../core/commands'
import { builderT } from '../builderI18n'
import { componentDescriptorsAgree } from '../core/registry'
import type {
  BreakpointId,
  BuilderEffectConfig,
  BuilderJsonValue,
  BuilderNode,
  DataBinding,
  ResponsiveValue,
} from '../core/types'
import type {
  InspectorField,
  InspectorGroup,
  TemplatePackage,
} from '../packages/types'
import { capabilityFor } from '../session/capabilities'
import DataBindingField from './DataBindingField.vue'
import InspectorFieldControl from './InspectorField.vue'
import ResponsiveField from './ResponsiveField.vue'
import StructuredInspectorField from './StructuredInspectorField.vue'
import { dataBindingOptions, dataBindingsEqual } from './dataBindings'
import { inspectorValuesEqual, parseInspectorDraft, resolveResponsiveValue } from './value'

const props = defineProps<{
  document: import('../core/types').BuilderDocument
  templatePackage: TemplatePackage
  selectedNodeId?: string
  breakpoint: BreakpointId
}>()

const emit = defineEmits<{
  dispatch: [command: Extract<PublicBuilderCommand, {
    type: 'UpdateProps' | 'UpdateResponsiveValue' | 'BindDataSource' | 'UpdateVisibility' | 'UpdateEffects'
  }>]
}>()

type InspectorCommand = Extract<PublicBuilderCommand, {
  type: 'UpdateProps' | 'UpdateResponsiveValue' | 'BindDataSource' | 'UpdateVisibility' | 'UpdateEffects'
}>
type StructuredInspectorField = Extract<InspectorField, { kind: 'asset' | 'object' | 'list' }>

function isStructuredField(field: InspectorField): field is StructuredInspectorField {
  return field.kind === 'asset' || field.kind === 'object' || field.kind === 'list'
}

const errorMessage = ref('')
const groupOrder: InspectorGroup[] = [
  'content', 'layout', 'style', 'responsive', 'motion', 'data',
  'accessibility', 'advanced',
]
const groupLabels = computed<Record<InspectorGroup, string>>(() => ({
  content: builderT('builder.inspector.group.content'),
  layout: builderT('builder.inspector.group.layout'),
  style: builderT('builder.inspector.group.style'),
  responsive: builderT('builder.inspector.group.responsive'),
  motion: builderT('builder.inspector.group.motion'),
  data: builderT('builder.inspector.group.data'),
  accessibility: builderT('builder.inspector.group.accessibility'),
  advanced: builderT('builder.inspector.group.advanced'),
}))

const selectedNode = computed(() =>
  props.selectedNodeId === undefined
    ? undefined
    : findBuilderNode(props.document, props.selectedNodeId),
)

const descriptorState = computed(() => {
  const node = selectedNode.value
  if (node === undefined) return { descriptor: undefined, error: '' }
  const registry = toRaw(props.templatePackage.components)
  const registered = registry.get(node.componentType, node.componentVersion)
  const editor = props.templatePackage.editorComponents.get(node.componentType)
  if (
    registered === undefined || editor === undefined ||
    editor.version !== node.componentVersion ||
    !componentDescriptorsAgree(registered, toRaw(editor))
  ) {
    return { descriptor: undefined, error: builderT('builder.inspector.versionUnavailable') }
  }
  return { descriptor: editor, error: '' }
})

const groups = computed(() => {
  const fields = descriptorState.value.descriptor?.inspector ?? []
  const fieldsByGroup = new Map<InspectorGroup, InspectorField[]>()
  for (const field of fields) {
    const current = fieldsByGroup.get(field.group)
    if (current === undefined) fieldsByGroup.set(field.group, [field])
    else current.push(field)
  }
  return groupOrder
    .map((group) => ({ group, label: groupLabels.value[group], fields: fieldsByGroup.get(group) ?? [] }))
    .filter((group) => group.fields.length > 0)
})

function capabilityReason(field: InspectorField): string {
  const capability = capabilityFor(props.breakpoint)[field.capability]
  if (capability === true || capability === 'limited' && field.target.type === 'UpdateResponsiveValue') return ''
  return field.capability === 'layout'
    ? builderT('builder.inspector.layoutUnsupported')
    : builderT('builder.inspector.contentUnsupported')
}

function bindingOptions(field: InspectorField) {
  if (field.target.type !== 'BindDataSource') return []
  const schema = descriptorState.value.descriptor?.propertySchemas[field.target.property]
  if (schema === undefined) return []
  return dataBindingOptions(props.document.dataSources, schema, field.target.sourceId, props.templatePackage.catalog.assets)
}

function currentBinding(field: InspectorField, node: BuilderNode): DataBinding | undefined {
  if (field.target.type !== 'BindDataSource') return undefined
  return node.bindings[field.target.property]
}

function breakpointKey(breakpoint: BreakpointId): 'base' | 'tablet' | 'desktop' {
  return breakpoint === 'mobile' ? 'base' : breakpoint
}

function responsiveValue(field: InspectorField, node: BuilderNode): ResponsiveValue<BuilderJsonValue> {
  if (field.target.type !== 'UpdateResponsiveValue') return { base: null }
  const current = node.responsive[field.target.property]
  if (current !== undefined) return current
  const fallback = node.props[field.target.property]
  return { base: fallback ?? null }
}

function fieldValue(field: InspectorField, node: BuilderNode): BuilderJsonValue | undefined {
  const target = field.target
  switch (target.type) {
    case 'UpdateProps':
      return node.props[target.property]
    case 'UpdateResponsiveValue':
      return resolveResponsiveValue(responsiveValue(field, node), props.breakpoint).value
    case 'BindDataSource':
      return node.bindings[target.property]?.path ?? ''
    case 'UpdateVisibility':
      return resolveResponsiveValue(node.visibility, props.breakpoint).value
    case 'UpdateEffects': {
      const effect = node.effects.find((candidate) => candidate.id === target.effectId)
      if (effect === undefined) return undefined
      if (target.property === 'enabled') return effect.enabled
      if (target.property === 'intensity') return effect.intensity
      return target.option === undefined ? undefined : effect.options[target.option]
    }
  }
}

function withUpdatedEffect(
  node: BuilderNode,
  field: InspectorField,
  value: string | number | boolean,
): BuilderEffectConfig[] {
  if (field.target.type !== 'UpdateEffects') throw new Error('unsupported_target')
  const target = field.target
  const found = node.effects.some((effect) => effect.id === target.effectId)
  if (!found) {
    if (target.property !== 'enabled' || typeof value !== 'boolean') throw new Error('missing_effect')
    return value
      ? [...node.effects.map((effect) => cloneBuilderValue(effect)), {
          id: target.effectId, enabled: true, intensity: 'medium', options: {},
        }]
      : node.effects.map((effect) => cloneBuilderValue(effect))
  }
  if (target.property === 'enabled' && value === false) {
    return node.effects.filter((effect) => effect.id !== target.effectId).map((effect) => cloneBuilderValue(effect))
  }
  return node.effects.map((effect) => {
    const cloned = cloneBuilderValue(effect)
    if (effect.id !== target.effectId) return cloned
    if (target.property === 'enabled') {
      if (typeof value !== 'boolean') throw new Error('invalid_effect_value')
      cloned.enabled = value
    } else if (target.property === 'intensity') {
      if (value !== 'low' && value !== 'medium' && value !== 'high') throw new Error('invalid_effect_value')
      cloned.intensity = value
    } else {
      if (target.option === undefined) throw new Error('invalid_effect_option')
      cloned.options[target.option] = value
    }
    return cloned
  })
}

function commandFor(
  field: InspectorField,
  value: BuilderJsonValue,
  breakpoint = props.breakpoint,
): InspectorCommand {
  const node = selectedNode.value
  if (node === undefined) throw new Error('missing_node')
  const target = field.target
  switch (target.type) {
    case 'UpdateProps':
      return { type: 'UpdateProps', nodeId: node.id, patch: { [target.property]: value } }
    case 'UpdateResponsiveValue':
      return { type: 'UpdateResponsiveValue', nodeId: node.id, property: target.property, breakpoint, value }
    case 'BindDataSource': {
      const hasBindingValue = typeof value === 'string' && value.length > 0
      if (hasBindingValue && !Object.hasOwn(props.document.dataSources, target.sourceId)) {
        throw new Error('missing_data_source')
      }
      return {
        type: 'BindDataSource', nodeId: node.id, property: target.property,
        binding: hasBindingValue
          ? { sourceId: target.sourceId, path: value }
          : null,
      }
    }
    case 'UpdateVisibility': {
      if (typeof value !== 'boolean') throw new Error('invalid_visibility')
      const visibility = cloneBuilderValue(node.visibility)
      visibility[breakpointKey(breakpoint)] = value
      return { type: 'UpdateVisibility', nodeId: node.id, visibility }
    }
    case 'UpdateEffects':
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
        throw new Error('invalid_effect_value')
      }
      return { type: 'UpdateEffects', nodeId: node.id, effects: withUpdatedEffect(node, field, value) }
  }
}

function currentEditableField(field: InspectorField): InspectorField {
  const descriptor = descriptorState.value.descriptor
  if (selectedNode.value === undefined || descriptor === undefined) throw new Error('missing_field_context')
  const current = descriptor.inspector.find((candidate) => candidate.key === field.key)
  if (current === undefined || !inspectorValuesEqual(current, field)) throw new Error('stale_field')
  if (capabilityReason(current) !== '') throw new Error('field_disabled')
  return current
}

function rejectFieldCommand(): void {
  errorMessage.value = builderT('builder.inspector.applyError')
}

function validateAndDispatch(command: InspectorCommand): void {
  try {
    assertPublicBuilderCommandShape(command)
    executeBuilderCommand(props.document, toRaw(props.templatePackage.components), command)
    errorMessage.value = ''
    emit('dispatch', command)
  } catch {
    errorMessage.value = builderT('builder.inspector.applyError')
  }
}

function commitField(field: InspectorField, value: string | number | boolean): void {
  try {
    const current = currentEditableField(field)
    if (current.target.type === 'BindDataSource') throw new Error('invalid_binding_control')
    const parsed = parseInspectorDraft(current, value)
    if (!parsed.ok) throw new Error('invalid_field_value')
    validateAndDispatch(commandFor(current, parsed.value))
  } catch {
    rejectFieldCommand()
  }
}

function commitStructured(field: InspectorField, value: BuilderJsonValue): void {
  try {
    const current = currentEditableField(field)
    if (current.target.type !== 'UpdateProps' || !['asset', 'object', 'list'].includes(current.kind)) {
      throw new Error('invalid_structured_target')
    }
    validateAndDispatch(commandFor(current, value))
  } catch { rejectFieldCommand() }
}

function structuredSchema(field: InspectorField) {
  if (field.target.type !== 'UpdateProps') return undefined
  return descriptorState.value.descriptor?.propertySchemas[field.target.property]
}

function commitBinding(field: InspectorField, binding: DataBinding | null): void {
  try {
    const current = currentEditableField(field)
    if (current.target.type !== 'BindDataSource') throw new Error('invalid_binding_target')
    if (binding !== null && !bindingOptions(current).some((option) => dataBindingsEqual(option.binding, binding))) {
      throw new Error('stale_binding_option')
    }
    const node = selectedNode.value
    if (node === undefined) throw new Error('missing_node')
    validateAndDispatch({
      type: 'BindDataSource',
      nodeId: node.id,
      property: current.target.property,
      binding,
    })
  } catch {
    rejectFieldCommand()
  }
}

function commitResponsive(
  field: InspectorField,
  breakpoint: BreakpointId,
  value: string | number | boolean,
): void {
  try {
    if (breakpoint !== props.breakpoint) throw new Error('stale_breakpoint')
    const current = currentEditableField(field)
    if (current.target.type !== 'UpdateResponsiveValue') throw new Error('invalid_responsive_target')
    const parsed = parseInspectorDraft(current, value)
    if (!parsed.ok) throw new Error('invalid_field_value')
    validateAndDispatch(commandFor(current, parsed.value, breakpoint))
  } catch {
    rejectFieldCommand()
  }
}

function clearResponsive(field: InspectorField, breakpoint: Exclude<BreakpointId, 'mobile'>): void {
  try {
    if (breakpoint !== props.breakpoint) throw new Error('stale_breakpoint')
    const current = currentEditableField(field)
    const node = selectedNode.value
    if (node === undefined || current.target.type !== 'UpdateResponsiveValue') {
      throw new Error('invalid_responsive_target')
    }
    validateAndDispatch({
      type: 'UpdateResponsiveValue',
      nodeId: node.id,
      property: current.target.property,
      breakpoint,
      clear: true,
    })
  } catch {
    rejectFieldCommand()
  }
}

watch(
  [
    () => props.selectedNodeId,
    () => props.breakpoint,
    () => props.templatePackage,
    () => descriptorState.value.descriptor,
  ],
  () => { errorMessage.value = '' },
)
</script>

<template>
  <aside class="builder-inspector" aria-labelledby="builder-inspector-title">
    <h2 id="builder-inspector-title" class="builder-inspector__title">{{ builderT('builder.inspector.title') }}</h2>
    <p v-if="selectedNodeId === undefined" class="builder-inspector__empty" role="status">
      {{ builderT('builder.inspector.selectPrompt') }}
    </p>
    <p v-else-if="selectedNode === undefined" class="builder-inspector__error" role="alert">
      {{ builderT('builder.inspector.notFound') }}
    </p>
    <p v-else-if="descriptorState.error" class="builder-inspector__error" role="alert">
      {{ descriptorState.error }}
    </p>
    <ProjectInstanceEditor
      v-else-if="selectedNode.componentType === 'project.instance'"
      :node="selectedNode"
      :document="document"
      :template-package="templatePackage"
      @dispatch="emit('dispatch', $event)"
    />
    <template v-else>
      <p v-if="errorMessage" class="builder-inspector__error" role="alert">
        {{ errorMessage }}
      </p>
      <p v-if="groups.length === 0" class="builder-inspector__empty" role="status">
        {{ builderT('builder.inspector.empty') }}
      </p>
      <section
        v-for="group in groups"
        :key="group.group"
        class="builder-inspector__group"
        :aria-labelledby="`builder-inspector-group-${group.group}`"
      >
        <h3 :id="`builder-inspector-group-${group.group}`" class="builder-inspector__group-title">
          {{ group.label }}
        </h3>
        <div class="builder-inspector__fields">
          <ResponsiveField
            v-for="field in group.fields.filter((candidate) => candidate.target.type === 'UpdateResponsiveValue')"
            :key="`${selectedNode!.id}:${breakpoint}:${field.key}`"
            :field="field"
            :breakpoint="breakpoint"
            :value="responsiveValue(field, selectedNode!)"
            :disabled="capabilityReason(field) !== ''"
            :disabled-reason="capabilityReason(field)"
            @commit="(targetBreakpoint, value) => commitResponsive(field, targetBreakpoint, value)"
            @clear="clearResponsive(field, $event)"
          />
          <DataBindingField
            v-for="field in group.fields.filter((candidate) => candidate.target.type === 'BindDataSource')"
            :key="`${selectedNode!.id}:${field.key}`"
            :field="field"
            :model-value="currentBinding(field, selectedNode!)"
            :options="bindingOptions(field)"
            :disabled="capabilityReason(field) !== ''"
            :disabled-reason="capabilityReason(field)"
            @commit="commitBinding(field, $event)"
          />
          <InspectorFieldControl
            v-for="field in group.fields.filter((candidate) => candidate.target.type !== 'UpdateResponsiveValue' && candidate.target.type !== 'BindDataSource' && !['asset', 'object', 'list'].includes(candidate.kind))"
            :key="`${selectedNode!.id}:${field.key}`"
            :field="field"
            :model-value="fieldValue(field, selectedNode!)"
            :disabled="capabilityReason(field) !== ''"
            :disabled-reason="capabilityReason(field)"
            @commit="commitField(field, $event)"
          />
          <StructuredInspectorField
            v-for="field in group.fields.filter(isStructuredField)"
            :key="`${selectedNode!.id}:${field.key}`"
            :field="field"
            :schema="structuredSchema(field)!"
            :model-value="fieldValue(field, selectedNode!)"
            :assets="templatePackage.catalog.assets"
            :disabled="capabilityReason(field) !== ''"
            @commit="commitStructured(field, $event)"
          />
        </div>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.builder-inspector {
  display: grid;
  align-content: start;
  gap: 0.75rem;
  min-width: 0;
  color: var(--builder-panel-text, #29313d);
}

.builder-inspector__title,
.builder-inspector__group-title,
.builder-inspector__empty,
.builder-inspector__error {
  margin: 0;
}

.builder-inspector__title {
  font-size: 1rem;
}

.builder-inspector__group {
  display: grid;
  gap: 0.625rem;
  padding-block: 0.625rem;
  border-top: 1px solid var(--builder-muted-border, #c6ccd5);
}

.builder-inspector__group-title {
  font-size: 0.8125rem;
  letter-spacing: 0.04em;
}

.builder-inspector__fields {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
}

.builder-inspector__empty {
  color: var(--builder-muted-text, #5c6675);
}

.builder-inspector__error {
  color: var(--builder-error-text, #8f2630);
  font-size: 0.8125rem;
}

@media (max-width: 48rem) {
  .builder-inspector {
    width: 100%;
  }
}
</style>
