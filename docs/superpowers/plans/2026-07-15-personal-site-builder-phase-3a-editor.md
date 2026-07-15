# Personal Site Builder Phase 3A Canvas Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the reusable `/builder/:documentId` canvas-first editor and official-template-to-editor flow on Builder v1 and the Phase 2 API.

**Architecture:** A lazy standalone route owns an editor session that separates acknowledged state, optimistic commands, history, autosave, and conflicts. Template packages sit behind a registry protocol; `@dnd-kit/vue` sits behind a stable adapter so domain code never consumes its pre-1.0 events.

**Tech Stack:** Vue 3.5, TypeScript 5.9, Vue Router 5, Naive UI, VueUse 14, `@dnd-kit/vue@0.5.0`, Vitest 4, Vue Test Utils, happy-dom, existing Go Builder API.

---

## File map

- `frontend/src/features/builder/api/`: HTTP DTOs, ETag, errors, and API client.
- `frontend/src/features/builder/packages/`: package protocol/provider and deterministic test package.
- `frontend/src/features/builder/session/`: capabilities, session state, autosave, recovery, conflicts, versions.
- `frontend/src/features/builder/dnd/`: the only imports of `@dnd-kit/vue` event types.
- `frontend/src/features/builder/canvas/`: renderer, selection, layer tree, component error boundary.
- `frontend/src/features/builder/inspector/`: schema controls and responsive values.
- `frontend/src/features/builder/views/`: workspace shell, template-start, versions, conflicts.
- `frontend/src/features/builder/styles/editor.css`: explicit editor business classes.

## Task 1: Add test tooling, dependency boundary, and lazy route

**Files:**

- Modify: `frontend/package.json`
- Modify: `frontend/package-lock.json`
- Modify: `frontend/src/router/index.ts`
- Create: `frontend/src/features/builder/views/BuilderEditorView.vue`
- Create: `frontend/src/features/builder/views/BuilderEditorView.test.ts`

- [ ] **Step 1: Install exact dependencies**

```bash
npm --prefix frontend install @dnd-kit/vue@0.5.0
npm --prefix frontend install --save-dev @vue/test-utils@2.4.6 happy-dom@20.0.11
```

Expected: lockfile updated; audit output reviewed; no high/critical finding is ignored.

- [ ] **Step 2: Write the failing route-view test**

```ts
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import BuilderEditorView from './BuilderEditorView.vue'

it('labels the standalone workspace with its document', () => {
  const wrapper = mount(BuilderEditorView, { props: { documentId: 'bdoc_route_test' } })
  expect(wrapper.get('[data-testid="builder-workspace"]').attributes('aria-label')).toBe('页面搭建器')
  expect(wrapper.text()).toContain('bdoc_route_test')
})
```

- [ ] **Step 3: Verify RED**

Run: `npm --prefix frontend test -- BuilderEditorView.test.ts`

Expected: FAIL because `BuilderEditorView.vue` is absent.

- [ ] **Step 4: Add minimal view and lazy standalone route**

```vue
<script setup lang="ts">
defineProps<{ documentId: string }>()
</script>
<template><section data-testid="builder-workspace" aria-label="页面搭建器">{{ documentId }}</section></template>
```

```ts
{
  path: '/builder/:documentId',
  name: 'builder-editor',
  component: () => import('../features/builder/views/BuilderEditorView.vue'),
  props: route => ({ documentId: String(route.params.documentId) }),
  meta: { standalone: true, requiresBuilderDocument: true },
},
```

- [ ] **Step 5: Verify GREEN and commit**

```bash
npm --prefix frontend test -- BuilderEditorView.test.ts
npm --prefix frontend run build
git add frontend/package.json frontend/package-lock.json frontend/src/router/index.ts frontend/src/features/builder/views
git commit -m "feat: add lazy builder editor route"
```

Expected: test/build PASS and a separate Builder editor chunk exists.

## Task 2: Add strict Builder API client

**Files:**

- Create: `frontend/src/features/builder/api/types.ts`
- Create: `frontend/src/features/builder/api/client.ts`
- Create: `frontend/src/features/builder/api/client.test.ts`

- [ ] **Step 1: Write failing ETag/error tests**

