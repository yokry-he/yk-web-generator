import type { BreakpointId, BuilderJsonValue, ResponsiveValue } from '../core/types'
import type { InspectorField } from '../packages/types'
import { builderT } from '../builderI18n'

export type InspectorParseResult =
  | { ok: true; value: BuilderJsonValue }
  | { ok: false; error: string }

const STRICT_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

function numberError(field: Extract<InspectorField, { kind: 'number' }>): string {
  return builderT('builder.inspector.validation.number', {
    min: field.min,
    max: field.max,
    step: field.step,
  })
}

function followsStep(value: number, min: number, step: number): boolean {
  const quotient = (value - min) / step
  const nearest = Math.round(quotient)
  const tolerance = Number.EPSILON * 32 * Math.max(1, Math.abs(quotient))
  return Math.abs(quotient - nearest) <= tolerance
}

/** Parses a local control draft without accepting partial or non-finite numbers. */
export function parseInspectorDraft(
  field: InspectorField,
  draft: unknown,
): InspectorParseResult {
  switch (field.kind) {
    case 'text': {
      if (typeof draft !== 'string') return { ok: false, error: builderT('builder.inspector.validation.text') }
      if (field.required && draft.trim().length === 0) {
        return { ok: false, error: builderT('builder.inspector.validation.required', { label: field.label }) }
      }
      if (draft.length > field.maxLength) {
        return { ok: false, error: builderT('builder.inspector.validation.maxLength', {
          label: field.label,
          maxLength: field.maxLength,
        }) }
      }
      return { ok: true, value: draft }
    }
    case 'number': {
      const source = typeof draft === 'number' ? String(draft) : draft
      if (typeof source !== 'string' || !STRICT_NUMBER.test(source.trim())) {
        return { ok: false, error: numberError(field) }
      }
      const value = Number(source)
      if (
        !Number.isFinite(value) ||
        value < field.min ||
        value > field.max ||
        !followsStep(value, field.min, field.step)
      ) {
        return { ok: false, error: numberError(field) }
      }
      return { ok: true, value }
    }
    case 'select':
      return typeof draft === 'string' && field.options.some((option) => option.value === draft)
        ? { ok: true, value: draft }
        : { ok: false, error: builderT('builder.inspector.validation.select', { label: field.label }) }
    case 'boolean':
      return typeof draft === 'boolean'
        ? { ok: true, value: draft }
        : { ok: false, error: builderT('builder.inspector.validation.boolean', { label: field.label }) }
    case 'asset':
      return typeof draft === 'string'
        ? { ok: true, value: draft }
        : { ok: false, error: builderT('builder.inspector.validation.text') }
    case 'object':
      return typeof draft === 'object' && draft !== null && !Array.isArray(draft)
        ? { ok: true, value: draft as Record<string, BuilderJsonValue> }
        : { ok: false, error: builderT('builder.inspector.validation.text') }
    case 'list':
      return Array.isArray(draft)
        ? { ok: true, value: draft as BuilderJsonValue[] }
        : { ok: false, error: builderT('builder.inspector.validation.text') }
  }
}

export function formatInspectorValue(field: InspectorField, value: unknown): string {
  if (field.kind === 'boolean') return value === true ? 'true' : 'false'
  if (field.kind === 'object' || field.kind === 'list') return JSON.stringify(value ?? (field.kind === 'list' ? [] : {}))
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/** Compares JSON-domain values without invoking user-defined serialization. */
export function inspectorValuesEqual(left: unknown, right: unknown): boolean {
  const work: Array<[unknown, unknown]> = [[left, right]]
  while (work.length > 0) {
    const [a, b] = work.pop()!
    if (Object.is(a, b)) continue
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    const aKeys = Object.keys(a)
    const bKeys = Object.keys(b)
    if (aKeys.length !== bKeys.length || aKeys.some((key) => !Object.hasOwn(b, key))) return false
    for (const key of aKeys) work.push([(a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]])
  }
  return true
}

export interface ResolvedResponsiveValue<T> {
  value: T
  source: BreakpointId
  inherited: boolean
}

/** Resolves the mobile-first breakpoint chain without materializing overrides. */
export function resolveResponsiveValue<T extends BuilderJsonValue>(
  value: ResponsiveValue<T>,
  breakpoint: BreakpointId,
): ResolvedResponsiveValue<T> {
  if (breakpoint === 'mobile') return { value: value.base, source: 'mobile', inherited: false }
  if (breakpoint === 'tablet') {
    return Object.hasOwn(value, 'tablet')
      ? { value: value.tablet as T, source: 'tablet', inherited: false }
      : { value: value.base, source: 'mobile', inherited: true }
  }
  if (Object.hasOwn(value, 'desktop')) {
    return { value: value.desktop as T, source: 'desktop', inherited: false }
  }
  if (Object.hasOwn(value, 'tablet')) {
    return { value: value.tablet as T, source: 'tablet', inherited: true }
  }
  return { value: value.base, source: 'mobile', inherited: true }
}
