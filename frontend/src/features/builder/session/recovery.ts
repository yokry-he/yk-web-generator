import { cloneBuilderValue, type BuilderCommand } from '../core/commands'
import type {
  BuilderBatchScope,
  BuilderLogicalBatch,
  PublicBuilderCommand,
} from './types'

export const MAX_RECOVERY_BYTES = 256 * 1024
export const MAX_RECOVERY_AGE_MS = 24 * 60 * 60 * 1000
export const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000

export type BuilderRecoveryErrorCode =
  | 'recovery_invalid_payload'
  | 'recovery_invalid_stored_payload'
  | 'recovery_size_exceeded'
  | 'recovery_expired'
  | 'recovery_storage_failed'
  | 'recovery_cleanup_failed'

const recoveryErrorMessages: Record<BuilderRecoveryErrorCode, string> = {
  recovery_invalid_payload: 'Builder recovery payload is invalid.',
  recovery_invalid_stored_payload: 'Stored builder recovery is invalid.',
  recovery_size_exceeded: 'Builder recovery exceeds the 256 KiB limit.',
  recovery_expired: 'Builder recovery is older than 24 hours.',
  recovery_storage_failed: 'Builder recovery storage is unavailable.',
  recovery_cleanup_failed: 'Builder recovery cleanup failed.',
}

export class BuilderRecoveryError extends Error {
  readonly cause = undefined

  constructor(readonly code: BuilderRecoveryErrorCode) {
    super(recoveryErrorMessages[code])
    this.name = 'BuilderRecoveryError'
  }
}

const repositoryIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const sessionIdPattern = /^bses_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const magicKeys = new Set(['__proto__', 'prototype', 'constructor'])
const publicCommandTypes = new Set([
  'AddPage', 'UpdatePage', 'MovePage', 'RemovePage', 'UpdateVisibility',
  'UpdateEffects', 'InsertNode', 'MoveNode', 'RemoveNode', 'DuplicateNode',
  'WrapNodes', 'UpdateProps', 'UpdateResponsiveValue', 'BindDataSource',
  'ApplyTheme',
])
const publicCommandKeys: Record<string, readonly string[]> = {
  AddPage: ['type', 'page'],
  UpdatePage: ['type', 'pageId', 'patch'],
  MovePage: ['type', 'pageId', 'index'],
  RemovePage: ['type', 'pageId'],
  UpdateVisibility: ['type', 'nodeId', 'visibility'],
  UpdateEffects: ['type', 'nodeId', 'effects'],
  InsertNode: ['type', 'parentId', 'slot', 'index', 'node'],
  MoveNode: ['type', 'nodeId', 'parentId', 'slot', 'index'],
  RemoveNode: ['type', 'nodeId'],
  DuplicateNode: ['type', 'nodeId', 'newIds'],
  WrapNodes: ['type', 'nodeIds', 'parentId', 'slot', 'index', 'wrapper'],
  UpdateProps: ['type', 'nodeId', 'patch', 'removeKeys'],
  UpdateResponsiveValue: ['type', 'nodeId', 'property', 'breakpoint', 'value'],
  BindDataSource: ['type', 'nodeId', 'property', 'binding'],
  ApplyTheme: ['type', 'themeId'],
}

export interface RecoveryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface BuilderRecoveryBatch {
  idempotencyKey: string
  scope: BuilderBatchScope
  frozen: boolean
  commands: PublicBuilderCommand[]
  payload?: {
    baseRevision: number
    pageId?: string
    basePageRevision?: number
    clientSessionId: string
    commands: PublicBuilderCommand[]
  }
  etag?: string
}

export interface BuilderRecoveryPayload {
  version: 1
  actorId: string
  documentId: string
  sessionId: string
  baseRevision: number
  pageRevisions: Record<string, number>
  batches: BuilderRecoveryBatch[]
  timestamp: number
}

export interface RecoveryLoadContext {
  actorId: string
  documentId: string
  now?: number
}

export interface MemoryRecoveryStorage extends RecoveryStorage {
  readonly entries: Map<string, string>
}

export function memoryRecoveryStorage(): MemoryRecoveryStorage {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => { entries.set(key, value) },
    removeItem: (key) => { entries.delete(key) },
  }
}

export function recoveryStorageKey(actorId: string, documentId: string): string {
  return `builder-recovery:v1:${actorId.length}:${actorId}:${documentId.length}:${documentId}`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || magicKeys.has(key)) return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return false
  }
  return true
}