```ts
it('returns exposed ETag and request ID', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(documentBody()), {
    status: 200, headers: { ETag: '"builder-bdoc_api-r0"', 'X-Request-ID': 'req_api' },
  })))
  await expect(createBuilderApiClient(() => 'token').getDocument('bdoc_api'))
    .resolves.toMatchObject({ etag: 'builder-bdoc_api-r0', requestId: 'req_api' })
})

it('preserves conflict metadata', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code: 'document_revision_conflict', message: 'conflict' } }), { status: 409, headers: { 'X-Request-ID': 'req_conflict' } })))
  await expect(createBuilderApiClient(() => 'token').getDocument('bdoc_api'))
    .rejects.toMatchObject({ status: 409, code: 'document_revision_conflict', requestId: 'req_conflict' })
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- client.test.ts`

Expected: FAIL because client/types are absent.

- [ ] **Step 3: Implement DTOs and client**

```ts
export interface BuilderDocumentEnvelope {
  document: BuilderDocument
  revision: number
  pageRevisions: Record<string, number>
  etag: string
  requestId: string
}
export interface CommandBatchPayload {
  baseRevision: number
  pageId?: string
  basePageRevision?: number
  clientSessionId: string
  commands: BuilderCommand[]
}
export class BuilderApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly requestId: string) { super(message) }
}
```

