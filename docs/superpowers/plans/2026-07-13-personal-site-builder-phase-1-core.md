# Personal Site Builder Phase 1 Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify the versioned, template-agnostic builder core shared semantically by the Vue editor and Go API without changing database or runtime UI behavior.

**Architecture:** Add a focused builder feature directory in the frontend and a matching `backend/internal/builder` domain package. Both sides use the same stable identifiers and canonical fixture document; TypeScript owns editor commands/history while Go owns server-side validation and command revalidation.

**Tech Stack:** Vue 3.5, TypeScript 5.9, Vitest, Go 1.26 standard library.

---

## File map

- Create `frontend/vitest.config.ts` for unit tests.
- Create `frontend/src/features/builder/core/{types,fixtures,validation,registry,commands,history,migrations}.ts` and colocated tests.
- Modify `frontend/package.json` and `frontend/package-lock.json` for Vitest only.
- Create `backend/internal/builder/{model,fixture,validation,registry,command,migration}.go` and focused tests.
- Create `backend/internal/builder/testdata/document-v1.json` as the canonical cross-language fixture.
- Modify `README.md` with the Phase 1 boundary and commands.

## Task 1: Add the frontend test harness

**Files:**
- Modify: `frontend/package.json`
- Create: `frontend/vitest.config.ts`
- Create: `frontend/src/features/builder/core/smoke.test.ts`
- Create: `frontend/src/features/builder/core/types.ts`

- [ ] **Step 1: Write the failing smoke test**

```ts
import { describe, expect, it } from 'vitest'
import { BUILDER_SCHEMA_VERSION } from './types'

describe('builder core', () => {
  it('exposes schema version 1', () => {
    expect(BUILDER_SCHEMA_VERSION).toBe(1)
  })
})
```

- [ ] **Step 2: Add scripts and install Vitest**

Add these scripts to `frontend/package.json`:

```json
"test": "vitest run",
"test:watch": "vitest"
```

Run:

```bash
npm --prefix frontend install --save-dev vitest
```

Create `frontend/vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    clearMocks: true,
  },
})
```

- [ ] **Step 3: Verify the test fails for the missing contract**

```bash
npm --prefix frontend test -- --run src/features/builder/core/smoke.test.ts
```

Expected: FAIL because `./types` does not exist.

- [ ] **Step 4: Add the minimal contract constant**

```ts
export const BUILDER_SCHEMA_VERSION = 1 as const
export type BuilderSchemaVersion = typeof BUILDER_SCHEMA_VERSION
```

- [ ] **Step 5: Verify tests and build**

```bash
npm --prefix frontend test -- --run src/features/builder/core/smoke.test.ts
npm --prefix frontend run build
```

Expected: one passing test and a successful build.

- [ ] **Step 6: Commit**

```bash
git add frontend/package.json frontend/package-lock.json frontend/vitest.config.ts frontend/src/features/builder/core/smoke.test.ts frontend/src/features/builder/core/types.ts
git commit -m "test: add builder core unit test harness"
```

## Task 2: Define the v1 TypeScript document contract

**Files:**
- Modify: `frontend/src/features/builder/core/types.ts`
- Create: `frontend/src/features/builder/core/fixtures.ts`
- Create: `frontend/src/features/builder/core/types.test.ts`

- [ ] **Step 1: Write the failing fixture test**

```ts
import { describe, expect, it } from 'vitest'
import { createBuilderFixture } from './fixtures'

describe('builder document fixture', () => {
  it('contains a stable home page and mobile-first breakpoints', () => {
    const document = createBuilderFixture()
    expect(document.schemaVersion).toBe(1)
    expect(document.pages[0]?.routePath).toBe('/')
    expect(document.pages[0]?.root.kind).toBe('page-root')
    expect(document.globalSettings.breakpoints.map(item => item.id)).toEqual([
      'mobile',
      'tablet',
      'desktop',
    ])
  })
})
```

- [ ] **Step 2: Run it and confirm failure**

```bash
npm --prefix frontend test -- --run src/features/builder/core/types.test.ts
```

Expected: FAIL because `fixtures.ts` and the document types are missing.

- [ ] **Step 3: Implement the complete public v1 types**

