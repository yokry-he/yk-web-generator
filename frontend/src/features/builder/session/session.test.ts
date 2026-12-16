import { afterEach, describe, expect, it, vi } from 'vitest'

import { BuilderApiError } from '../api/types'
import type {
  BuilderDocumentEnvelope,
  CommandBatchPayload,
} from '../api/types'
import {
  cloneBuilderValue,
  executeBuilderCommand,
  findBuilderNode,
  type BuilderCommand,
} from '../core/commands'
import { createBuilderFixture } from '../core/fixtures'
import { createFixtureRegistry } from '../core/registry'
import type { BuilderDocument, BuilderPage } from '../core/types'
import {
  MAX_RECOVERY_BYTES,
  exportRecovery,
  loadRecovery,
  memoryRecoveryStorage,
  recoveryStorageKey,
  saveRecovery,
  type BuilderRecoveryPayload,
  type RecoveryStorage,
} from './recovery'
import { createBuilderSession, type BuilderSessionApi } from './session'

interface CommandCall extends CommandBatchPayload {
  documentId: string
  etag: string
  idempotencyKey: string
}

function envelope(document = createBuilderFixture()): BuilderDocumentEnvelope {
  return {
    document: cloneBuilderValue(document),
    revision: document.revision,
    pageRevisions: Object.fromEntries(document.pages.map((page) => [page.id, 0])),
    etag: `builder-${document.id}-r${document.revision}`,
    requestId: 'req_initial',
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

class FakeBuilderApi implements BuilderSessionApi {
  readonly actorId = 'actor_fixture'
  readonly initial: BuilderDocumentEnvelope
  readonly commandCalls: CommandCall[] = []
  readonly failures: unknown[] = []
  readonly getFailures: unknown[] = []
  readonly deferredResponses: Array<ReturnType<typeof deferred<BuilderDocumentEnvelope>>> = []
  getCalls = 0
  authoritative: BuilderDocumentEnvelope

  constructor(document: BuilderDocument) {
    this.initial = envelope(document)
    this.authoritative = envelope(document)
  }

  async applyCommands(
    documentId: string,
    payload: CommandBatchPayload,
    etag: string,
    idempotencyKey: string,
  ): Promise<BuilderDocumentEnvelope> {
    this.commandCalls.push(cloneBuilderValue({
      documentId,
      ...payload,
      etag,
      idempotencyKey,
    }))
    const failure = this.failures.shift()
    if (failure !== undefined) throw failure
    const waiting = this.deferredResponses.shift()
    if (waiting !== undefined) {
      const response = cloneBuilderValue(await waiting.promise)
      this.authoritative = cloneBuilderValue(response)
      return response
    }

    let document = cloneBuilderValue(this.authoritative.document)
    const touchedPages = new Set<string>()
    for (const command of payload.commands) {
      const before = document
      document = executeBuilderCommand(document, createFixtureRegistry(), command).document
      const pageId = affectedPage(before, command)
      if (pageId !== undefined) touchedPages.add(pageId)
    }
    const revision = this.authoritative.revision + 1
    document.revision = revision
    const pageRevisions = cloneBuilderValue(this.authoritative.pageRevisions)
    for (const pageId of touchedPages) pageRevisions[pageId] = (pageRevisions[pageId] ?? 0) + 1
    for (const page of document.pages) pageRevisions[page.id] ??= 0
    for (const pageId of Object.keys(pageRevisions)) {
      if (!document.pages.some((page) => page.id === pageId)) delete pageRevisions[pageId]
    }
    this.authoritative = {
      document,
      revision,
      pageRevisions,
      etag: `builder-${documentId}-r${revision}`,
      requestId: `req_${revision}`,
    }
    return cloneBuilderValue(this.authoritative)
  }

  async getDocument(): Promise<BuilderDocumentEnvelope> {
    this.getCalls += 1
    const failure = this.getFailures.shift()
    if (failure !== undefined) throw failure
    return cloneBuilderValue(this.authoritative)
  }
}

function affectedPage(document: BuilderDocument, command: BuilderCommand): string | undefined {
  if ('pageId' in command && command.type === 'UpdatePage') return command.pageId
  const nodeId = 'nodeId' in command ? command.nodeId : undefined
  const parentId = 'parentId' in command ? command.parentId : undefined
  for (const page of document.pages) {
    const stack = [page.root]
    while (stack.length > 0) {
      const node = stack.pop()!
      if (node.id === nodeId || node.id === parentId) return page.id
      for (const children of Object.values(node.children)) stack.push(...children)
    }
  }
  return undefined
}

function addSecondPage(document: BuilderDocument): BuilderPage {
  const page = cloneBuilderValue(document.pages[0]!)
  page.id = 'about-page'
  page.key = 'about'
  page.title = 'About'
  page.routePath = '/about'
  page.sortOrder = 1
  page.root.id = 'about-page-root'
  page.root.children.default![0]!.id = 'about-hero-section'
  page.root.children.default![0]!.children.default![0]!.id = 'about-hero-container'
  page.root.children.default![0]!.children.default![0]!.children.default![0]!.id = 'about-hero'
  document.pages.push(page)
  return page
}

function baseRecovery(overrides: Partial<BuilderRecoveryPayload> = {}): BuilderRecoveryPayload {
  return {
    version: 1,
    actorId: 'actor_fixture',
    documentId: 'builder-fixture-v1',
    sessionId: 'bses_11111111-1111-4111-8111-111111111111',
    baseRevision: 0,
    pageRevisions: { 'home-page': 0 },
    batches: [{
      idempotencyKey: 'bses_22222222-2222-4222-8222-222222222222',
      scope: { kind: 'page', pageId: 'home-page' },
      frozen: false,
      commands: [{ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'draft' } }],
    }],
    timestamp: Date.now(),
    ...overrides,
  }
}

async function createFrozenRemoveNodeCrash(storage: RecoveryStorage, later?: BuilderCommand) {
  const api = new FakeBuilderApi(createBuilderFixture())
  const lostResponse = deferred<BuilderDocumentEnvelope>()
  api.deferredResponses.push(lostResponse)
  const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
  session.dispatch({ type: 'RemoveNode', nodeId: 'hero-main' })
  void session.flush()
  await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
  if (later !== undefined) session.dispatch(later)
  const request = cloneBuilderValue(api.commandCalls[0]!)
  const document = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), request.commands[0]!).document
  document.revision = 1
  const receipt: BuilderDocumentEnvelope = {
    document,
    revision: 1,
    pageRevisions: { 'home-page': 1 },
    etag: 'builder-builder-fixture-v1-r1',
    requestId: 'req_old_receipt',
  }
  session.dispose()
  return { api, request, receipt }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('builder session', () => {
  it('exposes an owned recovery snapshot without mutating storage or queue', () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000, now: () => 1234 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'draft' } })
    const before = new Map(storage.entries)
    const first = session.recovery()!
    first.batches[0]!.commands[0] = { type: 'ApplyTheme', themeId: 'changed' }
    expect(session.recovery()).toMatchObject({ timestamp: 1234, batches: [{ commands: [{ type: 'UpdateProps' }] }] })
    expect(storage.entries).toEqual(before)
    session.undo()
    expect(session.recovery()).toBeNull()
  })
  it('keeps responsive clear commands saveable through optimistic undo and redo', () => {
    const document = createBuilderFixture()
    findBuilderNode(document, 'hero-main')!.responsive.gap = { base: 8, tablet: 16 }
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(document)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap', breakpoint: 'tablet', clear: true })
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.responsive.gap).toEqual({ base: 8 })
    session.undo()
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.responsive.gap).toEqual({ base: 8, tablet: 16 })
    session.redo()
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.responsive.gap).toEqual({ base: 8 })
    session.dispose()
  })

  it('batches commands and acknowledges one revision once', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 0 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'One' } })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'Two' } })
    await session.flush()
    expect(api.commandCalls[0]!.commands).toHaveLength(2)
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 1 })
  })

  it('reuses the exact frozen request across network and 5xx retries', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    api.failures.push(
      new BuilderApiError(0, 'network_error', 'offline', 'req_network'),
      new BuilderApiError(503, 'internal_error', 'busy', 'req_503'),
    )
    const sleeps: number[] = []
    const session = createBuilderSession({
      api,
      registry: createFixtureRegistry(),
      storage: memoryRecoveryStorage(),
      debounceMs: 60_000,
      sleep: async (delay) => { sleeps.push(delay) },
    })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'retry' } })
    await session.flush()
    expect(sleeps).toEqual([250, 500])
    expect(api.commandCalls).toHaveLength(3)
    expect(api.commandCalls[1]).toEqual(api.commandCalls[0])
    expect(api.commandCalls[2]).toEqual(api.commandCalls[0])
  })

  it('bounds retries to five attempts and keeps the batch for manual retry', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    for (let index = 0; index < 6; index += 1)
      api.failures.push(new BuilderApiError(0, 'network_error', 'offline', `req_${index}`))
    const sleeps: number[] = []
    const storage = memoryRecoveryStorage()
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000, sleep: async (delay) => { sleeps.push(delay) } })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    await expect(session.flush()).rejects.toMatchObject({ code: 'network_error' })
    expect(sleeps).toEqual([250, 500, 1000, 2000])
    expect(api.commandCalls).toHaveLength(5)
    expect(session.state.value.status).toBe('error')
    const original = api.commandCalls[0]!
    await expect(session.flush()).rejects.toMatchObject({ code: 'network_error' })
    expect(api.commandCalls).toHaveLength(5)
    for (let index = 0; index < 5; index += 1)
      api.failures.push(new BuilderApiError(0, 'network_error', 'offline', `req_manual_${index}`))
    await expect(session.retry()).rejects.toMatchObject({ code: 'network_error' })
    expect(api.commandCalls[5]).toEqual(original)
    expect(storage.entries.size).toBe(1)
  })

  it.each(['document_revision_conflict', 'page_revision_conflict'] as const)(
    'does not overwrite local state for %s',
    async (code) => {
      const api = new FakeBuilderApi(createBuilderFixture())
      api.authoritative = { ...api.authoritative, revision: 7, document: { ...api.authoritative.document, revision: 7 }, etag: 'builder-builder-fixture-v1-r7' }
      api.failures.push(new BuilderApiError(409, code, 'conflict', 'req_conflict'))
      const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
      session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'local' } })
      const before = session.state.value
      await expect(session.flush()).rejects.toMatchObject({ status: 409 })
      expect(session.state.value).toMatchObject({
        acknowledgedRevision: 0,
        status: 'conflict',
        conflict: { code, requestId: 'req_conflict', serverRevision: 7, pageId: 'home-page', nodeId: 'hero-main' },
      })
      expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props.heading).toBe('local')
      expect(session.state.value.acknowledged).toEqual(before.acknowledged)
    },
  )

  it('splits page, page-set, and theme scopes and caps batches at 100', async () => {
    const document = createBuilderFixture()
    addSecondPage(document)
    const api = new FakeBuilderApi(document)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    for (let index = 0; index < 101; index += 1)
      session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: `field${index}` } })
    session.dispatch({ type: 'UpdateProps', nodeId: 'about-hero', patch: { heading: 'About' } })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    session.dispatch({ type: 'MovePage', pageId: 'about-page', index: 0 })
    await session.flush()
    expect(api.commandCalls.map((call) => [call.pageId ?? 'global', call.commands.length])).toEqual([
      ['home-page', 100], ['home-page', 1], ['about-page', 1], ['global', 1], ['global', 1],
    ])
    expect(api.commandCalls[0]!.basePageRevision).toBe(0)
    expect(api.commandCalls[3]!.basePageRevision).toBeUndefined()
  })

  it('rebases later commands after an in-flight canonical acknowledgement', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } })
    let canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), api.commandCalls[0]!.commands[0]!).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_A' })
    await flushing
    expect(api.commandCalls).toHaveLength(2)
    expect(api.commandCalls[1]).toMatchObject({ baseRevision: 1, basePageRevision: 1, etag: 'builder-builder-fixture-v1-r1' })
    expect(api.commandCalls[1]!.idempotencyKey).not.toBe(api.commandCalls[0]!.idempotencyKey)
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props).toMatchObject({ heading: 'A', eyebrow: 'B' })
  })

  it.each([
    ['stale document revision', 0, { 'home-page': 1 }],
    ['stale page revision', 1, { 'home-page': 0 }],
    ['missing page revision', 1, {}],
  ])('rejects a structurally valid %s acknowledgement without consuming its frozen batch', async (_label, revision, pageRevisions) => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'pending' } })
    const before = session.state.value
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    const document = cloneBuilderValue(before.optimistic)
    document.revision = revision
    first.resolve({
      document,
      revision,
      pageRevisions,
      etag: `builder-builder-fixture-v1-r${revision}`,
      requestId: 'req_SECRET_invalid_ack',
    })

    await expect(flushing).rejects.toMatchObject({
      code: 'builder_session_invalid_response',
      cause: undefined,
      message: expect.not.stringContaining('SECRET'),
    })
    expect(session.state.value).toMatchObject({
      status: 'error',
      rebaseBlocked: false,
      acknowledgedRevision: before.acknowledgedRevision,
      acknowledged: before.acknowledged,
      optimistic: before.optimistic,
    })
    const recovered = loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!
    expect(recovered.batches[0]).toMatchObject({ frozen: true, payload: { baseRevision: 0, basePageRevision: 0 } })
    await expect(session.flush()).rejects.toMatchObject({ code: 'builder_session_invalid_response' })
    expect(api.commandCalls).toHaveLength(1)

    const retryResponse = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(retryResponse)
    const retrying = session.retry()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(2))
    const accepted = cloneBuilderValue(before.optimistic)
    accepted.revision = 3
    retryResponse.resolve({ document: accepted, revision: 3, pageRevisions: { 'home-page': 2 }, etag: 'builder-builder-fixture-v1-r3', requestId: 'req_recovered' })
    await retrying
    expect(api.commandCalls[1]).toEqual(api.commandCalls[0])
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 3, pageRevisions: { 'home-page': 2 } })
  })

  it('accepts an acknowledgement that advances beyond the frozen document and page baselines', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const waiting = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(waiting)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'merged' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    const document = cloneBuilderValue(session.state.value.optimistic)
    document.revision = 7
    waiting.resolve({ document, revision: 7, pageRevisions: { 'home-page': 4 }, etag: 'builder-builder-fixture-v1-r7', requestId: 'req_merged' })
    await flushing
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 7, pageRevisions: { 'home-page': 4 } })
  })

  it('coalesces concurrent flushes and does not merge into an attempted batch', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    const a = session.flush()
    const b = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'ApplyTheme', themeId: 'rose' })
    first.resolve({ ...api.initial, document: { ...api.initial.document, revision: 1, globalSettings: { ...api.initial.document.globalSettings, defaultThemeId: 'mint' } }, revision: 1, etag: 'builder-builder-fixture-v1-r1' })
    await Promise.all([a, b])
    expect(api.commandCalls).toHaveLength(2)
    expect(api.commandCalls.map((call) => call.commands.length)).toEqual([1, 1])
  })

  it('owns initial, command, API response, and public state values', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    api.initial.document.globalSettings.defaultThemeId = 'polluted'
    const command = { type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'owned' } } as const
    session.dispatch(command)
    ;(command.patch as { heading: string }).heading = 'polluted'
    session.state.value.optimistic.globalSettings.defaultThemeId = 'polluted-state'
    await session.flush()
    api.authoritative.document.globalSettings.defaultThemeId = 'polluted-response'
    expect(findBuilderNode(session.state.value.acknowledged, 'hero-main')!.props.heading).toBe('owned')
    expect(session.state.value.acknowledged.globalSettings.defaultThemeId).not.toContain('polluted')
  })

  it('rejects inverse-only commands and keeps pending undo/redo saveable', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const initialTheme = api.initial.document.globalSettings.defaultThemeId
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    expect(() => session.dispatch({ type: 'RestoreSnapshot', document: createBuilderFixture() })).toThrowError(expect.objectContaining({ code: 'builder_session_invalid_command' }))
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    expect(session.canUndo.value).toBe(true)
    session.undo()
    expect(session.state.value.optimistic.globalSettings.defaultThemeId).toBe(initialTheme)
    expect(session.canRedo.value).toBe(true)
    session.redo()
    await session.flush()
    expect(api.commandCalls[0]!.commands).toEqual([{ type: 'ApplyTheme', themeId: 'mint' }])
    expect(session.canUndo.value).toBe(false)
  })

  it('rolls back dispatch when recovery persistence fails and dispose cancels debounce', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const initialTheme = api.initial.document.globalSettings.defaultThemeId
    const storage: RecoveryStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota') },
      removeItem: () => {},
    }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 1 })
    expect(() => session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })).toThrowError(expect.objectContaining({ code: 'recovery_storage_failed' }))
    expect(session.state.value.optimistic.globalSettings.defaultThemeId).toBe(initialTheme)
    session.dispose()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(api.commandCalls).toHaveLength(0)
  })

  it('rolls back request freezing when recovery persistence fails before send', async () => {
    const backing = memoryRecoveryStorage()
    let writes = 0
    let failWrites = true
    const storage: RecoveryStorage = {
      getItem: backing.getItem,
      setItem(key, value) {
        writes += 1
        if (failWrites && writes === 2) throw new Error('freeze quota')
        backing.setItem(key, value)
      },
      removeItem: backing.removeItem,
    }
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    await expect(session.flush()).rejects.toMatchObject({ code: 'recovery_storage_failed' })
    expect(api.commandCalls).toHaveLength(0)
    const raw = [...backing.entries.values()][0]!
    expect(JSON.parse(raw).batches[0]).toMatchObject({ frozen: false })
    failWrites = false
    const waiting = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(waiting)
    const retrying = session.retry()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    expect(JSON.parse([...backing.entries.values()][0]!).batches[0]).toMatchObject({ frozen: true })
    waiting.resolve({ ...api.initial, document: { ...api.initial.document, revision: 1 }, revision: 1, etag: 'builder-builder-fixture-v1-r1' })
    await retrying
  })

  it('fails closed without secure crypto and detects repeated session ID collisions', () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    expect(() => createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), crypto: {} })).toThrow('Secure crypto')
    const duplicateCrypto = { randomUUID: () => '11111111-1111-4111-8111-111111111111' }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000, crypto: duplicateCrypto })
    expect(() => session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })).toThrow('duplicate')
    expect(session.state.value.optimistic).toEqual(api.initial.document)
  })

  it.each([
    '11111111111141118111111111111111',
    '11111111-1111-1111-8111-111111111111',
    '11111111-1111-4111-7111-111111111111',
    '11111111-1111-4111-8111-11111111111-',
    '------------------------------------',
    'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
  ])('rejects malformed randomUUID output without accepting it as a session ID: %s', (uuid) => {
    const api = new FakeBuilderApi(createBuilderFixture())
    expect(() => createBuilderSession({
      api,
      registry: createFixtureRegistry(),
      storage: memoryRecoveryStorage(),
      crypto: { randomUUID: () => uuid },
    })).toThrowError(expect.objectContaining({ code: 'builder_session_id_generation_failed', cause: undefined }))
  })

  it('sets UUID v4 and RFC variant bits when getRandomValues is used', () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const storage = memoryRecoveryStorage()
    let fill = 0
    const session = createBuilderSession({
      api,
      registry: createFixtureRegistry(),
      storage,
      debounceMs: 60_000,
      crypto: {
        getRandomValues: (array) => {
          new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(fill)
          fill += 1
          return array
        },
      },
    })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    const recovered = loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!
    expect(recovered.sessionId).toMatch(/^bses_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(recovered.batches[0]!.idempotencyKey).toMatch(/^bses_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('rejects inconsistent bootstrap metadata before sending requests', () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    delete api.initial.pageRevisions['home-page']
    expect(() => createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage() })).toThrowError(expect.objectContaining({ code: 'builder_session_invalid_initial' }))
    expect(api.commandCalls).toHaveLength(0)
  })

  it('replays a valid recovery with its existing session and batch key', async () => {
    const storage = memoryRecoveryStorage()
    const recovered = baseRecovery()
    saveRecovery(storage, recovered)
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props.heading).toBe('draft')
    await session.retry()
    expect(api.commandCalls[0]).toMatchObject({
      clientSessionId: recovered.sessionId,
      idempotencyKey: recovered.batches[0]!.idempotencyKey,
    })
  })

  it('preserves an unfrozen semantic rebase block across refresh and lets undo clear it', async () => {
    const storage = memoryRecoveryStorage()
    const originalApi = new FakeBuilderApi(createBuilderFixture())
    const original = createBuilderSession({ api: originalApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    original.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'local draft' } })
    original.dispose()
    const stored = loadRecovery(storage, { actorId: originalApi.actorId, documentId: originalApi.initial.document.id })!

    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), { type: 'RemoveNode', nodeId: 'hero-main' }).document
    canonical.revision = 1
    const refreshedApi = new FakeBuilderApi(canonical)
    refreshedApi.initial.pageRevisions['home-page'] = 1
    refreshedApi.authoritative = cloneBuilderValue(refreshedApi.initial)
    const refreshed = createBuilderSession({ api: refreshedApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })

    expect(refreshedApi.commandCalls).toHaveLength(0)
    expect(refreshed.state.value).toMatchObject({ status: 'error', rebaseBlocked: true, acknowledgedRevision: 1 })
    expect(refreshed.state.value.optimistic).toEqual(refreshed.state.value.acknowledged)
    expect(loadRecovery(storage, { actorId: refreshedApi.actorId, documentId: refreshedApi.initial.document.id })).toEqual(stored)
    await expect(refreshed.flush()).rejects.toMatchObject({ code: 'builder_session_rebase_failed', cause: undefined })
    expect(refreshedApi.commandCalls).toHaveLength(0)
    refreshed.undo()
    expect(refreshed.state.value).toMatchObject({ status: 'saved', rebaseBlocked: false })
    expect(storage.entries.size).toBe(0)
  })

  it('exactly replays a frozen request after refresh when the server already applied it', async () => {
    const storage = memoryRecoveryStorage()
    const firstApi = new FakeBuilderApi(createBuilderFixture())
    const lostResponse = deferred<BuilderDocumentEnvelope>()
    firstApi.deferredResponses.push(lostResponse)
    const firstSession = createBuilderSession({ api: firstApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    firstSession.dispatch({ type: 'RemoveNode', nodeId: 'hero-main' })
    void firstSession.flush()
    await vi.waitFor(() => expect(firstApi.commandCalls).toHaveLength(1))
    const originalRequest = cloneBuilderValue(firstApi.commandCalls[0]!)
    const serverDocument = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), originalRequest.commands[0]!).document
    serverDocument.revision = 1
    const serverEnvelope: BuilderDocumentEnvelope = {
      document: serverDocument,
      revision: 1,
      pageRevisions: { 'home-page': 1 },
      etag: 'builder-builder-fixture-v1-r1',
      requestId: 'req_exact_replay',
    }
    firstSession.dispose()
    const frozenRecovery = loadRecovery(storage, { actorId: firstApi.actorId, documentId: firstApi.initial.document.id })!
    expect(frozenRecovery.batches[0]).toMatchObject({ frozen: true })

    const replayCalls: CommandCall[] = []
    const replayApi: BuilderSessionApi = {
      actorId: firstApi.actorId,
      initial: cloneBuilderValue(serverEnvelope),
      async applyCommands(documentId, payload, etag, idempotencyKey) {
        replayCalls.push(cloneBuilderValue({ documentId, ...payload, etag, idempotencyKey }))
        return cloneBuilderValue(serverEnvelope)
      },
      async getDocument() { return cloneBuilderValue(serverEnvelope) },
    }
    const refreshed = createBuilderSession({ api: replayApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    expect(replayCalls).toHaveLength(0)
    expect(refreshed.state.value).toMatchObject({ status: 'error', rebaseBlocked: true, acknowledgedRevision: 1 })
    expect(loadRecovery(storage, { actorId: replayApi.actorId, documentId: replayApi.initial.document.id })).toEqual(frozenRecovery)
    expect(refreshed.canUndo.value).toBe(false)

    await refreshed.retry()
    expect(replayCalls).toHaveLength(1)
    expect(replayCalls[0]).toEqual(originalRequest)
    expect(refreshed.state.value).toMatchObject({ status: 'saved', rebaseBlocked: false, acknowledgedRevision: 1 })
    expect(storage.entries.size).toBe(0)
  })

  it('exactly replays a frozen head then rebases and sends its later pending batch', async () => {
    const storage = memoryRecoveryStorage()
    const firstApi = new FakeBuilderApi(createBuilderFixture())
    const lostResponse = deferred<BuilderDocumentEnvelope>()
    firstApi.deferredResponses.push(lostResponse)
    const firstSession = createBuilderSession({ api: firstApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    firstSession.dispatch({ type: 'RemoveNode', nodeId: 'hero-main' })
    void firstSession.flush()
    await vi.waitFor(() => expect(firstApi.commandCalls).toHaveLength(1))
    firstSession.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    const originalHead = cloneBuilderValue(firstApi.commandCalls[0]!)
    const serverDocument = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), originalHead.commands[0]!).document
    serverDocument.revision = 1
    let serverEnvelope: BuilderDocumentEnvelope = {
      document: serverDocument,
      revision: 1,
      pageRevisions: { 'home-page': 1 },
      etag: 'builder-builder-fixture-v1-r1',
      requestId: 'req_head_replay',
    }
    firstSession.dispose()
    const recovery = loadRecovery(storage, { actorId: firstApi.actorId, documentId: firstApi.initial.document.id })!
    expect(recovery.batches).toHaveLength(2)

    const replayCalls: CommandCall[] = []
    const replayApi: BuilderSessionApi = {
      actorId: firstApi.actorId,
      initial: cloneBuilderValue(serverEnvelope),
      async applyCommands(documentId, payload, etag, idempotencyKey) {
        replayCalls.push(cloneBuilderValue({ documentId, ...payload, etag, idempotencyKey }))
        if (replayCalls.length === 1) return cloneBuilderValue(serverEnvelope)
        let document = cloneBuilderValue(serverEnvelope.document)
        for (const command of payload.commands) document = executeBuilderCommand(document, createFixtureRegistry(), command).document
        document.revision = 2
        serverEnvelope = { document, revision: 2, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r2', requestId: 'req_later' }
        return cloneBuilderValue(serverEnvelope)
      },
      async getDocument() { return cloneBuilderValue(serverEnvelope) },
    }
    const refreshed = createBuilderSession({ api: replayApi, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    expect(refreshed.state.value).toMatchObject({ status: 'error', rebaseBlocked: true })
    await refreshed.retry()
    expect(replayCalls).toHaveLength(2)
    expect(replayCalls[0]).toEqual(originalHead)
    expect(replayCalls[1]).toMatchObject({ baseRevision: 1, etag: 'builder-builder-fixture-v1-r1', commands: [{ type: 'ApplyTheme', themeId: 'mint' }] })
    expect(refreshed.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 2, rebaseBlocked: false })
    expect(storage.entries.size).toBe(0)
  })

  it('does not roll current canonical back when an exact replay returns an older receipt', async () => {
    const storage = memoryRecoveryStorage()
    const laterCommand = { type: 'UpdatePage', pageId: 'home-page', patch: { title: 'Local later title' } } as const
    const crashed = await createFrozenRemoveNodeCrash(storage, laterCommand)
    const currentDocument = executeBuilderCommand(crashed.receipt.document, createFixtureRegistry(), {
      type: 'UpdatePage', pageId: 'home-page', patch: { title: 'Server current title' },
    }).document
    currentDocument.revision = 2
    const current: BuilderDocumentEnvelope = {
      document: currentDocument,
      revision: 2,
      pageRevisions: { 'home-page': 2 },
      etag: 'builder-builder-fixture-v1-r2',
      requestId: 'req_current_r2',
    }
    const laterResponse = deferred<BuilderDocumentEnvelope>()
    const calls: CommandCall[] = []
    const api: BuilderSessionApi = {
      actorId: crashed.api.actorId,
      initial: cloneBuilderValue(current),
      async applyCommands(documentId, payload, etag, idempotencyKey) {
        calls.push(cloneBuilderValue({ documentId, ...payload, etag, idempotencyKey }))
        if (calls.length === 1) return cloneBuilderValue(crashed.receipt)
        return cloneBuilderValue(await laterResponse.promise)
      },
      async getDocument() { return cloneBuilderValue(current) },
    }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    const retrying = session.retry()
    await vi.waitFor(() => expect(calls).toHaveLength(2))

    expect(calls[0]).toEqual(crashed.request)
    expect(calls[1]).toMatchObject({
      baseRevision: 2,
      basePageRevision: 2,
      etag: 'builder-builder-fixture-v1-r2',
      commands: [laterCommand],
    })
    expect(session.state.value).toMatchObject({
      acknowledgedRevision: 2,
      etag: 'builder-builder-fixture-v1-r2',
      pageRevisions: { 'home-page': 2 },
    })
    expect(session.state.value.acknowledged.pages[0]!.title).toBe('Server current title')
    expect(session.state.value.optimistic.pages[0]!.title).toBe('Local later title')

    const savedDocument = executeBuilderCommand(current.document, createFixtureRegistry(), laterCommand).document
    savedDocument.revision = 3
    laterResponse.resolve({ document: savedDocument, revision: 3, pageRevisions: { 'home-page': 3 }, etag: 'builder-builder-fixture-v1-r3', requestId: 'req_later_r3' })
    await retrying
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 3, etag: 'builder-builder-fixture-v1-r3' })
  })

  it('ignores an equal-revision exact replay receipt without replacing the current document', async () => {
    const storage = memoryRecoveryStorage()
    const crashed = await createFrozenRemoveNodeCrash(storage)
    const current = cloneBuilderValue(crashed.receipt)
    current.document.globalSettings.defaultThemeId = 'rose'
    current.requestId = 'req_current_equal'
    crashed.receipt.document.globalSettings.defaultThemeId = 'mint'
    const calls: CommandCall[] = []
    const api: BuilderSessionApi = {
      actorId: crashed.api.actorId,
      initial: current,
      async applyCommands(documentId, payload, etag, idempotencyKey) {
        calls.push(cloneBuilderValue({ documentId, ...payload, etag, idempotencyKey }))
        return cloneBuilderValue(crashed.receipt)
      },
      async getDocument() { return cloneBuilderValue(current) },
    }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    await session.retry()
    expect(calls[0]).toEqual(crashed.request)
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 1, etag: 'builder-builder-fixture-v1-r1' })
    expect(session.state.value.acknowledged.globalSettings.defaultThemeId).toBe('rose')
    expect(session.state.value.optimistic.globalSettings.defaultThemeId).toBe('rose')
  })

  it('normally adopts a recovered exact replay receipt newer than current canonical', async () => {
    const storage = memoryRecoveryStorage()
    const crashed = await createFrozenRemoveNodeCrash(storage)
    const current = cloneBuilderValue(crashed.receipt)
    const newer = cloneBuilderValue(crashed.receipt)
    newer.document.globalSettings.defaultThemeId = 'mint'
    newer.document.revision = 2
    newer.revision = 2
    newer.pageRevisions['home-page'] = 2
    newer.etag = 'builder-builder-fixture-v1-r2'
    newer.requestId = 'req_newer_r2'
    const api: BuilderSessionApi = {
      actorId: crashed.api.actorId,
      initial: current,
      async applyCommands() { return cloneBuilderValue(newer) },
      async getDocument() { return cloneBuilderValue(newer) },
    }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    await session.retry()
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 2, etag: 'builder-builder-fixture-v1-r2' })
    expect(session.state.value.acknowledged.globalSettings.defaultThemeId).toBe('mint')
  })

  it('rejects recovery whose declared scope does not match its commands', () => {
    const storage = memoryRecoveryStorage()
    const recovered = baseRecovery()
    recovered.batches[0]!.scope = { kind: 'theme' }
    expect(() => saveRecovery(storage, recovered)).toThrowError(expect.objectContaining({ code: 'recovery_invalid_payload', cause: undefined }))
    storage.setItem(recoveryStorageKey(recovered.actorId, recovered.documentId), JSON.stringify(recovered))
    expect(() => createBuilderSession({ api: new FakeBuilderApi(createBuilderFixture()), registry: createFixtureRegistry(), storage })).toThrowError(expect.objectContaining({ code: 'recovery_invalid_stored_payload', cause: undefined }))
    expect(storage.entries.size).toBe(0)
  })

  it.each([
    [{ type: 'UpdateProps', nodeId: 'hero-main', patch: {}, removeKeys: [''] }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'UpdateProps', nodeId: 'hero-main', patch: { title: 'x' }, removeKeys: ['title'] }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'UpdatePage', pageId: 'home-page', patch: { unknown: true } }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'UpdatePage', pageId: 'home-page', patch: { title: 1 } }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'layout', breakpoint: 'wide', value: 1 }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'AddPage', page: { id: 'broken' } }, { kind: 'page-set' }],
    [{ type: 'InsertNode', parentId: 'home-page-root', slot: 'default', index: 0, node: { id: 'broken' } }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'WrapNodes', nodeIds: ['hero-main'], parentId: 'home-hero-container', slot: 'default', index: 0, wrapper: { id: 'broken' } }, { kind: 'page', pageId: 'home-page' }],
    [{ type: 'UpdateEffects', nodeId: 'hero-main', effects: [{ id: 'x', enabled: true, intensity: 'low', options: { nested: {} } }] }, { kind: 'page', pageId: 'home-page' }],
  ] as Array<[unknown, BuilderRecoveryPayload['batches'][number]['scope']]>)('clears a structurally invalid frozen public command before any API call %#', (command, scope) => {
    const storage = memoryRecoveryStorage()
    const payload = baseRecovery()
    payload.batches[0] = {
      idempotencyKey: payload.batches[0]!.idempotencyKey,
      scope,
      frozen: true,
      commands: [command as never],
      payload: {
        baseRevision: 0,
        ...(scope.kind === 'page' ? { pageId: scope.pageId, basePageRevision: 0 } : {}),
        clientSessionId: payload.sessionId,
        commands: [command as never],
      },
      etag: 'builder-builder-fixture-v1-r0',
    }
    storage.setItem(recoveryStorageKey(payload.actorId, payload.documentId), JSON.stringify(payload))
    const api = new FakeBuilderApi(createBuilderFixture())
    expect(() => createBuilderSession({ api, registry: createFixtureRegistry(), storage })).toThrowError(expect.objectContaining({ code: 'recovery_invalid_stored_payload', cause: undefined }))
    expect(api.commandCalls).toHaveLength(0)
    expect(storage.entries.size).toBe(0)
  })

  it('publishes only the canonical acknowledgement when later replay fails and undo clears the blocked command', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } })
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), { type: 'RemoveNode', nodeId: 'hero-main' }).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_rebase' })
    await expect(flushing).rejects.toMatchObject({ code: 'builder_session_rebase_failed', cause: undefined })
    expect(session.state.value).toMatchObject({ status: 'error', rebaseBlocked: true, acknowledgedRevision: 1 })
    expect(findBuilderNode(session.state.value.acknowledged, 'hero-main')).toBeUndefined()
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')).toBeUndefined()
    const saved = loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!
    expect(saved.baseRevision).toBe(1)
    expect(saved.batches).toHaveLength(1)
    expect(saved.batches[0]).toMatchObject({ frozen: false })
    expect(saved.batches[0]!.commands[0]).toMatchObject({ type: 'UpdateProps', patch: { eyebrow: 'B' } })
    expect(() => session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })).toThrowError(expect.objectContaining({ code: 'builder_session_rebase_failed', cause: undefined }))
    await expect(session.retry()).rejects.toMatchObject({ code: 'builder_session_rebase_failed', cause: undefined })
    expect(api.commandCalls).toHaveLength(1)
    expect(api.getCalls).toBe(0)

    expect(session.canUndo.value).toBe(true)
    session.undo()
    expect(session.state.value).toMatchObject({ status: 'saved', rebaseBlocked: false, acknowledgedRevision: 1 })
    expect(storage.entries.size).toBe(0)
    session.redo()
    expect(session.state.value).toMatchObject({ status: 'error', rebaseBlocked: true })
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')).toBeUndefined()
    session.undo()
    expect(session.state.value).toMatchObject({ status: 'saved', rebaseBlocked: false })
    expect(storage.entries.size).toBe(0)
    expect(() => session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })).not.toThrow()
  })

  it('never publishes a partial optimistic projection when a later pending command blocks rebase', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    const initialTheme = session.state.value.acknowledged.globalSettings.defaultThemeId
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'blocked' } })
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), { type: 'RemoveNode', nodeId: 'hero-main' }).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_partial' })

    await expect(flushing).rejects.toMatchObject({ code: 'builder_session_rebase_failed' })
    expect(session.state.value).toMatchObject({ status: 'error', rebaseBlocked: true })
    expect(session.state.value.optimistic.globalSettings.defaultThemeId).toBe(initialTheme)
    expect(loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!.batches).toHaveLength(2)
    session.undo()
    expect(session.state.value).toMatchObject({ status: 'saved', rebaseBlocked: false })
    expect(session.state.value.optimistic.globalSettings.defaultThemeId).toBe('mint')
    await session.retry()
    expect(api.commandCalls).toHaveLength(2)
    expect(api.commandCalls[1]!.commands).toEqual([{ type: 'ApplyTheme', themeId: 'mint' }])
  })

  it('preserves the exact in-flight and later batches when disposed before acknowledgement', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } })
    session.dispose()
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), api.commandCalls[0]!.commands[0]!).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_dispose_ack' })
    await expect(flushing).rejects.toMatchObject({ code: 'session_disposed', cause: undefined })
    expect(api.commandCalls).toHaveLength(1)
    expect(session.state.value.acknowledgedRevision).toBe(0)
    const saved = loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!
    expect(saved.baseRevision).toBe(0)
    expect(saved.batches).toHaveLength(2)
    expect(saved.batches[0]!.commands[0]).toMatchObject({ patch: { heading: 'A' } })
    expect(saved.batches[0]!.frozen).toBe(true)
    expect(saved.batches[1]!.commands[0]).toMatchObject({ patch: { eyebrow: 'B' } })
  })

  it('does not overwrite a replacement recovery after disposal during conflict metadata lookup', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const metadata = deferred<BuilderDocumentEnvelope>()
    vi.spyOn(api, 'getDocument').mockImplementationOnce(() => metadata.promise)
    api.failures.push(new BuilderApiError(409, 'document_revision_conflict', 'conflict', 'req_disposed_conflict'))
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'old session' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.getDocument).toHaveBeenCalledTimes(1))

    session.dispose()
    const disposedState = JSON.stringify(session.state.value)
    saveRecovery(storage, baseRecovery({
      sessionId: 'bses_33333333-3333-4333-8333-333333333333',
      batches: [{
        idempotencyKey: 'bses_44444444-4444-4444-8444-444444444444',
        scope: { kind: 'page', pageId: 'home-page' },
        frozen: false,
        commands: [{ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'replacement session' } }],
      }],
    }))
    const key = recoveryStorageKey(api.actorId, api.initial.document.id)
    const replacementBytes = storage.entries.get(key)
    expect(replacementBytes).toBeTypeOf('string')

    metadata.resolve({
      ...cloneBuilderValue(api.authoritative),
      revision: 7,
      document: { ...cloneBuilderValue(api.authoritative.document), revision: 7 },
      etag: 'builder-builder-fixture-v1-r7',
    })

    await expect(flushing).rejects.toMatchObject({ code: 'session_disposed', cause: undefined })
    expect(JSON.stringify(session.state.value)).toBe(disposedState)
    expect(storage.entries.get(key)).toBe(replacementBytes)
  })

  it('does not retry after disposal during retry sleep', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    api.failures.push(new BuilderApiError(0, 'network_error', 'offline', 'req_sleep'))
    const sleeping = deferred<void>()
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000, sleep: () => sleeping.promise })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispose()
    sleeping.resolve()
    await expect(flushing).rejects.toMatchObject({ code: 'session_disposed', cause: undefined })
    expect(api.commandCalls).toHaveLength(1)
    expect(loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!.batches[0]).toMatchObject({ frozen: true })
  })

  it.each([
    [new TypeError('plain SECRET'), 0],
    [new TypeError('wrapped SECRET', { cause: new Error('fetch SECRET') }), 0],
    [new BuilderApiError(400, 'validation_failed', 'bad', 'req_400', new Error('API SECRET')), 0],
    [new BuilderApiError(429, 'rate_limited', 'slow', 'req_429'), 0],
    [new BuilderApiError(409, 'request_in_progress', 'busy', 'req_409'), 0],
    [new BuilderApiError(600, 'invalid_status', 'bad', 'req_600'), 0],
  ])('does not retry errors outside the closed retry set %#', async (failure, expectedSleeps) => {
    const api = new FakeBuilderApi(createBuilderFixture())
    api.failures.push(failure)
    const sleeps: number[] = []
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000, sleep: async (delay) => { sleeps.push(delay) } })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    await expect(session.flush()).rejects.toMatchObject({
      code: failure instanceof BuilderApiError ? failure.code : 'transport_error',
      status: failure instanceof BuilderApiError ? failure.status : 0,
      requestId: failure instanceof BuilderApiError ? failure.requestId : '',
      cause: undefined,
      message: expect.not.stringContaining('SECRET'),
    })
    expect(api.commandCalls).toHaveLength(1)
    expect(sleeps).toHaveLength(expectedSleeps)
    expect(session.state.value.status).toBe('error')
  })

  it('falls back to acknowledged revision when conflict metadata lookup fails', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    api.failures.push(new BuilderApiError(409, 'page_revision_conflict', 'conflict', 'req_original'))
    api.getFailures.push(new Error('metadata SECRET'))
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'local' } })
    await expect(session.flush()).rejects.toMatchObject({ requestId: 'req_original' })
    expect(session.state.value.conflict).toMatchObject({ requestId: 'req_original', serverRevision: 0 })
  })

  it('normalizes hostile initial and command boundaries without leaking causes', () => {
    const initialApi = Object.create(null) as BuilderSessionApi
    Object.defineProperty(initialApi, 'actorId', { get() { throw new Error('INITIAL SECRET') } })
    expect(() => createBuilderSession({ api: initialApi, registry: createFixtureRegistry(), storage: memoryRecoveryStorage() })).toThrowError(expect.objectContaining({
      code: 'builder_session_invalid_initial',
      cause: undefined,
      message: expect.not.stringContaining('SECRET'),
    }))

    const api = new FakeBuilderApi(createBuilderFixture())
    const storage = memoryRecoveryStorage()
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    const hostile = new Proxy({ type: 'ApplyTheme', themeId: 'mint' } as BuilderCommand, {
      get() { throw new Error('COMMAND SECRET') },
    })
    const before = session.state.value
    expect(() => session.dispatch(hostile)).toThrowError(expect.objectContaining({
      code: 'builder_session_invalid_command',
      cause: undefined,
      message: expect.not.stringContaining('SECRET'),
    }))
    expect(session.state.value).toEqual(before)
    expect(storage.entries.size).toBe(0)
  })

  it('adopts an acknowledgement even when cleanup fails and retries cleanup without API calls', async () => {
    const backing = memoryRecoveryStorage()
    let removeFailures = 1
    const storage: RecoveryStorage = {
      getItem: backing.getItem,
      setItem: backing.setItem,
      removeItem(key) {
        if (removeFailures > 0) { removeFailures -= 1; throw new Error('REMOVE SECRET') }
        backing.removeItem(key)
      },
    }
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    await expect(session.flush()).rejects.toMatchObject({ code: 'recovery_cleanup_failed', cause: undefined })
    expect(session.state.value).toMatchObject({ status: 'error', acknowledgedRevision: 1, etag: 'builder-builder-fixture-v1-r1' })
    expect(api.commandCalls).toHaveLength(1)
    await session.retry()
    expect(session.state.value.status).toBe('saved')
    expect(api.commandCalls).toHaveLength(1)
    expect(backing.entries.size).toBe(0)
  })

  it('keeps cleanup-only retry terminal when removeItem always fails', async () => {
    const backing = memoryRecoveryStorage()
    const storage: RecoveryStorage = {
      getItem: backing.getItem,
      setItem: backing.setItem,
      removeItem: () => { throw new Error('PERMANENT SECRET') },
    }
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    await expect(session.flush()).rejects.toMatchObject({ code: 'recovery_cleanup_failed' })
    await expect(session.retry()).rejects.toMatchObject({ code: 'recovery_cleanup_failed', cause: undefined })
    expect(session.state.value.status).toBe('error')
    expect(api.commandCalls).toHaveLength(1)
  })

  it('keeps A acknowledged and retries only B after recovery write storage returns', async () => {
    const backing = memoryRecoveryStorage()
    let writes = 0
    let failWrites = true
    const storage: RecoveryStorage = {
      getItem: backing.getItem,
      setItem(key, value) {
        writes += 1
        if (failWrites && writes >= 4) throw new Error('LATER SECRET')
        backing.setItem(key, value)
      },
      removeItem: backing.removeItem,
    }
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } })
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), api.commandCalls[0]!.commands[0]!).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_A_storage' })

    await expect(flushing).rejects.toMatchObject({ code: 'recovery_storage_failed', cause: undefined })
    expect(session.state.value).toMatchObject({ status: 'error', acknowledgedRevision: 1, etag: 'builder-builder-fixture-v1-r1', pageRevisions: { 'home-page': 1 } })
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props).toMatchObject({ heading: 'A', eyebrow: 'B' })
    expect(api.commandCalls).toHaveLength(1)
    await expect(session.flush()).rejects.toMatchObject({ code: 'recovery_storage_failed' })

    failWrites = false
    await session.retry()
    expect(api.commandCalls).toHaveLength(2)
    expect(api.commandCalls[1]).toMatchObject({
      baseRevision: 1,
      basePageRevision: 1,
      etag: 'builder-builder-fixture-v1-r1',
      commands: [{ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } }],
    })
    expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 2 })
    expect(backing.entries.size).toBe(0)
  })

  it('does not send B while post-ack recovery writes keep failing', async () => {
    const backing = memoryRecoveryStorage()
    let writes = 0
    const storage: RecoveryStorage = {
      getItem: backing.getItem,
      setItem(key, value) {
        writes += 1
        if (writes >= 4) throw new Error('PERMANENT LATER SECRET')
        backing.setItem(key, value)
      },
      removeItem: backing.removeItem,
    }
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { eyebrow: 'B' } })
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), api.commandCalls[0]!.commands[0]!).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_A_permanent' })

    await expect(flushing).rejects.toMatchObject({ code: 'recovery_storage_failed' })
    expect(session.state.value.status).toBe('error')
    await expect(session.retry()).rejects.toMatchObject({ code: 'recovery_storage_failed', cause: undefined })
    expect(api.commandCalls).toHaveLength(1)
    expect(session.state.value).toMatchObject({ status: 'error', acknowledgedRevision: 1 })
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props.eyebrow).toBe('B')
  })

  it('owns the exact API response object after resolution', async () => {
    const initial = envelope(createBuilderFixture())
    let response!: BuilderDocumentEnvelope
    const api: BuilderSessionApi = {
      actorId: 'actor_exact',
      initial,
      async applyCommands(_documentId, payload) {
        let document = cloneBuilderValue(initial.document)
        for (const command of payload.commands) document = executeBuilderCommand(document, createFixtureRegistry(), command).document
        document.revision = 1
        response = { document, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_exact' }
        return response
      },
      async getDocument() { return initial },
    }
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'owned-response' } })
    await session.flush()
    response.document.globalSettings.defaultThemeId = 'mutated-after-resolve'
    response.pageRevisions['home-page'] = 999
    expect(session.state.value.acknowledged.globalSettings.defaultThemeId).not.toBe('mutated-after-resolve')
    expect(session.state.value.pageRevisions['home-page']).toBe(1)
  })
})

