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

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('builder session', () => {
  it('batches commands and acknowledges one revision once', async () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 0 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'One' } })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { subheading: 'Two' } })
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
      session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { [`field${index}`]: index } })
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
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { subheading: 'B' } })
    let canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), api.commandCalls[0]!.commands[0]!).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_A' })
    await flushing
    expect(api.commandCalls).toHaveLength(2)
    expect(api.commandCalls[1]).toMatchObject({ baseRevision: 1, basePageRevision: 1, etag: 'builder-builder-fixture-v1-r1' })
    expect(api.commandCalls[1]!.idempotencyKey).not.toBe(api.commandCalls[0]!.idempotencyKey)
    expect(findBuilderNode(session.state.value.optimistic, 'hero-main')!.props).toMatchObject({ heading: 'A', subheading: 'B' })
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
    expect(() => session.dispatch({ type: 'RestoreSnapshot', document: createBuilderFixture() })).toThrow('public')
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
    expect(() => session.dispatch({ type: 'ApplyTheme', themeId: 'mint' })).toThrow('quota')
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
    await expect(session.flush()).rejects.toThrow('freeze quota')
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

  it('rejects inconsistent bootstrap metadata before sending requests', () => {
    const api = new FakeBuilderApi(createBuilderFixture())
    delete api.initial.pageRevisions['home-page']
    expect(() => createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage() })).toThrow('page revisions')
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

  it('rejects recovery whose declared scope does not match its commands', () => {
    const storage = memoryRecoveryStorage()
    const recovered = baseRecovery()
    recovered.batches[0]!.scope = { kind: 'theme' }
    saveRecovery(storage, recovered)
    expect(() => createBuilderSession({ api: new FakeBuilderApi(createBuilderFixture()), registry: createFixtureRegistry(), storage })).toThrow('scope')
  })

  it('removes the acknowledged batch but retains a later command when rebase fails', async () => {
    const storage = memoryRecoveryStorage()
    const api = new FakeBuilderApi(createBuilderFixture())
    const first = deferred<BuilderDocumentEnvelope>()
    api.deferredResponses.push(first)
    const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage, debounceMs: 60_000 })
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'A' } })
    const flushing = session.flush()
    await vi.waitFor(() => expect(api.commandCalls).toHaveLength(1))
    session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { subheading: 'B' } })
    const canonical = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), { type: 'RemoveNode', nodeId: 'hero-main' }).document
    canonical.revision = 1
    first.resolve({ document: canonical, revision: 1, pageRevisions: { 'home-page': 1 }, etag: 'builder-builder-fixture-v1-r1', requestId: 'req_rebase' })
    await expect(flushing).rejects.toThrow('rebased')
    const saved = loadRecovery(storage, { actorId: api.actorId, documentId: api.initial.document.id })!
    expect(saved.baseRevision).toBe(1)
    expect(saved.batches).toHaveLength(1)
    expect(saved.batches[0]!.commands[0]).toMatchObject({ type: 'UpdateProps', patch: { subheading: 'B' } })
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
    expect(() => exportRecovery(payload)).toThrow('page')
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