```ts
export type BuilderNodeKind =
  | 'page-root' | 'section' | 'container' | 'grid'
  | 'stack' | 'slot' | 'component'

export type BreakpointId = 'mobile' | 'tablet' | 'desktop'

export interface BreakpointDefinition {
  id: BreakpointId
  minWidth: number
}

export interface ResponsiveValue<T> {
  base: T
  tablet?: T
  desktop?: T
}

export interface DataBinding {
  sourceId: string
  path: string
}

export interface BuilderEffectConfig {
  id: string
  enabled: boolean
  intensity: 'low' | 'medium' | 'high'
  options: Record<string, string | number | boolean>
}

export interface BuilderNode {
  id: string
  kind: BuilderNodeKind
  componentType: string
  componentVersion: number
  props: Record<string, unknown>
  styles: Record<string, ResponsiveValue<unknown>>
  responsive: Record<string, ResponsiveValue<unknown>>
  effects: BuilderEffectConfig[]
  bindings: Record<string, DataBinding>
  visibility: ResponsiveValue<boolean>
  editor: { locked: boolean; label?: string }
  children: Record<string, BuilderNode[]>
}

export interface BuilderPage {
  id: string
  key: string
  title: string
  routePath: string
  sortOrder: number
  seo: { title: string; description: string }
  root: BuilderNode
}

export interface BuilderDocument {
  id: string
  projectId: string
  templatePackageId: string
  schemaVersion: BuilderSchemaVersion
  revision: number
  globalSettings: {
    defaultThemeId: string
    breakpoints: BreakpointDefinition[]
    typography: { display: string; body: string; mono: string }
    seoDefaults: { titleSuffix: string; description: string }
  }
  dataSources: Record<string, unknown>
  assetIds: string[]
  pages: BuilderPage[]
}
```

- [ ] **Step 4: Add a deterministic fixture**

Implement `createBuilderFixture()` with IDs `builder-fixture-v1`, `fixture-project`, and `personal-site`; revision `0`; breakpoints `mobile:0`, `tablet:768`, `desktop:1200`; typography and SEO defaults; no initial assets; and a `/` tree `PageRoot -> Section -> Container -> hero-main` stored under named `default` slots.

- [ ] **Step 5: Verify and commit**

```bash
npm --prefix frontend test -- --run src/features/builder/core/types.test.ts
npm --prefix frontend run build
git add frontend/src/features/builder/core/types.ts frontend/src/features/builder/core/fixtures.ts frontend/src/features/builder/core/types.test.ts
git commit -m "feat: define builder document v1 contract"
```

Expected: test and build PASS.

## Task 3: Add registry and document validation

**Files:**
- Create: `frontend/src/features/builder/core/registry.ts`
- Create: `frontend/src/features/builder/core/registry.test.ts`
- Create: `frontend/src/features/builder/core/validation.ts`
- Create: `frontend/src/features/builder/core/validation.test.ts`

- [ ] **Step 1: Write failing behavior tests**

```ts
expect(validateBuilderDocument(createBuilderFixture(), registry)).toEqual([])
expect(validateBuilderDocument({ ...createBuilderFixture(), pages: [] }, registry))
  .toContainEqual(expect.objectContaining({ code: 'home_page_required' }))
expect(registry.canPlace('layout.container', 'layout.section', 'default')).toBe(true)
expect(registry.canPlace('content.hero', 'layout.grid', 'default')).toBe(false)
```

- [ ] **Step 2: Verify failure**

```bash
npm --prefix frontend test -- --run src/features/builder/core/registry.test.ts src/features/builder/core/validation.test.ts
```

Expected: FAIL because modules are missing.

- [ ] **Step 3: Implement registry contracts**

```ts
export interface ComponentDescriptor {
  type: string
  version: number
  nodeKind: BuilderNodeKind
  allowedParents: string[]
  slots: Record<string, { accepts: string[]; min: number; max?: number }>
  defaultProps: Record<string, unknown>
}

export interface BuilderValidationError {
  code: string
  path: string
  message: string
}
```

Implement `register`, `get`, `list`, and `canPlace`. Duplicate type/version and unknown descriptor references are configuration errors and must throw.

- [ ] **Step 4: Implement recursive validation**

Validate schema version, unique node IDs, exactly one `/` page, unique routes/page keys, `PageRoot` roots, registered component versions, slot limits, and parent-child placement. Return structured errors for user-document problems.

- [ ] **Step 5: Verify and commit**

```bash
npm --prefix frontend test -- --run src/features/builder/core/registry.test.ts src/features/builder/core/validation.test.ts
npm --prefix frontend test
git add frontend/src/features/builder/core/registry.ts frontend/src/features/builder/core/registry.test.ts frontend/src/features/builder/core/validation.ts frontend/src/features/builder/core/validation.test.ts
git commit -m "feat: validate builder documents and placement"
```