describe('builder recovery', () => {
  it('round-trips validated pending metadata without secrets or documents', () => {
    const storage = memoryRecoveryStorage()
    const payload = baseRecovery()
    saveRecovery(storage, payload)
    expect(loadRecovery(storage, { actorId: payload.actorId, documentId: payload.documentId })).toEqual(payload)
    const serialized = exportRecovery(payload)
    expect(serialized).not.toContain('token')
    expect(serialized).not.toContain('Authorization')
    expect(serialized).not.toContain('acknowledged')
    expect(serialized).not.toContain('optimistic')
    expect(serialized).not.toContain('globalSettings')
  })

  it('round-trips the discriminated responsive clear wire shape', () => {
    const storage = memoryRecoveryStorage()
    const payload = baseRecovery()
    payload.batches[0]!.commands = [{
      type: 'UpdateResponsiveValue', nodeId: 'hero-main', property: 'gap', breakpoint: 'tablet', clear: true,
    }]
    saveRecovery(storage, payload)
    expect(loadRecovery(storage, { actorId: payload.actorId, documentId: payload.documentId })!.batches[0]!.commands).toEqual(payload.batches[0]!.commands)
  })

  it('rejects other actors, other documents, stale, and future payloads', () => {
    const now = Date.UTC(2026, 6, 16, 12)
    for (const payload of [
      baseRecovery({ actorId: 'other' }),
      baseRecovery({ documentId: 'other-document' }),
      baseRecovery({ timestamp: now - 24 * 60 * 60 * 1000 - 1 }),
      baseRecovery({ timestamp: now + 5 * 60 * 1000 + 1 }),
    ]) {
      const storage = memoryRecoveryStorage()
      storage.setItem(recoveryStorageKey('actor_fixture', 'builder-fixture-v1'), JSON.stringify(payload))
      expect(() => loadRecovery(storage, { actorId: 'actor_fixture', documentId: 'builder-fixture-v1', now })).toThrow()
      expect(storage.entries.size).toBe(0)
    }
  })

  it('measures UTF-8 bytes at the 256 KiB boundary', () => {
    const payload = baseRecovery()
    const baseline = new TextEncoder().encode(exportRecovery(payload)).byteLength
    const targetHeadingBytes = new TextEncoder().encode('draft').byteLength + MAX_RECOVERY_BYTES - baseline
    const heading = '界'.repeat(Math.floor(targetHeadingBytes / 3)) + 'a'.repeat(targetHeadingBytes % 3)
    ;(payload.batches[0]!.commands[0] as Extract<BuilderCommand, { type: 'UpdateProps' }>).patch.heading = heading
    const exact = exportRecovery(payload)
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_RECOVERY_BYTES)
    ;(payload.batches[0]!.commands[0] as Extract<BuilderCommand, { type: 'UpdateProps' }>).patch.heading += 'a'
    expect(() => exportRecovery(payload)).toThrow('256')
  })

  it('keeps a batch of local photos recoverable beyond the plain text budget', () => {
    const payload = baseRecovery()
    const jpeg = 'data:image/jpeg;base64,' + btoa('\xff\xd8\xff' + 'x'.repeat(32000) + '\xff\xd9')
    const command = payload.batches[0]!.commands[0] as Extract<BuilderCommand, { type: 'UpdateProps' }>
    command.patch.photos = Array(8).fill(jpeg)
    const serialized = exportRecovery(payload)
    expect(serialized.length).toBeGreaterThan(MAX_RECOVERY_BYTES)
    const storage = memoryRecoveryStorage()
    saveRecovery(storage, payload)
    expect(loadRecovery(storage, { actorId:payload.actorId, documentId:payload.documentId, now:payload.timestamp })).toEqual(payload)
  })

  it('rejects malformed, magic, cyclic, inverse, and oversized payloads', () => {
    const storage = memoryRecoveryStorage()
    const key = recoveryStorageKey('actor_fixture', 'builder-fixture-v1')
    const inversePayload = baseRecovery() as unknown as { batches: Array<{ commands: unknown[] }> }
    inversePayload.batches[0]!.commands = [{ type: 'RestoreSnapshot', document: createBuilderFixture() }]
    const credentialPayload = baseRecovery() as unknown as { batches: Array<{ commands: Array<Record<string, unknown>> }> }
    credentialPayload.batches[0]!.commands[0]!.token = 'must-not-persist'
    for (const raw of ['{', '{"__proto__":{"polluted":true}}', JSON.stringify(inversePayload), JSON.stringify(credentialPayload)]) {
      storage.setItem(key, raw)
      expect(() => loadRecovery(storage, { actorId: 'actor_fixture', documentId: 'builder-fixture-v1' })).toThrow()
    }
    const cyclic = baseRecovery() as BuilderRecoveryPayload & { self?: unknown }
    cyclic.self = cyclic
    expect(() => exportRecovery(cyclic)).toThrow()
  })

  it('rejects a frozen page batch whose request omits page base metadata', () => {
    const payload = baseRecovery()
    payload.batches[0] = {
      ...payload.batches[0]!,
      frozen: true,
      payload: {
        baseRevision: 0,
        clientSessionId: payload.sessionId,
        commands: cloneBuilderValue(payload.batches[0]!.commands),
      },
      etag: 'builder-builder-fixture-v1-r0',
    }
    expect(() => exportRecovery(payload)).toThrowError(expect.objectContaining({ code: 'recovery_invalid_payload' }))
  })

  it('rejects invalid recovery topology, baselines, keys, and ETags', () => {
    const variants: BuilderRecoveryPayload[] = []
    const secondFrozen = baseRecovery()
    secondFrozen.batches.push({
      ...cloneBuilderValue(secondFrozen.batches[0]!),
      idempotencyKey: 'bses_33333333-3333-4333-8333-333333333333',
      frozen: true,
      payload: {
        baseRevision: 0,
        pageId: 'home-page',
        basePageRevision: 0,
        clientSessionId: secondFrozen.sessionId,
        commands: cloneBuilderValue(secondFrozen.batches[0]!.commands),
      },
      etag: 'builder-builder-fixture-v1-r0',
    })
    variants.push(secondFrozen)
    const frozenAfterUnfrozen = cloneBuilderValue(secondFrozen)
    frozenAfterUnfrozen.batches[0]!.frozen = false
    frozenAfterUnfrozen.batches[0]!.payload = undefined
    frozenAfterUnfrozen.batches[0]!.etag = undefined
    variants.push(frozenAfterUnfrozen)
    const baseMismatch = baseRecovery()
    baseMismatch.baseRevision = 2
    baseMismatch.batches[0]!.frozen = true
    baseMismatch.batches[0]!.payload = {
      baseRevision: 0, pageId: 'home-page', basePageRevision: 0,
      clientSessionId: baseMismatch.sessionId,
      commands: cloneBuilderValue(baseMismatch.batches[0]!.commands),
    }
    baseMismatch.batches[0]!.etag = 'builder-builder-fixture-v1-r0'
    variants.push(baseMismatch)
    const pageMismatch = baseRecovery()
    pageMismatch.pageRevisions['home-page'] = 4
    pageMismatch.batches[0]!.frozen = true
    pageMismatch.batches[0]!.payload = {
      baseRevision: 0, pageId: 'home-page', basePageRevision: 0,
      clientSessionId: pageMismatch.sessionId,
      commands: cloneBuilderValue(pageMismatch.batches[0]!.commands),
    }
    pageMismatch.batches[0]!.etag = 'builder-builder-fixture-v1-r0'
    variants.push(pageMismatch)
    const duplicate = baseRecovery()
    duplicate.batches.push({ ...cloneBuilderValue(duplicate.batches[0]!), frozen: false, payload: undefined, etag: undefined })
    variants.push(duplicate)
    for (const etag of ['"builder-builder-fixture-v1-r0"', 'builder-other-r0', 'builder-builder-fixture-v1-r1', 'not-an-etag']) {
      const malformed = baseRecovery()
      malformed.batches[0]!.frozen = true
      malformed.batches[0]!.payload = {
        baseRevision: 0,
        pageId: 'home-page',
        basePageRevision: 0,
        clientSessionId: malformed.sessionId,
        commands: cloneBuilderValue(malformed.batches[0]!.commands),
      }
      malformed.batches[0]!.etag = etag
      variants.push(malformed)
    }
    for (const payload of variants) {
      expect(() => exportRecovery(payload)).toThrowError(expect.objectContaining({ cause: undefined }))
    }
    const empty = baseRecovery({ batches: [] })
    expect(() => exportRecovery(empty)).toThrowError(expect.objectContaining({ cause: undefined }))

    const storage = memoryRecoveryStorage()
    const key = recoveryStorageKey('actor_fixture', 'builder-fixture-v1')
    storage.setItem(key, JSON.stringify(secondFrozen))
    expect(() => loadRecovery(storage, { actorId: 'actor_fixture', documentId: 'builder-fixture-v1' })).toThrowError(expect.objectContaining({ code: 'recovery_invalid_stored_payload', cause: undefined }))
    expect(storage.entries.size).toBe(0)
  })

  it.each([
    ['sessionId', 'bses_11111111-1111-1111-8111-111111111111'],
    ['sessionId', 'bses_11111111-1111-4111-7111-111111111111'],
    ['sessionId', 'bses_AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'],
    ['sessionId', 'bses_------------------------------------'],
    ['batchId', 'bses_22222222-2222-2222-8222-222222222222'],
    ['batchId', 'bses_22222222-2222-4222-7222-222222222222'],
  ])('rejects recovery with a non-v4 or non-RFC %s', (field, invalidId) => {
    const payload = baseRecovery()
    if (field === 'sessionId') payload.sessionId = invalidId
    else payload.batches[0]!.idempotencyKey = invalidId
    expect(() => exportRecovery(payload)).toThrowError(expect.objectContaining({ code: 'recovery_invalid_payload', cause: undefined }))
  })

  it('returns stable recovery errors without leaking storage, parse, schema, or serialization causes', () => {
    const secret = 'RECOVERY SECRET'
    const throwingStorage: RecoveryStorage = {
      getItem: () => { throw new Error(secret) },
      setItem: () => { throw new Error(secret) },
      removeItem: () => { throw new Error(secret) },
    }
    for (const operation of [
      () => loadRecovery(throwingStorage, { actorId: 'actor_fixture', documentId: 'builder-fixture-v1' }),
      () => saveRecovery(throwingStorage, baseRecovery()),
      () => exportRecovery(new Proxy(baseRecovery(), { ownKeys() { throw new Error(secret) } })),
    ]) {
      expect(operation).toThrowError(expect.objectContaining({ cause: undefined, message: expect.not.stringContaining(secret) }))
    }
    const malformed = memoryRecoveryStorage()
    malformed.setItem(recoveryStorageKey('actor_fixture', 'builder-fixture-v1'), `{ "bad": "${secret}"`)
    expect(() => loadRecovery(malformed, { actorId: 'actor_fixture', documentId: 'builder-fixture-v1' })).toThrowError(expect.objectContaining({ cause: undefined, message: expect.not.stringContaining(secret) }))
  })

  it('clears recovery after the final acknowledgement', async () => {
    const storage = memoryRecoveryStorage()
    const session = createBuilderSession({ api: new FakeBuilderApi(createBuilderFixture()), registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })
    expect(storage.entries.size).toBe(1)
    await session.flush()
    expect(storage.entries.size).toBe(0)
  })
})
