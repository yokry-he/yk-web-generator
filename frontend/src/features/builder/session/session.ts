import { computed, shallowRef, type ComputedRef } from 'vue'

import { BuilderApiError } from '../api/types'
import type { BuilderDocumentEnvelope } from '../api/types'
import {
  assertPublicBuilderCommandShape,
  cloneBuilderValue,
  type BuilderCommand,
} from '../core/commands'
import { BuilderHistory } from '../core/history'
import type { ComponentRegistry } from '../core/registry'
import type { BuilderDocument } from '../core/types'
import { validateBuilderDocument } from '../core/validation'
import { createAutosaveScheduler, RETRY_DELAYS_MS } from './autosave'
import {
  clearRecovery,
  BuilderRecoveryError,
  loadRecovery,
  recoveryBatches,
  recoveryPayloadFromBatches,
  saveRecovery,
  type RecoveryStorage,
  type BuilderRecoveryPayload,
} from './recovery'
import { BuilderSessionError, BuilderSessionTransportError } from './types'
import type {
  BuilderBatchScope,
  BuilderConflict,
  BuilderLogicalBatch,
  BuilderSessionApi,
  BuilderSessionState,
  PublicBuilderCommand,
} from './types'

export type { BuilderSessionApi } from './types'

const repositoryIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
const builderEtagPattern = /^builder-([A-Za-z0-9][A-Za-z0-9_-]{0,63})-r(0|[1-9][0-9]*)$/
const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

interface CryptoSource {
  randomUUID?: () => string
  getRandomValues?: <T extends ArrayBufferView>(array: T) => T
}

export interface CreateBuilderSessionOptions {
  api: BuilderSessionApi
  registry: ComponentRegistry
  storage: RecoveryStorage
  debounceMs?: number
  sleep?: (delayMs: number) => Promise<void>
  now?: () => number
  crypto?: CryptoSource
  onOperationError?: (error: unknown) => void
}

export interface BuilderSession {
  readonly state: ComputedRef<BuilderSessionState>
  readonly canUndo: ComputedRef<boolean>
  readonly canRedo: ComputedRef<boolean>
  dispatch(command: BuilderCommand): void
  undo(): void
  redo(): void
  flush(): Promise<void>
  retry(): Promise<void>
  recovery(): BuilderRecoveryPayload | null
  dispose(): void
}

function validateEnvelope(
  envelope: BuilderDocumentEnvelope,
  registry: ComponentRegistry,
  expectedDocumentId?: string,
): BuilderDocumentEnvelope {
  const owned = cloneBuilderValue(envelope)
  if (!repositoryIdPattern.test(owned.document.id) || (expectedDocumentId !== undefined && owned.document.id !== expectedDocumentId)) throw new Error('Builder session document identity is invalid')
  if (!Number.isSafeInteger(owned.revision) || owned.revision < 0 || owned.document.revision !== owned.revision) throw new Error('Builder session revision is invalid')
  const etag = builderEtagPattern.exec(owned.etag)
  if (etag === null || etag[1] !== owned.document.id || Number(etag[2]) !== owned.revision) throw new Error('Builder session ETag is inconsistent')
  if (typeof owned.requestId !== 'string') throw new Error('Builder session request ID is invalid')
  const pageIds = new Set(owned.document.pages.map((page) => page.id))
  if (Object.keys(owned.pageRevisions).length !== pageIds.size) throw new Error('Builder session page revisions are inconsistent')
  for (const [pageId, revision] of Object.entries(owned.pageRevisions)) {
    if (!pageIds.has(pageId) || !Number.isSafeInteger(revision) || revision < 0) throw new Error('Builder session page revisions are inconsistent')
  }
  const errors = validateBuilderDocument(owned.document, registry)
  if (errors.length > 0) throw new Error(`Builder session document is invalid: ${errors[0]!.message}`)
  return owned
}