Expected: all frontend tests PASS.

## Task 4: Implement commands and bounded history

**Files:**
- Create: `frontend/src/features/builder/core/commands.ts`
- Create: `frontend/src/features/builder/core/commands.test.ts`
- Create: `frontend/src/features/builder/core/history.ts`
- Create: `frontend/src/features/builder/core/history.test.ts`

- [ ] **Step 1: Write failing inverse-command tests**

```ts
const before = createBuilderFixture()
const result = executeBuilderCommand(before, registry, {
  type: 'UpdateProps',
  nodeId: 'hero-main',
  patch: { alignment: 'center' },
})
expect(findNode(result.document, 'hero-main')?.props.alignment).toBe('center')
expect(executeBuilderCommand(result.document, registry, result.inverse).document).toEqual(before)
```

Also test insert, move across containers, remove, duplicate with explicit new IDs, wrapping nodes, responsive value update, data binding, theme application, snapshot restore, root-removal rejection, and redo clearing after a new command.

- [ ] **Step 2: Verify failure**

```bash
npm --prefix frontend test -- --run src/features/builder/core/commands.test.ts src/features/builder/core/history.test.ts
```

Expected: FAIL because command/history modules are missing.

- [ ] **Step 3: Implement the command union**

```ts
export type BuilderCommand =
  | { type: 'InsertNode'; parentId: string; slot: string; index: number; node: BuilderNode }
  | { type: 'MoveNode'; nodeId: string; parentId: string; slot: string; index: number }
  | { type: 'RemoveNode'; nodeId: string }
  | { type: 'DuplicateNode'; nodeId: string; newIds: Record<string, string> }
  | { type: 'WrapNodes'; nodeIds: string[]; parentId: string; slot: string; index: number; wrapper: BuilderNode }
  | { type: 'UpdateProps'; nodeId: string; patch: Record<string, unknown> }
  | { type: 'UpdateResponsiveValue'; nodeId: string; property: string; breakpoint: BreakpointId; value: unknown }
  | { type: 'BindDataSource'; nodeId: string; property: string; binding: DataBinding | null }
  | { type: 'ApplyTheme'; themeId: string }
  | { type: 'RestoreSnapshot'; document: BuilderDocument }
```

`executeBuilderCommand` clones affected branches, validates placement, and returns `{ document, inverse }`. It never mutates its input.

- [ ] **Step 4: Implement `BuilderHistory`**

Provide `apply`, `undo`, `redo`, `canUndo`, and `canRedo`; default to 100 entries; and clear redo after applying a new command following undo.

- [ ] **Step 5: Verify and commit**

```bash
npm --prefix frontend test -- --run src/features/builder/core/commands.test.ts src/features/builder/core/history.test.ts
npm --prefix frontend test
npm --prefix frontend run build
git add frontend/src/features/builder/core/commands.ts frontend/src/features/builder/core/commands.test.ts frontend/src/features/builder/core/history.ts frontend/src/features/builder/core/history.test.ts
git commit -m "feat: add builder commands and history"
```

Expected: tests and build PASS.

## Task 5: Add explicit contiguous migrations

**Files:**
- Create: `frontend/src/features/builder/core/migrations.ts`
- Create: `frontend/src/features/builder/core/migrations.test.ts`

- [ ] **Step 1: Write failing migration tests**

```ts
expect(migrateBuilderDocument(createBuilderFixture()).schemaVersion).toBe(1)
expect(() => migrateBuilderDocument({ schemaVersion: 99 })).toThrow(/unsupported/i)
expect(() => registerBuilderMigration(1, 3, value => value)).toThrow(/contiguous/i)
```

- [ ] **Step 2: Verify failure**

```bash
npm --prefix frontend test -- --run src/features/builder/core/migrations.test.ts
```

Expected: FAIL because the migration module is missing.

- [ ] **Step 3: Implement migration registration**

Expose `registerBuilderMigration(from, to, migrate)` and `migrateBuilderDocument(input)`. Reject future versions, missing steps, non-contiguous steps, and steps that do not advance exactly one version. Version 1 returns a validated clone.

- [ ] **Step 4: Verify and commit**

```bash
npm --prefix frontend test -- --run src/features/builder/core/migrations.test.ts
npm --prefix frontend test
git add frontend/src/features/builder/core/migrations.ts frontend/src/features/builder/core/migrations.test.ts
git commit -m "feat: add builder schema migrations"
```

Expected: all tests PASS.

## Task 6: Add the matching Go domain package