Implement `getDocument`, `applyCommands`, `listTemplates`, `cloneTemplate`, `createVersion`, `listVersions`, and `restoreVersion`. The request helper sets Authorization, `If-Match`, and `Idempotency-Key` where required, strips ETag quotes, reads `X-Request-ID`, rejects missing write ETags, and decodes `{error:{code,message}}`.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- client.test.ts
git add frontend/src/features/builder/api
git commit -m "feat: add builder api client"
```

## Task 3: Define the editor template-package protocol

**Files:**

- Modify: `frontend/src/features/builder/core/registry.ts`
- Create: `frontend/src/features/builder/packages/types.ts`
- Create: `frontend/src/features/builder/packages/provider.ts`
- Create: `frontend/src/features/builder/packages/testPackage.ts`
- Create: `frontend/src/features/builder/packages/provider.test.ts`

- [ ] **Step 1: Write failing isolation test**

```ts
it('returns independent package registries and rejects unknown IDs', () => {
  const provider = new TemplatePackageProvider([createTestTemplatePackage()])
  const first = provider.require('test-package')
  const second = provider.require('test-package')
  expect(first).not.toBe(second)
  expect(first.components).not.toBe(second.components)
  expect(() => provider.require('personal-site')).toThrow('Unsupported template package personal-site')
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- provider.test.ts`

Expected: FAIL because provider/types are absent.

- [ ] **Step 3: Implement the exact protocol**

```ts
export type InspectorField =
  | { kind: 'text'; key: string; label: string; required: boolean; maxLength: number }
  | { kind: 'number'; key: string; label: string; min: number; max: number; step: number }
  | { kind: 'select'; key: string; label: string; options: Array<{ label: string; value: string }> }
  | { kind: 'boolean'; key: string; label: string }

export interface EditorComponentDescriptor extends ComponentDescriptor {
  displayName: string
  category: 'layout' | 'content' | 'media' | 'interaction'
  inspector: InspectorField[]
  preview: () => Promise<Component>
}
export interface TemplatePackage {
  id: string
  version: string
  components: ComponentRegistry
  editorComponents: Map<string, EditorComponentDescriptor>
  themeIds: readonly string[]
}
```

Validate unique IDs, semantic versions, descriptor/registry agreement, and defensive cloning. The test package wraps the existing fixture registry and a deterministic preview component.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- provider.test.ts frontend/src/features/builder/core/registry.test.ts
git add frontend/src/features/builder/core/registry.ts frontend/src/features/builder/packages
git commit -m "feat: define builder template package protocol"
```

## Task 4: Extend Builder commands for pages, visibility, and effects

**Files:**

- Modify: `frontend/src/features/builder/core/commands.ts`
- Modify: `frontend/src/features/builder/core/commands.test.ts`
- Modify: `frontend/src/features/builder/core/contract.test.ts`
- Modify: `backend/internal/builder/command.go`
- Modify: `backend/internal/builder/builder_test.go`
- Modify: `backend/internal/builderapp/commands.go`
- Modify: `backend/internal/builderapp/commands_test.go`

- [ ] **Step 1: Write failing cross-language command tests**

```ts
it('adds, updates, reorders, and removes a non-home page through commands', () => {
  const registry = createFixtureRegistry()
  let document = executeBuilderCommand(createBuilderFixture(), registry, { type: 'AddPage', page: notesPageFixture() }).document
  document = executeBuilderCommand(document, registry, { type: 'UpdatePage', pageId: 'page-notes', patch: { title: 'Notes', routePath: '/notes' } }).document
  document = executeBuilderCommand(document, registry, { type: 'MovePage', pageId: 'page-notes', index: 1 }).document
  document = executeBuilderCommand(document, registry, { type: 'RemovePage', pageId: 'page-notes' }).document
  expect(document.pages.some(page => page.id === 'page-notes')).toBe(false)
  expect(() => executeBuilderCommand(document, registry, { type: 'RemovePage', pageId: 'home-page' })).toThrow('home page')
})

it('updates visibility and effects without using props', () => {
  const result = executeBuilderCommand(createBuilderFixture(), createFixtureRegistry(), {
    type: 'UpdateEffects', nodeId: 'hero-main', effects: [{ id: 'scroll-reveal', enabled: true, intensity: 'medium', options: {} }],
  })
  expect(findBuilderNode(result.document, 'hero-main')?.effects[0]?.id).toBe('scroll-reveal')
})
```

Mirror the same JSON payloads in Go tests and assert command scope returns the affected page ID.

- [ ] **Step 2: Verify RED**

```bash
npm --prefix frontend test -- commands.test.ts contract.test.ts
cd backend && go test ./internal/builder ./internal/builderapp -run 'PageCommand|Visibility|Effects' -v
```

Expected: TypeScript/Go failures because command variants are absent.

- [ ] **Step 3: Implement exact command variants**

```ts
type EditorBuilderCommand =
  | { type: 'AddPage'; page: BuilderPage }
  | { type: 'UpdatePage'; pageId: string; patch: { title?: string; routePath?: string; seo?: BuilderPage['seo'] } }
  | { type: 'MovePage'; pageId: string; index: number }
  | { type: 'RemovePage'; pageId: string }
  | { type: 'UpdateVisibility'; nodeId: string; visibility: ResponsiveValue<boolean> }
  | { type: 'UpdateEffects'; nodeId: string; effects: BuilderEffectConfig[] }
```

Add equivalent Go variants. Clone payloads defensively, generate inverse commands, validate route/page-key uniqueness, preserve one `/` home page, reject root deletion, validate registry/effect JSON shapes, and classify every command into document/page scope. Keep Builder schema version 1.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- commands.test.ts contract.test.ts
cd backend && go test -count=1 ./internal/builder ./internal/builderapp
cd .. && git diff --check
git add frontend/src/features/builder/core backend/internal/builder backend/internal/builderapp
git commit -m "feat: extend builder editor commands"
```

## Task 5: Add capability policy and isolated DnD adapter

**Files:**

- Create: `frontend/src/features/builder/session/capabilities.ts`
- Create: `frontend/src/features/builder/session/capabilities.test.ts`
- Create: `frontend/src/features/builder/dnd/types.ts`
- Create: `frontend/src/features/builder/dnd/planner.ts`
- Create: `frontend/src/features/builder/dnd/planner.test.ts`
- Create: `frontend/src/features/builder/dnd/BuilderDragProvider.vue`

- [ ] **Step 1: Write failing fail-closed test**

```ts
it('rejects nested moves outside desktop even when called directly', () => {
  expect(capabilityFor('tablet').nestedMove).toBe(false)
  expect(() => planDrop(createBuilderFixture(), createFixtureRegistry(), 'tablet', {
    activeNodeId: 'hero-main', targetNodeId: 'main-container', targetSlot: 'default', placement: 'inside',
  })).toThrow('builder_capability_forbidden')
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- capabilities.test.ts planner.test.ts`

Expected: FAIL because policy/planner are absent.

- [ ] **Step 3: Implement stable operations**

```ts
export interface BuilderDropOperation {
  activeNodeId: string
  targetNodeId: string
  targetSlot: string | null
  placement: 'before' | 'inside' | 'after'
}
export const EDITOR_CAPABILITIES = {
  desktop: { nestedMove: true, reorder: true, content: true, layout: true, theme: true, history: true, version: true },
  tablet: { nestedMove: false, reorder: true, content: true, layout: 'limited', theme: true, history: true, version: true },
  mobile: { nestedMove: false, reorder: false, content: true, layout: false, theme: true, history: false, version: true },
} as const
```

`planDrop` resolves placement into `MoveNode` and rejects root, cycle, cross-page, unknown-slot, registry-invalid, and device-forbidden operations. Only `BuilderDragProvider.vue` imports `DragDropProvider` or its event types and emits `BuilderDropOperation`.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- capabilities.test.ts planner.test.ts
git add frontend/src/features/builder/session/capabilities* frontend/src/features/builder/dnd
git commit -m "feat: add builder drag capability adapter"
```

## Task 6: Build session, optimistic history, autosave, and recovery

**Files:**

- Create: `frontend/src/features/builder/session/types.ts`
- Create: `frontend/src/features/builder/session/recovery.ts`
- Create: `frontend/src/features/builder/session/autosave.ts`
- Create: `frontend/src/features/builder/session/session.ts`
- Create: `frontend/src/features/builder/session/session.test.ts`

- [ ] **Step 1: Write failing batch/retry tests**

```ts
it('batches commands and acknowledges one revision once', async () => {
  const api = new FakeBuilderApi(createBuilderFixture())
  const session = createBuilderSession({ api, registry: createFixtureRegistry(), storage: memoryRecoveryStorage(), debounceMs: 0 })
  session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { heading: 'One' } })
  session.dispatch({ type: 'UpdateProps', nodeId: 'hero-main', patch: { subheading: 'Two' } })
  await session.flush()
  expect(api.commandCalls[0]!.commands).toHaveLength(2)
  expect(session.state.value).toMatchObject({ status: 'saved', acknowledgedRevision: 1 })
})
```

Add cases for exact idempotency-key reuse after network failure, bounded retry, `409` without overwrite, page-scope batching, later-command rebase, and recovery actor/age/256 KB bounds.

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- session.test.ts`

Expected: FAIL because session modules are absent.

- [ ] **Step 3: Implement session contract**

```ts
export type SaveStatus = 'saved' | 'saving' | 'retrying' | 'conflict' | 'error'
export interface BuilderConflict {
  code: 'document_revision_conflict' | 'page_revision_conflict'
  requestId: string
  serverRevision: number
  pageId?: string
  nodeId?: string
}
export interface BuilderSessionState {
  acknowledged: BuilderDocument
  optimistic: BuilderDocument
  acknowledgedRevision: number
  pageRevisions: Record<string, number>
  etag: string
  status: SaveStatus
  selectedPageId: string
  selectedNodeId: string | null
  conflict: BuilderConflict | null
}
```

Use `BuilderHistory`, page-scoped batches, crypto-backed `bses_` IDs, one idempotency key per logical batch, and retry delays 250/500/1000/2000 ms. Persist only pending commands plus actor/document/session/base revision/timestamp; never persist tokens or an authoritative full document.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- session.test.ts
npm --prefix frontend test -- src/features/builder/core
git add frontend/src/features/builder/session
git commit -m "feat: add builder editor autosave session"
```
## Task 7: Render canvas, selection, and layer tree

**Files:**

- Create: `frontend/src/features/builder/canvas/BuilderCanvas.vue`
- Create: `frontend/src/features/builder/canvas/BuilderNodeView.vue`
- Create: `frontend/src/features/builder/canvas/BuilderNodeBoundary.vue`
- Create: `frontend/src/features/builder/canvas/BuilderLayers.vue`
- Create: `frontend/src/features/builder/canvas/BuilderPagesPanel.vue`
- Create: `frontend/src/features/builder/canvas/BuilderComponentBrowser.vue`
- Create: `frontend/src/features/builder/canvas/canvas.test.ts`

- [ ] **Step 1: Write failing render/fault tests**

```ts
// @vitest-environment happy-dom
it('selects by node ID without editor chrome in output markup', async () => {
  const wrapper = mount(BuilderCanvas, { props: fixtureCanvasProps() })
  await wrapper.get('[data-builder-node-id="hero-main"]').trigger('click')
  expect(wrapper.emitted('select')?.[0]).toEqual(['hero-main'])
  expect(wrapper.get('[data-builder-output]').find('[data-editor-handle]').exists()).toBe(false)
})

it('contains one component failure', () => {
  const wrapper = mount(BuilderCanvas, { props: fixtureCanvasProps({ failComponent: 'personal-hero' }) })
  expect(wrapper.get('[role="alert"]').text()).toContain('personal-hero')
  expect(wrapper.find('[data-builder-node-id="main-container"]').exists()).toBe(true)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- canvas.test.ts`

Expected: FAIL because canvas components are absent.

- [ ] **Step 3: Implement recursive rendering**

Resolve the exact component version, load preview through `<Suspense>`, recursively render declared slots, and use `onErrorCaptured` for a sanitized per-node placeholder. Render selection outline/handles as siblings positioned by the selected element rectangle. `BuilderLayers` is a semantic tree with collapsed branches and node-ID menu actions. `BuilderPagesPanel` dispatches only `AddPage`, `UpdatePage`, `MovePage`, and `RemovePage`; `BuilderComponentBrowser` groups package descriptors and creates validated `InsertNode` payloads with crypto-backed node IDs. Add tests for home-page deletion protection, route validation, keyboard page ordering, component search, valid insertion, and invalid target rejection.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- canvas.test.ts
git add frontend/src/features/builder/canvas
git commit -m "feat: render builder canvas and layers"
```

## Task 8: Generate inspector controls from schemas

**Files:**

- Create: `frontend/src/features/builder/inspector/value.ts`
- Create: `frontend/src/features/builder/inspector/BuilderInspector.vue`
- Create: `frontend/src/features/builder/inspector/InspectorField.vue`
- Create: `frontend/src/features/builder/inspector/ResponsiveField.vue`
- Create: `frontend/src/features/builder/inspector/inspector.test.ts`

- [ ] **Step 1: Write failing validation/inheritance tests**

```ts
// @vitest-environment happy-dom
it('keeps invalid numeric input and emits no command', async () => {
  const wrapper = mount(InspectorField, { props: { field: { kind: 'number', key: 'gap', label: '间距', min: 0, max: 64, step: 1 }, modelValue: 16 } })
  await wrapper.get('input').setValue('999')
  await wrapper.get('input').trigger('blur')
  expect(wrapper.get('[role="alert"]').text()).toContain('0–64')
  expect(wrapper.emitted('commit')).toBeUndefined()
})

it('labels inherited tablet values', () => {
  const wrapper = mount(ResponsiveField, { props: { breakpoint: 'tablet', value: { base: 1, desktop: 3 } } })
  expect(wrapper.text()).toContain('继承移动端：1')
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- inspector.test.ts`

Expected: FAIL because inspector components are absent.

- [ ] **Step 3: Implement explicit commit semantics**

Map text/number/select/boolean schemas to Naive UI. Text and number preview locally and commit after 300 ms or blur; select/boolean commit immediately. Invalid values remain visible and emit no command. Convert valid changes to `UpdateProps`, `UpdateResponsiveValue`, `BindDataSource`, `UpdateVisibility`, or `UpdateEffects`; group content/layout/style/responsive/motion/data/accessibility/advanced fields and enforce capabilities.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- inspector.test.ts
git add frontend/src/features/builder/inspector
git commit -m "feat: add schema driven builder inspector"
```

## Task 9: Assemble selected responsive workspace A

**Files:**

- Modify: `frontend/src/features/builder/views/BuilderEditorView.vue`
- Create: `frontend/src/features/builder/views/BuilderTopbar.vue`
- Create: `frontend/src/features/builder/views/BuilderToolRail.vue`
- Create: `frontend/src/features/builder/views/BuilderResourcePanel.vue`
- Create: `frontend/src/features/builder/views/BuilderMobileActions.vue`
- Create: `frontend/src/features/builder/views/useBuilderViewport.ts`
- Create: `frontend/src/features/builder/styles/editor.css`
- Modify: `frontend/src/features/builder/views/BuilderEditorView.test.ts`

- [ ] **Step 1: Write failing viewport tests**

```ts
it.each([
  [1440, 'desktop', true, false],
  [900, 'tablet', false, true],
  [390, 'mobile', false, true],
])('uses capability layout at %dpx', async (width, mode, permanentInspector, compactNav) => {
  setViewport(width)
  const wrapper = mount(BuilderEditorView, builderViewMountOptions())
  expect(wrapper.attributes('data-editor-mode')).toBe(mode)
  expect(wrapper.find('[data-permanent-inspector]').exists()).toBe(permanentInspector)
  expect(wrapper.find('[data-compact-navigation]').exists()).toBe(compactNav)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- BuilderEditorView.test.ts`

Expected: FAIL because workspace pieces are absent.

- [ ] **Step 3: Implement responsive shell**

Desktop renders stable rail, collapsible resource panel, canvas, and collapsible inspector. Tablet uses rail plus drawers. Mobile renders preview and bottom actions for content/theme/version/save and does not mount the drag provider. `BuilderTopbar` wires back navigation, page title, save state, undo/redo, breakpoint, zoom, preview mode, version creation, and a disabled generation action with explanation. Use `useMediaQuery` at 1200/768; restore focus to the rail trigger on close. The view obtains the current actor/token from the existing workspace context, rejects an invalid document ID before fetching, exposes loading/read-only/not-found/unavailable states, and labels the future generation action as unavailable. `VITE_BUILDER_EDITOR_ENABLED=false` redirects the standalone route to `/templates` without deleting data. CSS targets only explicit `.builder-*` classes.

- [ ] **Step 4: Verify GREEN/build and commit**

```bash
npm --prefix frontend test -- BuilderEditorView.test.ts
npm --prefix frontend run build
git add frontend/src/features/builder/views frontend/src/features/builder/styles
git commit -m "feat: assemble responsive builder workspace"
```

## Task 10: Make template cloning exactly idempotent

**Files:**

- Create: `backend/internal/generator/builder_creation_receipt_schema.go`
- Modify: `backend/internal/generator/schema_migration_test.go`
- Create: `deployments/mysql/003_builder_creation_receipts.up.sql`
- Create: `deployments/mysql/003_builder_creation_receipts.down.sql`
- Modify: `backend/internal/storage/migrations.go`
- Modify: `backend/cmd/server/main.go`
- Modify: `backend/cmd/server/main_test.go`
- Modify: `backend/internal/builderapp/ports.go`
- Modify: `backend/internal/builderapp/records.go`
- Modify: `backend/internal/builderapp/templates.go`
- Modify: `backend/internal/builderapi/handler.go`
- Modify: `backend/internal/storage/builder_mysql_versions.go`
- Create: `backend/internal/builderapp/template_clone_idempotency_test.go`
- Modify: `backend/internal/builderapi/handler_test.go`
- Modify: `backend/internal/storage/builder_mysql_integration_test.go`
- Modify: `scripts/dev-backend-local-mysql.sh`
- Modify: `scripts/dev-backend-docker-mysql.sh`
- Modify: `scripts/verify-builder-migration.sh`
- Modify: `scripts/verify-builder-migration_test.sh`
- Modify: `docs/builder-persistence-runbook.md`
- Modify: `README.md`
- Modify: `backend/README.md`

- [ ] **Step 1: Write failing migration and exact-replay tests**

```go
func TestCloneTemplateExactReplay(t *testing.T) {
    fixture := newTemplateCloneFixture(t)
    request := fixture.request("clone-key-1")
    first, err := fixture.service.CloneTemplate(t.Context(), fixture.actor, request)
    require.NoError(t, err)
    second, err := fixture.service.CloneTemplate(t.Context(), fixture.actor, request)
    require.NoError(t, err)
    require.Equal(t, first.Project.ID, second.Project.ID)
    require.Equal(t, first.Document.Document.ID, second.Document.Document.ID)
    require.Equal(t, 1, fixture.projectCreateCount())
}

func TestCloneTemplateRejectsChangedPayloadForSameKey(t *testing.T) {
    fixture := newTemplateCloneFixture(t)
    _, err := fixture.service.CloneTemplate(t.Context(), fixture.actor, fixture.request("clone-key-1"))
    require.NoError(t, err)
    changed := fixture.request("clone-key-1")
    changed.ProjectName = "changed"
    _, err = fixture.service.CloneTemplate(t.Context(), fixture.actor, changed)
    require.ErrorIs(t, err, builderapp.ErrIdempotencyKeyReused)
}
```

The migration contract test requires `yk_builder_creation_receipts` with unique key `(actor_id,operation_scope,idempotency_key)`, request fingerprint, terminal response JSON, project/document IDs, processing lease, expiry, timestamps, comments, and reverse-order down SQL.

Add server/startup tests requiring applied and verified migration 003 before Builder persistence is enabled. Add shell contract cases that protect all nine Builder tables, insert/clean one synthetic creation receipt, use latest confirmation `003`, restore partial down in version order, and preserve the existing `--recover-002` compatibility alias while introducing `--recover-latest`.

- [ ] **Step 2: Verify RED**

```bash
cd backend
go test ./internal/generator ./internal/builderapp ./internal/builderapi -run 'CreationReceipt|CloneTemplateExact|CloneTemplateRejects' -v
```

Expected: compile/test FAIL because migration/receipt ports and clone idempotency do not exist.

- [ ] **Step 3: Implement migration 003 and receipt contract**

```go
type CreationReceiptReservation struct {
    ID string
    ActorID string
    OperationScope string
    IdempotencyKey string
    RequestFingerprint string
    ProcessingToken string
    ProcessingExpiresAt time.Time
    ExpiresAt time.Time
}
type CreationReceipt struct {
    CreationReceiptReservation
    Status ReceiptStatus
    ProjectID string
    DocumentID string
    ResponseJSON json.RawMessage
    ErrorCode string
    CompletedAt *time.Time
}
```

Add Store methods to reserve, lock, and complete creation receipts. Migration 003 must not alter 001/002 tables, must use detailed Chinese comments, and must retain terminal receipts long enough for safe client retries. Repository operations require a transaction and enforce actor/scope/key/fingerprint consistency. Server startup, private migration endpoint, and both dev scripts migrate/verify the latest target 003; documentation distinguishes safe application rollback from destructive schema down.

- [ ] **Step 4: Integrate clone reservation and replay**

`CloneTemplateRequest` carries validated `IdempotencyKey` and SHA-256 `RequestFingerprint`. Reserve before cloning; one owner performs the existing atomic project/document clone; terminal success stores canonical response JSON and IDs. Same key/fingerprint returns the stored result; same key/different fingerprint returns `ErrIdempotencyKeyReused`; an unexpired processing lease returns the stable in-progress error; an expired lease can be taken over without duplicating an already committed clone.

The HTTP clone route requires exactly one valid `Idempotency-Key` header, computes the canonical fingerprint from template ID plus strict request body, and replays the same status/body/ETag.

- [ ] **Step 5: Verify GREEN including isolated MySQL**

```bash
cd backend
go test -count=1 ./internal/generator ./internal/builderapp ./internal/builderapi ./internal/storage
go test -race ./internal/builderapp ./internal/builderapi ./internal/storage
go vet ./...
cd ..
bash -n scripts/verify-builder-migration.sh scripts/dev-backend-local-mysql.sh scripts/dev-backend-docker-mysql.sh
bash scripts/verify-builder-migration_test.sh
```

Run migration up-to-003/down-to-002/up-to-003 and the full protected down-to-001/up-to-003 roundtrip only against a new tmpfs MySQL database. Run concurrent clone/replay tests there. Expected: one project/document for concurrent identical requests, deterministic replay, changed-payload rejection, nine final Builder tables, and clean recovery. Existing databases receive read-only preflight only.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/generator deployments/mysql backend/internal/storage backend/internal/builderapp backend/internal/builderapi backend/cmd/server scripts docs/builder-persistence-runbook.md README.md backend/README.md
git commit -m "feat: make builder template cloning idempotent"
```

## Task 11: Connect template clone flow to editor route

**Files:**

- Modify: `frontend/src/views/TemplatesView.vue`
- Modify: `frontend/src/types.ts`
- Create: `frontend/src/features/builder/views/StartTemplateDialog.vue`
- Create: `frontend/src/features/builder/views/StartTemplateDialog.test.ts`

- [ ] **Step 1: Write failing clone/navigation test**

```ts
it('clones once and replaces route with returned document ID', async () => {
  const cloneTemplate = vi.fn().mockResolvedValue({ document: { document: { id: 'bdoc_created' } }, project: { id: 'proj_created' } })
  const replaceRoute = vi.fn()
  const wrapper = mount(StartTemplateDialog, { props: { template: officialTemplate('btpl_official', 1), cloneTemplate, replaceRoute } })
  await wrapper.get('[name="projectName"]').setValue('我的主页')
  await wrapper.get('[type="submit"]').trigger('submit')
  expect(cloneTemplate).toHaveBeenCalledTimes(1)
  expect(replaceRoute).toHaveBeenCalledWith({ name: 'builder-editor', params: { documentId: 'bdoc_created' } })
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- StartTemplateDialog.test.ts`

Expected: FAIL because dialog is absent.

- [ ] **Step 3: Implement official/personal tabs and start dialog**

Keep Builder template DTOs separate from legacy `TemplateOption`. Show only official/my-template tabs. Both direct-use and edit use the same clone call/idempotency key; direct-use routes to `/projects`, edit routes to `builder-editor`. Disable repeated submission and display request ID on failure.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- StartTemplateDialog.test.ts
git add frontend/src/views/TemplatesView.vue frontend/src/types.ts frontend/src/features/builder/views/StartTemplateDialog*
git commit -m "feat: start builder projects from templates"
```

## Task 12: Add versions, conflicts, and secure recovery UI

**Files:**

- Create: `frontend/src/features/builder/views/BuilderVersionDrawer.vue`
- Create: `frontend/src/features/builder/views/BuilderConflictDialog.vue`
- Create: `frontend/src/features/builder/views/BuilderRecoveryDialog.vue`
- Create: `frontend/src/features/builder/views/SavePersonalTemplateDialog.vue`
- Create: `frontend/src/features/builder/views/sessionDialogs.test.ts`
- Modify: `frontend/src/features/builder/views/BuilderTopbar.vue`

- [ ] **Step 1: Write failing no-overwrite test**

```ts
it('offers no silent overwrite for a node conflict', () => {
  const wrapper = mount(BuilderConflictDialog, { props: { conflict: nodeConflictFixture() } })
  expect(wrapper.text()).toContain('重新载入最新版本')
  expect(wrapper.text()).toContain('导出本地恢复副本')
  expect(wrapper.text()).toContain('先创建服务端版本')
  expect(wrapper.text()).not.toContain('自动覆盖')
})
```

Add tests rejecting recovery from another actor, another document, over 24 hours old, or over 256 KB.

Add a test that waits for pending autosave, creates/chooses an immutable version, posts name/slug/description with the current ETag, and shows the new personal template without mutating the official source.

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- sessionDialogs.test.ts`

Expected: FAIL because dialogs are absent.

- [ ] **Step 3: Implement explicit workflows**

Version drawer lists/creates/restores immutable versions using current ETag. Conflict emits only `reload`, `export-recovery`, or `version-server`. Recovery verifies actor/document/age/size before replay/download/discard; exported JSON includes schema/base/page/commands/timestamps and excludes tokens. `SavePersonalTemplateDialog` flushes autosave, creates or selects a version, validates name/slug/description, calls the existing document-template endpoint, and routes to the “我的模板” catalog state after success.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- sessionDialogs.test.ts
git add frontend/src/features/builder/views frontend/src/features/builder/session/recovery.ts
git commit -m "feat: add builder conflict and version workflows"
```

## Task 13: Localize, document, and verify Phase 3A

**Files:**

- Modify: `frontend/src/i18n/locales/zh-CN.json`
- Modify: `frontend/src/i18n/locales/en.json`
- Modify: `frontend/src/i18n/locales/ja.json`
- Create: `frontend/src/features/builder/accessibility.test.ts`
- Create: `docs/builder-editor-runbook.md`
- Modify: `README.md`

- [ ] **Step 1: Write failing locale/keyboard contract**

```ts
it('ships required builder keys in all locales', () => {
  const required = ['builder.title', 'builder.save.saved', 'builder.save.retrying', 'builder.drag.moved', 'builder.conflict.title']
  for (const key of required) for (const locale of [zh, en, ja]) expect(readKey(locale, key)).toEqual(expect.any(String))
})
```

Mount the workspace and assert keyboard panel open/close, menu move, Chinese live-region announcement, and focus return to the moved node.

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- accessibility.test.ts`

Expected: FAIL on missing locale/live-region behavior.

- [ ] **Step 3: Add locales and runbook**

Document feature flag/API prerequisites, device matrix, save/conflict/recovery states, keyboard commands, dependency isolation, rollback, and troubleshooting. Update README with route and verification commands.

- [ ] **Step 4: Run automated acceptance**

```bash
cd backend && go test -count=1 ./... && go test -race ./cmd/server ./internal/builder ./internal/builderapi ./internal/builderapp ./internal/storage && go vet ./...
cd ../frontend && npm test && npm run build
cd ../templates/personal-homepage-vue/source && npm run build
cd ../../.. && git diff --check
```

Browser matrix:

```text
/templates -> 开始编辑 -> /builder/:documentId
1440x900: full rail/panels, drag and keyboard move
900x1024: drawers, reorder, nested move rejected
390x844: preview/light edit, no drag provider, no horizontal overflow
offline/5xx: retained pending command and bounded retry
409: explicit conflict dialog and no overwrite
reduced motion: editor transition flourishes disabled
```

Expected: all checks PASS; no uncaught browser errors; editor is a separate lazy chunk.

- [ ] **Step 5: Record evidence and commit**

Append exact test counts, chunk sizes, viewports, API requests, baseline warnings, and rollback to the runbook without secrets.

```bash
git add frontend/src/i18n frontend/src/features/builder/accessibility.test.ts docs/builder-editor-runbook.md README.md
git commit -m "docs: record builder editor acceptance"
```

- [ ] **Step 6: Review gate**

Review the complete Phase 3A range for specification and quality. Phase 3B starts only at Critical 0 / Important 0; each finding receives a failing regression test before its fix.
## Plan self-review coverage map

- Spec sections 2–6 (goals, boundaries, architecture, routes): Tasks 1–3, 10–11.
- Sections 7–9 (workspace, drag, responsive policy): Tasks 4–5 and 7–9.
- Sections 10–11 (state, autosave, conflict, recovery): Tasks 6, 10, and 12.
- Sections 12–14 (accessibility, security, dependencies/performance): Tasks 1–5, 7–9, and 13.
- Sections 15–16 (verification, compatibility, rollback): Tasks 10 and 13.
- Cross-language command parity, page management, personal-template save, exact clone replay, migration 003, and safe database recovery are explicit tasks rather than implicit implementation details.