function assertJsonTree(value: unknown, label: string): void {
  const pending = [value]
  const visited = new Set<object>()
  while (pending.length > 0) {
    const current = pending.pop()
    if (current === null || typeof current === 'string' || typeof current === 'boolean') continue
    if (typeof current === 'number' && Number.isFinite(current)) continue
    if (typeof current !== 'object') throw new Error(`${label} must contain JSON values only`)
    if (visited.has(current)) throw new Error(`${label} must not be cyclic`)
    visited.add(current)
    if (Array.isArray(current)) {
      if (Object.keys(current).length !== current.length) throw new Error(`${label} arrays must be dense`)
      pending.push(...current)
      continue
    }
    if (!isPlainRecord(current)) throw new Error(`${label} must contain safe plain objects`)
    pending.push(...Object.values(current))
  }
}

function assertKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${label} has unknown field ${key}`)
  }
}

function assertString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} must be a non-empty string`)
}

function assertRevision(value: unknown, label: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label} must be a non-negative safe integer`)
}

function assertPublicCommand(value: unknown, label: string): asserts value is PublicBuilderCommand {
  if (!isPlainRecord(value)) throw new Error(`${label} must be a plain object`)
  assertString(value.type, `${label}.type`)
  if (!publicCommandTypes.has(value.type)) throw new Error(`${label} must be a public builder command`)
  assertKeys(value, publicCommandKeys[value.type]!, label)
  assertJsonTree(value, label)
  const requireString = (key: string) => assertString(value[key], `${label}.${key}`)
  switch (value.type) {
    case 'AddPage': if (!isPlainRecord(value.page)) throw new Error(`${label}.page must be an object`); break
    case 'UpdatePage': requireString('pageId'); if (!isPlainRecord(value.patch) || Object.keys(value.patch).length === 0) throw new Error(`${label}.patch must be a non-empty object`); break
    case 'MovePage': requireString('pageId'); assertRevision(value.index, `${label}.index`); break
    case 'RemovePage': requireString('pageId'); break
    case 'UpdateVisibility': requireString('nodeId'); if (!isPlainRecord(value.visibility)) throw new Error(`${label}.visibility must be an object`); break
    case 'UpdateEffects': requireString('nodeId'); if (!Array.isArray(value.effects)) throw new Error(`${label}.effects must be an array`); break
    case 'InsertNode': requireString('parentId'); requireString('slot'); assertRevision(value.index, `${label}.index`); if (!isPlainRecord(value.node)) throw new Error(`${label}.node must be an object`); break
    case 'MoveNode': requireString('nodeId'); requireString('parentId'); requireString('slot'); assertRevision(value.index, `${label}.index`); break
    case 'RemoveNode': requireString('nodeId'); break
    case 'DuplicateNode': requireString('nodeId'); if (!isPlainRecord(value.newIds)) throw new Error(`${label}.newIds must be an object`); break
    case 'WrapNodes': if (!Array.isArray(value.nodeIds) || value.nodeIds.length === 0 || !value.nodeIds.every((id) => typeof id === 'string' && id !== '')) throw new Error(`${label}.nodeIds is invalid`); requireString('parentId'); requireString('slot'); assertRevision(value.index, `${label}.index`); if (!isPlainRecord(value.wrapper)) throw new Error(`${label}.wrapper must be an object`); break
    case 'UpdateProps': requireString('nodeId'); if (!isPlainRecord(value.patch)) throw new Error(`${label}.patch must be an object`); if (value.removeKeys !== undefined && (!Array.isArray(value.removeKeys) || !value.removeKeys.every((key) => typeof key === 'string'))) throw new Error(`${label}.removeKeys is invalid`); break
    case 'UpdateResponsiveValue': requireString('nodeId'); requireString('property'); requireString('breakpoint'); if (!Object.hasOwn(value, 'value')) throw new Error(`${label}.value is required`); break
    case 'BindDataSource': requireString('nodeId'); requireString('property'); if (!Object.hasOwn(value, 'binding')) throw new Error(`${label}.binding is required`); break
    case 'ApplyTheme': requireString('themeId'); break
  }
}

function assertScope(value: unknown, label: string): asserts value is BuilderBatchScope {
  if (!isPlainRecord(value)) throw new Error(`${label} must be a plain object`)
  if (value.kind === 'page') {
    assertKeys(value, ['kind', 'pageId'], label)
    assertString(value.pageId, `${label}.pageId`)
  } else if (value.kind === 'page-set' || value.kind === 'theme') {
    assertKeys(value, ['kind'], label)
  } else throw new Error(`${label}.kind is invalid`)
}

function assertCommandScopeShape(command: PublicBuilderCommand, scope: BuilderBatchScope, label: string): void {
  switch (command.type) {
    case 'ApplyTheme':
      if (scope.kind !== 'theme') throw new Error(`${label} requires theme scope`)
      return
    case 'AddPage':
    case 'MovePage':
    case 'RemovePage':
      if (scope.kind !== 'page-set') throw new Error(`${label} requires page-set scope`)
      return
    case 'UpdatePage':
      if (scope.kind === 'theme' || scope.kind === 'page' && scope.pageId !== command.pageId) throw new Error(`${label} has invalid page scope`)
      return
    default:
      if (scope.kind !== 'page') throw new Error(`${label} requires page scope`)
  }
}

function assertBatch(value: unknown, index: number, sessionId: string, documentId: string): asserts value is BuilderRecoveryBatch {
  const label = `recovery.batches[${index}]`
  if (!isPlainRecord(value)) throw new Error(`${label} must be a plain object`)
  assertKeys(value, ['idempotencyKey', 'scope', 'frozen', 'commands', 'payload', 'etag'], label)
  if (!sessionIdPattern.test(String(value.idempotencyKey))) throw new Error(`${label}.idempotencyKey is invalid`)
  assertScope(value.scope, `${label}.scope`)
  const scope = value.scope
  if (typeof value.frozen !== 'boolean') throw new Error(`${label}.frozen must be boolean`)
  if (!Array.isArray(value.commands) || value.commands.length === 0 || value.commands.length > 100) throw new Error(`${label}.commands length is invalid`)
  value.commands.forEach((command, commandIndex) => {
    const commandLabel = `${label}.commands[${commandIndex}]`
    assertPublicCommand(command, commandLabel)
    assertCommandScopeShape(command, scope, commandLabel)
  })
  if (value.frozen) {
    if (!isPlainRecord(value.payload)) throw new Error(`${label}.payload is required when frozen`)
    assertKeys(value.payload, ['baseRevision', 'pageId', 'basePageRevision', 'clientSessionId', 'commands'], `${label}.payload`)
    assertRevision(value.payload.baseRevision, `${label}.payload.baseRevision`)
    if (value.payload.clientSessionId !== sessionId) throw new Error(`${label}.payload.clientSessionId mismatch`)
    if (!Array.isArray(value.payload.commands)) throw new Error(`${label}.payload.commands must be an array`)
    value.payload.commands.forEach((command, commandIndex) => assertPublicCommand(command, `${label}.payload.commands[${commandIndex}]`))
    if (JSON.stringify(value.payload.commands) !== JSON.stringify(value.commands)) throw new Error(`${label}.payload.commands mismatch`)
    assertString(value.etag, `${label}.etag`)
    if (value.etag !== `builder-${documentId}-r${String(value.payload.baseRevision)}`) throw new Error(`${label}.etag does not match its base revision`)
    if (value.scope.kind === 'page') {
      if (value.payload.pageId !== value.scope.pageId) throw new Error(`${label}.payload.pageId does not match page scope`)
      assertRevision(value.payload.basePageRevision, `${label}.payload.basePageRevision`)
    } else if (value.payload.pageId !== undefined || value.payload.basePageRevision !== undefined) {
      throw new Error(`${label} global payload cannot contain page metadata`)
    }
  } else if (value.payload !== undefined || value.etag !== undefined) {
    throw new Error(`${label} unfrozen batch cannot contain a frozen request`)
  }
}

function assertRecoveryPayload(value: unknown, context?: RecoveryLoadContext): asserts value is BuilderRecoveryPayload {
  if (!isPlainRecord(value)) throw new Error('recovery must be a plain object')
  assertKeys(value, ['version', 'actorId', 'documentId', 'sessionId', 'baseRevision', 'pageRevisions', 'batches', 'timestamp'], 'recovery')
  if (value.version !== 1) throw new Error('recovery.version is unsupported')
  assertString(value.actorId, 'recovery.actorId')
  if (!repositoryIdPattern.test(String(value.documentId))) throw new Error('recovery.documentId is invalid')
  if (!sessionIdPattern.test(String(value.sessionId))) throw new Error('recovery.sessionId is invalid')
  assertRevision(value.baseRevision, 'recovery.baseRevision')
  if (!isPlainRecord(value.pageRevisions)) throw new Error('recovery.pageRevisions must be an object')
  for (const [pageId, revision] of Object.entries(value.pageRevisions)) {
    if (!repositoryIdPattern.test(pageId)) throw new Error('recovery page ID is invalid')
    assertRevision(revision, `recovery.pageRevisions.${pageId}`)
  }
  if (!Array.isArray(value.batches) || value.batches.length === 0) throw new Error('recovery.batches must not be empty')
  const identifiers = new Set<string>([value.sessionId as string])
  value.batches.forEach((batch, index) => {
    assertBatch(batch, index, value.sessionId as string, value.documentId as string)
    const key = (batch as BuilderRecoveryBatch).idempotencyKey
    if (identifiers.has(key)) throw new Error('recovery contains duplicate session identifiers')
    identifiers.add(key)
  })
  const frozenIndexes = (value.batches as BuilderRecoveryBatch[])
    .map((batch, index) => batch.frozen ? index : -1)
    .filter((index) => index >= 0)
  if (frozenIndexes.length > 1 || frozenIndexes.some((index) => index !== 0)) throw new Error('recovery frozen batch topology is invalid')
  const frozen = (value.batches as BuilderRecoveryBatch[])[0]
  if (frozen?.frozen) {
    if (frozen.payload!.baseRevision !== value.baseRevision) throw new Error('recovery frozen base revision mismatch')
    if (frozen.scope.kind === 'page' && frozen.payload!.basePageRevision !== (value.pageRevisions as Record<string, number>)[frozen.scope.pageId]) throw new Error('recovery frozen page revision mismatch')
  }
  if (!Number.isSafeInteger(value.timestamp) || (value.timestamp as number) < 0) throw new Error('recovery.timestamp is invalid')
  if (context !== undefined) {
    if (value.actorId !== context.actorId || value.documentId !== context.documentId) throw new Error('recovery owner or document mismatch')
    const now = context.now ?? Date.now()
    if (now - (value.timestamp as number) > MAX_RECOVERY_AGE_MS) throw new Error('recovery is older than 24 hours')
    if ((value.timestamp as number) - now > MAX_FUTURE_CLOCK_SKEW_MS) throw new Error('recovery timestamp is in the future')
  }
}

function serializeBounded(payload: unknown): string {
  assertRecoveryPayload(payload)
  let serialized: string
  try { serialized = JSON.stringify(payload) } catch { throw new Error('recovery cannot be serialized') }
  if (new TextEncoder().encode(serialized).byteLength > MAX_RECOVERY_BYTES) throw new Error('recovery exceeds the 256 KiB limit')
  return serialized
}

export function exportRecovery(payload: BuilderRecoveryPayload): string {
  try {
    return serializeBounded(payload)
  } catch (error) {
    if (error instanceof BuilderRecoveryError) throw error
    if (error instanceof Error && error.message.includes('256 KiB')) throw new BuilderRecoveryError('recovery_size_exceeded')
    throw new BuilderRecoveryError('recovery_invalid_payload')
  }
}

export function saveRecovery(storage: RecoveryStorage, payload: BuilderRecoveryPayload): void {
  const serialized = exportRecovery(payload)
  try {
    storage.setItem(recoveryStorageKey(payload.actorId, payload.documentId), serialized)
  } catch {
    throw new BuilderRecoveryError('recovery_storage_failed')
  }
}

export function loadRecovery(storage: RecoveryStorage, context: RecoveryLoadContext): BuilderRecoveryPayload | null {
  const key = recoveryStorageKey(context.actorId, context.documentId)
  let serialized: string | null
  try {
    serialized = storage.getItem(key)
  } catch {
    throw new BuilderRecoveryError('recovery_storage_failed')
  }
  if (serialized === null) return null
  try {
    if (new TextEncoder().encode(serialized).byteLength > MAX_RECOVERY_BYTES) throw new BuilderRecoveryError('recovery_size_exceeded')
    const parsed: unknown = JSON.parse(serialized)
    assertRecoveryPayload(parsed, context)
    return cloneBuilderValue(parsed)
  } catch (error) {
    try {
      storage.removeItem(key)
    } catch {
      throw new BuilderRecoveryError('recovery_cleanup_failed')
    }
    if (error instanceof BuilderRecoveryError) throw error
    if (error instanceof Error && error.message.includes('24 hours')) throw new BuilderRecoveryError('recovery_expired')
    throw new BuilderRecoveryError('recovery_invalid_stored_payload')
  }
}

export function clearRecovery(storage: RecoveryStorage, actorId: string, documentId: string): void {
  try {
    storage.removeItem(recoveryStorageKey(actorId, documentId))
  } catch {
    throw new BuilderRecoveryError('recovery_cleanup_failed')
  }
}

export function recoveryPayloadFromBatches(input: {
  actorId: string
  documentId: string
  sessionId: string
  baseRevision: number
  pageRevisions: Record<string, number>
  batches: BuilderLogicalBatch[]
  timestamp: number
}): BuilderRecoveryPayload {
  return cloneBuilderValue({ version: 1, ...input })
}

export function recoveryBatches(payload: BuilderRecoveryPayload): BuilderLogicalBatch[] {
  return cloneBuilderValue(payload.batches)
}