**Files:**
- Create: `backend/internal/builder/model.go`
- Create: `backend/internal/builder/fixture.go`
- Create: `backend/internal/builder/validation.go`
- Create: `backend/internal/builder/registry.go`
- Create: `backend/internal/builder/command.go`
- Create: `backend/internal/builder/migration.go`
- Create: `backend/internal/builder/builder_test.go`

- [ ] **Step 1: Write failing Go tests**

```go
func TestFixtureValidates(t *testing.T) {
    document := FixtureDocument()
    if problems := ValidateDocument(document, FixtureRegistry()); len(problems) != 0 {
        t.Fatalf("expected valid fixture, got %+v", problems)
    }
}

func TestUpdatePropsRoundTrip(t *testing.T) {
    before := FixtureDocument()
    after, inverse, err := ApplyCommand(before, FixtureRegistry(), Command{
        Type: "UpdateProps",
        NodeID: "hero-main",
        Patch: map[string]any{"alignment": "center"},
    })
    if err != nil { t.Fatal(err) }
    restored, _, err := ApplyCommand(after, FixtureRegistry(), inverse)
    if err != nil { t.Fatal(err) }
    if !reflect.DeepEqual(restored, before) { t.Fatal("inverse did not restore document") }
}
```

- [ ] **Step 2: Verify failure**

```bash
go test ./backend/internal/builder -v
```

Expected: FAIL because the package does not exist.

- [ ] **Step 3: Implement JSON-compatible models and comments**

Mirror TypeScript JSON field names exactly. Use typed node/command strings and `map[string]any` only for schema-governed props and data. Add useful comments explaining document revisions, node semantics, bindings, responsive values, and effects.

- [ ] **Step 4: Implement registry, validation, command application, and migration**

Return `ValidationError{Code, Path, Message}` for invalid documents. Return Go errors for configuration faults. Revalidate placement on every command and return an inverse command without mutating input.

- [ ] **Step 5: Verify and commit**

```bash
go test ./backend/internal/builder -v
go test ./...
git add backend/internal/builder
git commit -m "feat: add builder domain core"
```

Expected: builder and complete Go suites PASS.

## Task 7: Lock the cross-language contract

**Files:**
- Create: `backend/internal/builder/testdata/document-v1.json`
- Modify: `frontend/src/features/builder/core/fixtures.ts`
- Create: `frontend/src/features/builder/core/contract.test.ts`
- Modify: `backend/internal/builder/builder_test.go`
- Modify: `README.md`

- [ ] **Step 1: Add the canonical fixture**

Serialize the exact v1 fixture to `backend/internal/builder/testdata/document-v1.json`. Change TypeScript `createBuilderFixture()` to import the JSON and return `structuredClone(fixture) as BuilderDocument`.

- [ ] **Step 2: Add contract tests on both sides**

Frontend:

```ts
it('loads and validates the canonical fixture', () => {
  expect(validateBuilderDocument(createBuilderFixture(), registry)).toEqual([])
})
```

Go:

```go
func TestCanonicalFixtureJSON(t *testing.T) {
    payload, err := os.ReadFile("testdata/document-v1.json")
    if err != nil { t.Fatal(err) }
    var document Document
    if err := json.Unmarshal(payload, &document); err != nil { t.Fatal(err) }
    if problems := ValidateDocument(document, FixtureRegistry()); len(problems) != 0 {
        t.Fatalf("fixture invalid: %+v", problems)
    }
}
```

- [ ] **Step 3: Document the Phase 1 boundary**

Add a root README section stating that the core lives in `frontend/src/features/builder/core` and `backend/internal/builder`; the canonical fixture is under `backend/internal/builder/testdata`; and Phase 1 intentionally has no tables, HTTP routes, editor screen, dnd-kit, personal-site components, or generated output changes.

- [ ] **Step 4: Run complete verification**

```bash
npm --prefix frontend test
npm --prefix frontend run build
go test ./...
npm --prefix templates/personal-homepage-vue/source run build
git diff --check
```

Expected: every test/build passes and `git diff --check` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add backend/internal/builder/testdata/document-v1.json backend/internal/builder/builder_test.go frontend/src/features/builder/core/fixtures.ts frontend/src/features/builder/core/contract.test.ts README.md
git commit -m "test: lock builder v1 contract"
```

## Phase 1 completion checkpoint

Record the frontend test count, Go test result, both frontend build results, canonical schema version, and any contract decision that differs from the approved design. Do not start Phase 2 until this checkpoint is clean.