function pageForNode(document: BuilderDocument, nodeId: string): string {
  for (const page of document.pages) {
    const stack = [page.root]
    while (stack.length > 0) {
      const node = stack.pop()!
      if (node.id === nodeId) return page.id
      for (const children of Object.values(node.children)) stack.push(...children)
    }
  }
  throw new Error(`Builder node ${nodeId} does not exist`)
}

function documentHasNode(document: BuilderDocument, nodeId: string): boolean {
  try {
    pageForNode(document, nodeId)
    return true
  } catch {
    return false
  }
}

function pageExists(document: BuilderDocument, pageId: string): void {
  if (!document.pages.some((page) => page.id === pageId)) throw new Error(`Builder page ${pageId} does not exist`)
}

function classifyScope(document: BuilderDocument, command: PublicBuilderCommand): BuilderBatchScope {
  switch (command.type) {
    case 'SaveProjectComponent': return { kind: 'components' }
    case 'ApplyTheme': return { kind: 'theme' }
    case 'AddPage': return { kind: 'page-set' }
    case 'MovePage':
    case 'RemovePage': pageExists(document, command.pageId); return { kind: 'page-set' }
    case 'UpdatePage':
      pageExists(document, command.pageId)
      return document.pages.every((page, index) => page.sortOrder === index)
        ? { kind: 'page', pageId: command.pageId }
        : { kind: 'page-set' }
    case 'InsertNode': return { kind: 'page', pageId: pageForNode(document, command.parentId) }
    case 'MoveNode': {
      const source = pageForNode(document, command.nodeId)
      if (pageForNode(document, command.parentId) !== source) throw new Error('Cross-page MoveNode is not public')
      return { kind: 'page', pageId: source }
    }
    case 'WrapNodes': {
      const pageId = pageForNode(document, command.parentId)
      for (const nodeId of command.nodeIds) {
        if (pageForNode(document, nodeId) !== pageId) throw new Error('Cross-page WrapNodes is not public')
      }
      return { kind: 'page', pageId }
    }
    default: return { kind: 'page', pageId: pageForNode(document, command.nodeId) }
  }
}

function sameScope(left: BuilderBatchScope, right: BuilderBatchScope): boolean {
  return left.kind === right.kind && (left.kind !== 'page' || right.kind === 'page' && left.pageId === right.pageId)
}

function pendingCommands(batches: BuilderLogicalBatch[]): PublicBuilderCommand[] {
  return batches.flatMap((batch) => batch.commands.map((command) => cloneBuilderValue(command)))
}

function buildHistory(document: BuilderDocument, registry: ComponentRegistry, commands: PublicBuilderCommand[]): BuilderHistory {
  const history = new BuilderHistory(document, registry)
  for (const command of commands) history.apply(command)
  return history
}

function nodeMetadata(batch: BuilderLogicalBatch): string | undefined {
  const ids = new Set<string>()
  for (const command of batch.commands) {
    if ('nodeId' in command) ids.add(command.nodeId)
  }
  return ids.size === 1 ? [...ids][0] : undefined
}

function isRetryable(error: unknown): boolean {
  if (error instanceof BuilderApiError) return error.status >= 500 && error.status <= 599 || error.status === 0 && error.code === 'network_error'
  return false
}

function transportError(error: unknown): BuilderSessionTransportError {
  return error instanceof BuilderApiError
    ? new BuilderSessionTransportError(error.status, error.code, error.requestId)
    : new BuilderSessionTransportError(0, 'transport_error', '')
}

function asPublicCommand(command: BuilderCommand): PublicBuilderCommand {
  assertPublicBuilderCommandShape(command)
  return cloneBuilderValue(command)
}

function createSessionId(source: CryptoSource, used: Set<string>): string {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    let uuid: string | undefined
    try {
      if (typeof source.randomUUID === 'function') uuid = source.randomUUID()
      else if (typeof source.getRandomValues === 'function') {
        const bytes = new Uint8Array(16)
        source.getRandomValues(bytes)
        bytes[6] = (bytes[6]! & 0x0f) | 0x40
        bytes[8] = (bytes[8]! & 0x3f) | 0x80
        const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('')
        uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
      } else throw new Error('Secure crypto is required for builder session IDs')
    } catch {
      continue
    }
    if (!uuidV4Pattern.test(uuid)) continue
    const id = `bses_${uuid}`
    if (!used.has(id)) { used.add(id); return id }
  }
  throw new BuilderSessionError('builder_session_id_generation_failed')
}

