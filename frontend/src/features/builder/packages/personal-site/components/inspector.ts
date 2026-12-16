import type { ComponentPropertySchema } from '../../../core/registry'
import type { ResponsiveValue } from '../../../core/types'
import type { InspectorField } from '../../types'

export function propertyField(property: string, schema: ComponentPropertySchema, label = property): InspectorField {
  const base = {
    key: `property-${property}`,
    label,
    group: 'content' as const,
    capability: 'content' as const,
    target: { type: 'UpdateProps' as const, property },
  }
  switch (schema.kind) {
    case 'text': return { ...base, kind: 'text', required: schema.required, maxLength: schema.maxLength }
    case 'number': return { ...base, kind: 'number', min: schema.min, max: schema.max, step: 1 }
    case 'boolean': return { ...base, kind: 'boolean' }
    case 'enum': return { ...base, kind: 'select', options: schema.values.map((value) => ({ label: value, value })) }
    case 'asset': return { ...base, kind: 'asset', group: 'style' }
    case 'object': return { ...base, kind: 'object' }
    case 'list': return { ...base, kind: 'list', group: 'data' }
  }
}

/** Builds the common, package-owned editing contract for every personal component. */
export function personalComponentInspector(options: {
  propertySchemas: Record<string, ComponentPropertySchema>
  bindingProperty: string
  columns: ResponsiveValue<number>
  effects: string[]
}): InspectorField[] {
  const properties = Object.entries(options.propertySchemas).map(([property, schema]) => propertyField(property, schema))
  const bindingSchema = options.propertySchemas[options.bindingProperty]
  if (bindingSchema === undefined || bindingSchema.kind !== 'text') throw new Error('Personal binding property must use a text schema')
  const columnValues = Object.values(options.columns)
  const maxColumns = Math.max(12, ...columnValues)
  return [
    ...properties,
    {
      kind: 'text', key: `binding-${options.bindingProperty}`, label: `${options.bindingProperty} data`,
      required: bindingSchema.required, maxLength: bindingSchema.maxLength,
      group: 'data', capability: 'content',
      target: { type: 'BindDataSource', property: options.bindingProperty, sourceId: 'identity' },
    },
    {
      kind: 'number', key: 'responsive-columns', label: 'Columns', min: 1, max: maxColumns, step: 1,
      group: 'responsive', capability: 'layout',
      target: { type: 'UpdateResponsiveValue', property: 'columns' },
    },
    {
      kind: 'boolean', key: 'responsive-visibility', label: 'Visible',
      group: 'responsive', capability: 'layout', target: { type: 'UpdateVisibility' },
    },
    ...options.effects.map((effectId): InspectorField => ({
      kind: 'boolean', key: `effect-${effectId}`, label: effectId,
      group: 'motion', capability: 'layout',
      target: { type: 'UpdateEffects', effectId, property: 'enabled' },
    })),
  ]
}