export function createBuilderSession(options: CreateBuilderSessionOptions): BuilderSession {
  let actorId: string
  let initial: BuilderDocumentEnvelope
  try {
    actorId = options.api.actorId
    if (typeof actorId !== 'string' || actorId.trim() === '') throw new Error('invalid actor')
    initial = validateEnvelope(options.api.initial, options.registry)
    if (initial.document.pages.length === 0) throw new Error('missing page')
  } catch {
    throw new BuilderSessionError('builder_session_invalid_initial')
  }
  const sleep = options.sleep ?? ((delayMs) => new Promise<void>((resolve) => setTimeout(resolve, delayMs)))
  const now = options.now ?? Date.now
  const cryptoSource = options.crypto ?? globalThis.crypto
  if (cryptoSource === undefined) throw new Error('Secure crypto is required for builder sessions')
  const usedIds = new Set<string>()
  const recoveredExactBatches = new WeakSet<BuilderLogicalBatch>()
  let sessionId = createSessionId(cryptoSource, usedIds)
  let batches: BuilderLogicalBatch[] = []
  let recoveredHistory: BuilderHistory | undefined
  let recoveredRebaseBlocked = false
  const recovered = loadRecovery(options.storage, { actorId, documentId: initial.document.id, now: now() })
  if (recovered !== null) {
    sessionId = recovered.sessionId
    usedIds.clear()
    usedIds.add(sessionId)
    batches = recoveryBatches(recovered)
    if (batches[0]?.frozen) recoveredExactBatches.add(batches[0])
    for (const batch of batches) usedIds.add(batch.idempotencyKey)
    try {
      recoveredHistory = new BuilderHistory(initial.document, options.registry)
      for (const batch of batches) {
        for (const command of batch.commands) {
          const actualScope = classifyScope(recoveredHistory.document, command)
          if (!sameScope(actualScope, batch.scope)) throw new Error('scope mismatch')
          recoveredHistory.apply(command)
        }
      }
    } catch {
      // The payload has already passed storage/schema/security validation.
      // Failure against a newer canonical document is a semantic rebase block,
      // not evidence that the persisted recovery is corrupt.
      recoveredHistory = undefined
      recoveredRebaseBlocked = true
    }
  }
  let history = recoveredRebaseBlocked
    ? new BuilderHistory(initial.document, options.registry)
    : recoveredHistory ?? buildHistory(initial.document, options.registry, pendingCommands(batches))
  const internalState = shallowRef<BuilderSessionState>({
    acknowledged: cloneBuilderValue(initial.document),
    optimistic: history.document,
    acknowledgedRevision: initial.revision,
    pageRevisions: cloneBuilderValue(initial.pageRevisions),
    etag: initial.etag,
    status: batches.length === 0 ? 'saved' : 'error',
    selectedPageId: initial.document.pages[0]!.id,
    selectedNodeId: null,
    conflict: null,
    rebaseBlocked: recoveredRebaseBlocked,
  })
  const queueVersion = shallowRef(0)
  let redoCommands: Array<{ command: PublicBuilderCommand; scope: BuilderBatchScope }> = []
  let activeFlush: Promise<void> | null = null
  let disposed = false
  let cleanupPending = false
  let terminalError: unknown = recoveredRebaseBlocked
    ? new BuilderSessionError('builder_session_rebase_failed')
    : undefined
  let rebaseBlocked = recoveredRebaseBlocked
  const scheduler = createAutosaveScheduler(options.debounceMs ?? 500)

  function scheduleFlush(): void {
    scheduler.schedule(async () => {
      try {
        await flush()
      } catch (error) {
        options.onOperationError?.(error)
        throw error
      }
    })
  }

  const state = computed(() => cloneBuilderValue(internalState.value))
  const canUndo = computed(() => {
    void queueVersion.value
    return batches.length > 0 && batches.at(-1)!.frozen === false
  })
  const canRedo = computed(() => {
    void queueVersion.value
    return redoCommands.length > 0 && !batches.some((batch) => batch.frozen)
  })

  function setState(patch: Partial<BuilderSessionState>): void {
    internalState.value = { ...internalState.value, ...patch }
  }

  function payloadFor(queue: BuilderLogicalBatch[]): ReturnType<typeof recoveryPayloadFromBatches> {
    return recoveryPayloadFromBatches({
      actorId,
      documentId: internalState.value.acknowledged.id,
      sessionId,
      baseRevision: internalState.value.acknowledgedRevision,
      pageRevisions: internalState.value.pageRevisions,
      batches: queue,
      timestamp: now(),
    })
  }

  function persist(queue = batches): void {
    if (queue.length === 0) clearRecovery(options.storage, actorId, initial.document.id)
    else saveRecovery(options.storage, payloadFor(queue))
  }

  function appendToQueue(queue: BuilderLogicalBatch[], scope: BuilderBatchScope, command: PublicBuilderCommand): BuilderLogicalBatch[] {
    const candidate = queue.slice()
    const last = candidate.at(-1)
    // Keep enough room for the API request envelope (2 MiB HTTP limit).
    const canAppend = last && !last.frozen && last.commands.length < 100 && sameScope(last.scope, scope)
    if (canAppend && new TextEncoder().encode(JSON.stringify([...last.commands, command])).length < 2 * 1024 * 1024 - 4096) {
      const editable = cloneBuilderValue(last)
      editable.commands.push(command)
      candidate[candidate.length - 1] = editable
    }
    else candidate.push({ idempotencyKey: createSessionId(cryptoSource, usedIds), scope, frozen: false, commands: [command] })
    return candidate
  }

  function dispatch(command: BuilderCommand): void {
    if (disposed) throw new BuilderSessionError('session_disposed')
    if (rebaseBlocked) throw terminalError ?? new BuilderSessionError('builder_session_rebase_failed')
    let publicCommand: PublicBuilderCommand
    let scope: BuilderBatchScope
    let candidateBatches: BuilderLogicalBatch[]
    let candidateHistory: BuilderHistory
    try {
      publicCommand = asPublicCommand(command)
      scope = classifyScope(internalState.value.optimistic, publicCommand)
      candidateBatches = appendToQueue(batches, scope, publicCommand)
      candidateHistory = buildHistory(internalState.value.acknowledged, options.registry, pendingCommands(candidateBatches))
    } catch (error) {
      if (error instanceof BuilderSessionError || error instanceof BuilderRecoveryError) throw error
      throw new BuilderSessionError('builder_session_invalid_command')
    }
    try { persist(candidateBatches) } catch (error) { terminalError = error; setState({ status: 'error' }); throw error }
    batches = candidateBatches
    history = candidateHistory
    redoCommands = []
    queueVersion.value += 1
    setState({ optimistic: history.document, conflict: internalState.value.conflict })
    scheduleFlush()
  }

  function undo(): void {
    if (!canUndo.value) return
    const candidateBatches = batches.slice()
    const last = cloneBuilderValue(candidateBatches.at(-1)!)
    candidateBatches[candidateBatches.length - 1] = last
    const command = last.commands.pop()!
    if (last.commands.length === 0) candidateBatches.pop()
    let candidateHistory: BuilderHistory | undefined
    try {
      candidateHistory = buildHistory(internalState.value.acknowledged, options.registry, pendingCommands(candidateBatches))
    } catch { /* Removing one command may leave an earlier blocked command. */ }
    persist(candidateBatches)
    batches = candidateBatches
    redoCommands.push({ command, scope: last.scope })
    queueVersion.value += 1
    if (candidateHistory === undefined) {
      history = new BuilderHistory(internalState.value.acknowledged, options.registry)
      rebaseBlocked = true
      terminalError = new BuilderSessionError('builder_session_rebase_failed')
      setState({ optimistic: history.document, status: 'error', rebaseBlocked: true })
      return
    }
    history = candidateHistory
    rebaseBlocked = false
    terminalError = undefined
    setState({ optimistic: history.document, status: candidateBatches.length === 0 ? 'saved' : internalState.value.status === 'error' ? 'saved' : internalState.value.status, rebaseBlocked: false })
    if (candidateBatches.length > 0) scheduleFlush()
  }

  function redo(): void {
    if (!canRedo.value) return
    const entry = cloneBuilderValue(redoCommands.at(-1)!)
    const { command, scope } = entry
    const candidateBatches = appendToQueue(batches, scope, command)
    let candidateHistory: BuilderHistory | undefined
    try {
      candidateHistory = buildHistory(internalState.value.acknowledged, options.registry, pendingCommands(candidateBatches))
    } catch { /* Redo may restore the command that caused a blocked rebase. */ }
    persist(candidateBatches)
    batches = candidateBatches
    redoCommands.pop()
    queueVersion.value += 1
    if (candidateHistory === undefined) {
      history = new BuilderHistory(internalState.value.acknowledged, options.registry)
      rebaseBlocked = true
      terminalError = new BuilderSessionError('builder_session_rebase_failed')
      setState({ optimistic: history.document, status: 'error', rebaseBlocked: true })
      return
    }
    history = candidateHistory
    rebaseBlocked = false
    terminalError = undefined
    setState({ optimistic: history.document, rebaseBlocked: false })
    scheduleFlush()
  }

  function freeze(batch: BuilderLogicalBatch): void {
    if (batch.frozen) {
      try {
        if (batch.payload === undefined) throw new Error('missing frozen payload')
        for (const command of batch.payload.commands) assertPublicBuilderCommandShape(command)
      } catch {
        try {
          clearRecovery(options.storage, actorId, initial.document.id)
        } catch (cleanupError) {
          throw cleanupError
        }
        throw new BuilderRecoveryError('recovery_invalid_stored_payload')
      }
      return
    }
    const payload: NonNullable<BuilderLogicalBatch['payload']> = {
      baseRevision: internalState.value.acknowledgedRevision,
      clientSessionId: sessionId,
      commands: cloneBuilderValue(batch.commands),
    }
    if (batch.scope.kind === 'page') {
      const pageRevision = internalState.value.pageRevisions[batch.scope.pageId]
      if (pageRevision === undefined) throw new Error(`Page revision for ${batch.scope.pageId} is missing`)
      payload.pageId = batch.scope.pageId
      payload.basePageRevision = pageRevision
    }
    batch.payload = payload
    batch.etag = internalState.value.etag
    batch.frozen = true
    try {
      persist()
    } catch (error) {
      batch.payload = undefined
      batch.etag = undefined
      batch.frozen = false
      throw error
    }
    queueVersion.value += 1
  }

  async function conflictFor(error: BuilderApiError, batch: BuilderLogicalBatch): Promise<BuilderConflict> {
    let serverRevision = internalState.value.acknowledgedRevision
    try {
      const metadata = await options.api.getDocument(initial.document.id)
      if (Number.isSafeInteger(metadata.revision) && metadata.revision >= 0) serverRevision = metadata.revision
    } catch { /* Metadata is best effort and never replaces local state. */ }
    return {
      code: error.code as BuilderConflict['code'],
      requestId: error.requestId,
      serverRevision,
      ...(batch.scope.kind === 'page' ? { pageId: batch.scope.pageId } : {}),
      ...(nodeMetadata(batch) === undefined ? {} : { nodeId: nodeMetadata(batch) }),
    }
  }

  function adoptAcknowledgement(response: BuilderDocumentEnvelope, batch: BuilderLogicalBatch): void {
    let canonical: BuilderDocumentEnvelope
    try {
      canonical = validateEnvelope(response, options.registry, initial.document.id)
      if (canonical.document.pages.length === 0) throw new Error('Acknowledgement cannot remove every page')
      if (batches[0] !== batch || !batch.frozen || batch.payload === undefined) throw new Error('Acknowledgement does not match the active request')
      if (canonical.revision <= batch.payload.baseRevision) throw new Error('Acknowledgement did not advance the document revision')
      if (batch.scope.kind === 'page') {
        const pageRevision = canonical.pageRevisions[batch.scope.pageId]
        if (pageRevision === undefined || batch.payload.basePageRevision === undefined || pageRevision <= batch.payload.basePageRevision) {
          throw new Error('Acknowledgement did not advance the target page revision')
        }
      }
      if (!recoveredExactBatches.has(batch) && canonical.revision <= internalState.value.acknowledgedRevision) {
        throw new Error('Acknowledgement did not advance the current canonical revision')
      }
    } catch {
      const error = new BuilderSessionError('builder_session_invalid_response')
      terminalError = error
      setState({ status: 'error' })
      throw error
    }
    const later = batches.slice(1)
    const keepCurrentCanonical = recoveredExactBatches.has(batch)
      && canonical.revision <= internalState.value.acknowledgedRevision
    const acknowledged = keepCurrentCanonical
      ? cloneBuilderValue(internalState.value.acknowledged)
      : cloneBuilderValue(canonical.document)
    const acknowledgedPatch: Partial<BuilderSessionState> = {
      acknowledged,
      acknowledgedRevision: keepCurrentCanonical ? internalState.value.acknowledgedRevision : canonical.revision,
      pageRevisions: keepCurrentCanonical ? cloneBuilderValue(internalState.value.pageRevisions) : cloneBuilderValue(canonical.pageRevisions),
      etag: keepCurrentCanonical ? internalState.value.etag : canonical.etag,
      conflict: null,
      selectedPageId: acknowledged.pages.some((page) => page.id === internalState.value.selectedPageId)
        ? internalState.value.selectedPageId
        : acknowledged.pages[0]!.id,
      selectedNodeId: internalState.value.selectedNodeId !== null && documentHasNode(acknowledged, internalState.value.selectedNodeId)
        ? internalState.value.selectedNodeId
        : null,
    }
    let rebased: BuilderHistory
    try {
      rebased = buildHistory(acknowledged, options.registry, pendingCommands(later))
    } catch {
      batches = later
      history = new BuilderHistory(acknowledged, options.registry)
      rebaseBlocked = true
      const error = new BuilderSessionError('builder_session_rebase_failed')
      terminalError = error
      setState({ ...acknowledgedPatch, optimistic: history.document, status: 'error', rebaseBlocked: true })
      queueVersion.value += 1
      try {
        persist(later)
      } catch (persistenceError) {
        terminalError = persistenceError
        throw persistenceError
      }
      throw error
    }
    batches = later
    history = rebased
    rebaseBlocked = false
    setState({ ...acknowledgedPatch, optimistic: history.document, rebaseBlocked: false })
    redoCommands = []
    queueVersion.value += 1
    try {
      persist(later)
      cleanupPending = false
    } catch (error) {
      cleanupPending = false
      if (later.length === 0 && error instanceof BuilderRecoveryError && error.code === 'recovery_cleanup_failed') {
        cleanupPending = true
      }
      terminalError = error
      setState({ status: 'error' })
      throw error
    }
  }

  async function runFlush(): Promise<void> {
    if (internalState.value.status === 'conflict') throw terminalError ?? new Error('Builder session has an unresolved conflict')
    if (disposed) throw new BuilderSessionError('session_disposed')
    if (batches.length === 0 && cleanupPending) {
      try {
        clearRecovery(options.storage, actorId, initial.document.id)
      } catch (error) {
        terminalError = error
        setState({ status: 'error' })
        throw error
      }
      cleanupPending = false
      terminalError = undefined
      setState({ status: 'saved', conflict: null })
      return
    }
    while (batches.length > 0) {
      const batch = batches[0]!
      try { freeze(batch) } catch (error) { setState({ status: 'error' }); terminalError = error; throw error }
      setState({ status: 'saving', conflict: null })
      let response: BuilderDocumentEnvelope | undefined
      let finalError: unknown
      for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
        if (disposed) {
          throw new BuilderSessionError('session_disposed')
        }
        try {
          // BuilderSessionApi does not currently expose AbortSignal. An already
          // in-flight request may settle, but its result is discarded after disposal.
          response = await options.api.applyCommands(initial.document.id, cloneBuilderValue(batch.payload!), batch.etag!, batch.idempotencyKey)
          break
        } catch (error) {
          finalError = error
          if (disposed) {
            throw new BuilderSessionError('session_disposed')
          }
          if (error instanceof BuilderApiError && error.status === 409 && (error.code === 'document_revision_conflict' || error.code === 'page_revision_conflict')) {
            const conflict = await conflictFor(error, batch)
            if (disposed) throw new BuilderSessionError('session_disposed')
            const publicError = transportError(error)
            setState({ status: 'conflict', conflict })
            terminalError = publicError
            persist()
            throw publicError
          }
          if (!isRetryable(error) || attempt === RETRY_DELAYS_MS.length) {
            const publicError = transportError(error)
            setState({ status: 'error' })
            terminalError = publicError
            persist()
            throw publicError
          }
          setState({ status: 'retrying' })
          await sleep(RETRY_DELAYS_MS[attempt]!)
          if (disposed) throw new BuilderSessionError('session_disposed')
        }
      }
      if (response === undefined) throw finalError
      if (disposed) throw new BuilderSessionError('session_disposed')
      try { adoptAcknowledgement(response, batch) } catch (error) { terminalError = error; throw error }
    }
    terminalError = undefined
    setState({ status: 'saved', conflict: null })
  }

  function flush(): Promise<void> {
    scheduler.cancel()
    if (disposed) return Promise.reject(new BuilderSessionError('session_disposed'))
    if (activeFlush !== null) return activeFlush
    if (internalState.value.status === 'error' || internalState.value.status === 'conflict') {
      return Promise.reject(terminalError ?? new Error(`Builder session cannot flush while ${internalState.value.status}`))
    }
    const operation = runFlush()
    activeFlush = operation.finally(() => { activeFlush = null })
    return activeFlush
  }

  function retry(): Promise<void> {
    scheduler.cancel()
    if (disposed && activeFlush === null) return Promise.reject(new BuilderSessionError('session_disposed'))
    if (activeFlush !== null) return activeFlush
    if (internalState.value.status === 'conflict') return Promise.reject(terminalError ?? new Error('Builder session has an unresolved conflict'))
    if (rebaseBlocked) {
      if (batches[0]?.frozen) {
        // A frozen head may already have reached the server before the client
        // crashed. It must be replayed byte-for-byte with its original key,
        // payload, base ETag, and idempotency semantics.
        rebaseBlocked = false
        terminalError = undefined
        setState({ rebaseBlocked: false })
      } else {
        let rebuilt: BuilderHistory
        try {
          rebuilt = buildHistory(internalState.value.acknowledged, options.registry, pendingCommands(batches))
        } catch {
          const error = new BuilderSessionError('builder_session_rebase_failed')
          terminalError = error
          setState({ status: 'error', rebaseBlocked: true })
          return Promise.reject(error)
        }
        history = rebuilt
        rebaseBlocked = false
        terminalError = undefined
        setState({ optimistic: history.document, rebaseBlocked: false })
      }
    }
    const operation = runFlush()
    activeFlush = operation.finally(() => { activeFlush = null })
    return activeFlush
  }

  function dispose(): void {
    disposed = true
    scheduler.cancel()
  }

  function recovery(): BuilderRecoveryPayload | null {
    return batches.length === 0 ? null : payloadFor(batches)
  }

  return { state, canUndo, canRedo, dispatch, undo, redo, flush, retry, recovery, dispose }
}
