# Personal Site Builder Phase 3B Personal Site Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the complete `personal-site` package with three presets, six immutable official templates, eight pages, twenty components, eight themes, ten effects, curated assets, and controlled official-template synchronization.

**Architecture:** Extend the Phase 3A package protocol with theme/effect/catalog descriptors and keep all personal-site identifiers in one package folder. Canonical official snapshots live in a cross-language catalog consumed by TypeScript preview and an explicit Go sync CLI; ordinary motion uses `motion-v` while WebGL controllers dynamically import Three.js and own deterministic cleanup.

**Tech Stack:** Vue 3.5, TypeScript 5.9, motion-v 2.3, Three.js 0.185, VueUse 14, Vitest 4, Go 1.26, MySQL 8, Phase 2 Builder repository/API, Phase 3A editor package protocol.

---

## File map

- `frontend/src/features/builder/packages/personal-site/catalog/`: IDs, presets, routes, themes, components, effects.
- `frontend/src/features/builder/packages/personal-site/components/`: ten core and ten showcase Vue components.
- `frontend/src/features/builder/packages/personal-site/effects/`: effect registry, motion effects, WebGL lifecycle/controllers.
- `frontend/src/features/builder/packages/personal-site/runtime/`: package factory, theme runtime, visitor preference, fallbacks.
- `backend/internal/personalsite/catalog/`: canonical six-template JSON snapshots and manifest embedded by Go and imported by TypeScript.
- `frontend/public/personal-site/`: versioned curated package assets referenced by the manifest.
- `backend/internal/builderapp/official_templates.go`: application-level dry-run/idempotent synchronization.
- `backend/cmd/template-sync/`: explicit operator CLI.
- `backend/internal/storage/builder_mysql_versions.go`: existing transactional version insertion reused by sync.

## Task 1: Install motion/Three and extend package descriptors

**Files:**

- Modify: `frontend/package.json`
- Modify: `frontend/package-lock.json`
- Modify: `frontend/src/features/builder/packages/types.ts`
- Modify: `frontend/src/features/builder/core/registry.ts`
- Modify: `frontend/src/features/builder/core/validation.ts`
- Modify: `backend/internal/builder/registry.go`
- Modify: `backend/internal/builder/validation.go`
- Modify: `backend/internal/builder/personal_site_registry.go`
- Modify: `backend/internal/builder/personal_site_registry_test.go`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/types.ts`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/catalog.test.ts`

- [ ] **Step 1: Install exact dependencies**

```bash
npm --prefix frontend install motion-v@2.3.0 three@0.185.1
npm --prefix frontend install --save-dev @types/three@0.185.1
```

Expected: lockfile records MIT packages; audit output is reviewed; Three.js is not statically imported by an existing route.

- [ ] **Step 2: Write failing descriptor validation**

```ts
it('rejects package descriptors with incomplete themes or effect fallback', () => {
  expect(() => validatePersonalSiteCatalog({
    ...minimalCatalog(),
    themes: [{ id: 'editorial-minimal', tokens: { colorCanvas: '#fff' } }],
  })).toThrow('theme editorial-minimal is missing semantic token colorText')

  expect(() => validatePersonalSiteCatalog({
    ...minimalCatalog(),
    effects: [{ id: 'particle-field', runtime: 'webgl', fallback: '' }],
  })).toThrow('effect particle-field requires a fallback')
})
```

- [ ] **Step 3: Verify RED**

Run: `npm --prefix frontend test -- catalog.test.ts`

Expected: FAIL because catalog types/validator are absent.

- [ ] **Step 4: Implement exact descriptors**

```ts
export type SemanticThemeToken =
  | 'colorCanvas' | 'colorSurface' | 'colorElevated' | 'colorText'
  | 'colorMuted' | 'colorBorder' | 'colorAccent' | 'colorFocus'
  | 'fontDisplay' | 'fontBody' | 'fontMono' | 'spaceScale'
  | 'containerContent' | 'containerWide' | 'radiusCard' | 'shadowCard'

export interface IdentityPresetDescriptor {
  id: 'technical-leader' | 'indie-maker' | 'design-engineer'
  name: string
  content: Record<string, BuilderJsonValue>
}
export interface PageDescriptor {
  key: 'home' | 'resume' | 'projects' | 'project-detail' | 'gallery' | 'notes' | 'about' | 'contact'
  route: string
  title: string
}
export interface PersonalThemeDescriptor {
  id: string
  name: string
  mode: 'light' | 'dark'
  tokens: Record<SemanticThemeToken, string>
  motionScale: number
  backgroundEffect: string | null
}
export interface PersonalEffectDescriptor {
  id: string
  runtime: 'motion' | 'dom' | 'webgl'
  compatibleComponents: string[]
  conflicts: string[]
  fallback: string
  performanceTier: 1 | 2 | 3
}
export type PersonalPropertySchema =
  | { kind: 'text'; required: boolean; maxLength: number }
  | { kind: 'number'; min: number; max: number }
  | { kind: 'boolean' }
  | { kind: 'enum'; values: string[] }
  | { kind: 'asset'; kinds: Array<'image' | 'video' | 'svg' | 'model' | 'hdr'> }
export interface PersonalSiteCatalog {
  packageId: 'personal-site'
  packageVersion: string
  presets: IdentityPresetDescriptor[]
  pages: PageDescriptor[]
  themes: PersonalThemeDescriptor[]
  effects: PersonalEffectDescriptor[]
}
```

Require exact unique IDs, all semantic tokens, known cross-references, non-empty fallbacks, compatible runtime values, and a semantic package version. Extend both TypeScript and Go component descriptors with the same property-schema types, allowed effect IDs, required accessibility fields, and performance tier. Server validation rejects unknown properties, invalid property values, unsupported effects, and effect/component conflicts; add JSON fixture tests proving the TypeScript and Go registries accept/reject the same payloads.

- [ ] **Step 5: Verify GREEN and commit**

```bash
npm --prefix frontend test -- catalog.test.ts
npm --prefix frontend run build
git add frontend/package.json frontend/package-lock.json frontend/src/features/builder backend/internal/builder
git commit -m "feat: define personal site package catalog"
```

## Task 2: Implement three presets, eight routes, and eight themes

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/catalog/presets.ts`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/pages.ts`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/themes.ts`
- Create: `frontend/src/features/builder/packages/personal-site/runtime/theme.ts`
- Create: `frontend/src/features/builder/packages/personal-site/runtime/themes.css`
- Create: `frontend/src/features/builder/packages/personal-site/runtime/theme.test.ts`

- [ ] **Step 1: Write failing cardinality/precedence tests**

```ts
it('locks the public catalog cardinalities and real routes', () => {
  expect(PERSONAL_PRESETS.map(item => item.id)).toEqual(['technical-leader', 'indie-maker', 'design-engineer'])
  expect(PERSONAL_PAGES.map(item => item.route)).toEqual(['/', '/resume', '/projects', '/projects/:slug', '/gallery', '/notes', '/about', '/contact'])
  expect(PERSONAL_THEMES).toHaveLength(8)
})

it('uses explicit, system, project, then safe theme precedence', () => {
  expect(resolveVisitorTheme({ saved: 'dark-terminal', systemDark: false, project: 'citrus-grid' })).toBe('dark-terminal')
  expect(resolveVisitorTheme({ saved: 'follow-system', systemDark: true, project: 'citrus-grid' })).toBe('dark-terminal')
  expect(resolveVisitorTheme({ saved: 'unknown', systemDark: false, project: 'citrus-grid' })).toBe('citrus-grid')
  expect(resolveVisitorTheme({ saved: 'unknown', systemDark: false, project: 'unknown' })).toBe('editorial-minimal')
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- theme.test.ts`

Expected: FAIL because catalog/runtime files are absent.

- [ ] **Step 3: Implement stable catalog**

Use the exact IDs from the approved Phase 3B design. Define complete semantic tokens for canvas/surface/elevated/text/muted/border/accent/focus, font stacks, scale, spacing, containers, radii, borders, shadows, card/image treatment, and motion. `themes.css` maps all eight explicit `[data-theme="..."]` scopes to the variables. `applyTheme` sets root `data-theme` and documented CSS variables only; components never branch on theme ID.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- theme.test.ts catalog.test.ts
git add frontend/src/features/builder/packages/personal-site/catalog frontend/src/features/builder/packages/personal-site/runtime
git commit -m "feat: add personal site presets pages and themes"
```

## Task 3: Register and render ten core content components

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/components/core/*.vue`
- Create: `frontend/src/features/builder/packages/personal-site/components/core/descriptors.ts`
- Create: `frontend/src/features/builder/packages/personal-site/components/core/core.test.ts`

- [ ] **Step 1: Write failing registry/render test**

```ts
const CORE_IDS = ['site-header', 'site-footer', 'profile-summary', 'project-list', 'case-study', 'resume-timeline', 'skill-matrix', 'note-list', 'contact-panel', 'media-gallery']

it.each(CORE_IDS)('%s has schema, preview, output, empty state, and accessibility metadata', async id => {
  const descriptor = coreDescriptor(id)
  expect(descriptor.version).toBe(1)
  expect(descriptor.inspector.length).toBeGreaterThan(0)
  expect(descriptor.accessibility.label).not.toBe('')
  const component = await descriptor.preview()
  const wrapper = mount(component, { props: descriptor.emptyProps })
  expect(wrapper.find('[data-empty-state]').exists()).toBe(true)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- core.test.ts`

Expected: FAIL because descriptors/components are absent.

- [ ] **Step 3: Implement all core descriptors/components**

Implement the ten exact IDs above. Each descriptor includes version, allowed parents/slots, typed structured props, defaults, inspector groups, responsive defaults, data input, theme/effect capability, empty state, accessibility labels, and lazy preview/output loader. Use real router links, safe text interpolation, explicit component classes, stable avatar/icon dimensions, and no raw HTML.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- core.test.ts
git add frontend/src/features/builder/packages/personal-site/components/core
git commit -m "feat: add personal site core components"
```

## Task 4: Register ten showcase components with static fallbacks

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/components/showcase/*.vue`
- Create: `frontend/src/features/builder/packages/personal-site/components/showcase/descriptors.ts`
- Create: `frontend/src/features/builder/packages/personal-site/components/showcase/showcase.test.ts`

- [ ] **Step 1: Write failing showcase boundary test**

```ts
const SHOWCASE_IDS = ['editorial-hero', 'split-hero', 'scene-hero-3d', 'project-wall-3d', 'horizontal-case-gallery', 'bento-project-grid', 'interactive-career-timeline', 'skill-constellation', 'contribution-heatmap', 'fluid-photo-gallery']

it.each(SHOWCASE_IDS)('%s renders meaningful static content without enhancement', async id => {
  const descriptor = showcaseDescriptor(id)
  const wrapper = mount(await descriptor.preview(), { props: descriptor.fixtureProps, global: { provide: { effectsEnabled: false } } })
  expect(wrapper.text().trim().length).toBeGreaterThan(20)
  expect(wrapper.find('[data-static-fallback]').exists()).toBe(true)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- showcase.test.ts`

Expected: FAIL because showcase components are absent.

- [ ] **Step 3: Implement showcase components**

Implement all ten IDs with distinct DOM composition. 3D/WebGL-capable components first render accessible static poster/grid/masonry content and mount enhancements only through the effect registry. Keep links/buttons semantic, pointer effects optional, keyboard behavior complete, and long content responsive.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- showcase.test.ts
git add frontend/src/features/builder/packages/personal-site/components/showcase
git commit -m "feat: add personal site showcase components"
```

## Task 5: Implement ten-effect registry and motion/DOM effects

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/effects/types.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/registry.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/motion/*.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/effects.test.ts`

- [ ] **Step 1: Write failing conflict/reduced-motion tests**

```ts
it('rejects conflicts and disables continuous effects for reduced motion', () => {
  const registry = createPersonalEffectRegistry()
  expect(() => registry.resolve('scene-hero-3d', ['particle-field', 'shader-gradient'])).toThrow('effect_conflict')
  expect(registry.resolve('editorial-hero', ['scroll-reveal'], { reducedMotion: true })[0]!.mode).toBe('static')
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- effects.test.ts`

Expected: FAIL because effect registry is absent.

- [ ] **Step 3: Implement registry and six non-WebGL effects**

Register all ten IDs. Implement `scroll-reveal`, `magnetic-pointer`, `spotlight-surface`, `kinetic-heading`, `depth-tilt`, and `terminal-sequence` through motion-v/DOM controllers. Each controller has mount/pause/resume/dispose, removes observers/listeners/timers, honors reduced motion and pointer capability, and never hides static content.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- effects.test.ts
git add frontend/src/features/builder/packages/personal-site/effects
git commit -m "feat: add personal site effect registry"
```

## Task 6: Implement lazy Three.js controllers and disposal

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/controller.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/resources.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/particleField.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/shaderGradient.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/imageDistortion.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/projectOrbit.ts`
- Create: `frontend/src/features/builder/packages/personal-site/effects/webgl/lifecycle.test.ts`

- [ ] **Step 1: Write failing lifecycle test**

```ts
it('pauses when hidden and disposes every owned resource once', async () => {
  const resources = fakeThreeResources()
  const controller = createTestWebGLController(resources)
  await controller.mount(canvas)
  visibility.set(false)
  expect(resources.cancelFrame).toHaveBeenCalled()
  controller.dispose()
  controller.dispose()
  expect(resources.geometry.dispose).toHaveBeenCalledTimes(1)
  expect(resources.material.dispose).toHaveBeenCalledTimes(1)
  expect(resources.texture.dispose).toHaveBeenCalledTimes(1)
  expect(resources.renderTarget.dispose).toHaveBeenCalledTimes(1)
  expect(resources.renderer.dispose).toHaveBeenCalledTimes(1)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- lifecycle.test.ts`

Expected: FAIL because WebGL controller/resources are absent.

- [ ] **Step 3: Implement lazy controllers**

Only effect loaders call `import('three')`. Track owned geometry/material/texture/render target/image bitmap/controls/renderer; make disposal idempotent. Pause on document hidden or viewport exit; resume on return; cap DPR and particle density by breakpoint. Context/shader/asset failures return the registered static fallback.

- [ ] **Step 4: Verify GREEN and bundle boundary**

```bash
npm --prefix frontend test -- lifecycle.test.ts
npm --prefix frontend run build
```

Expected: tests PASS; a separate Three/effect chunk exists; a route that does not render a WebGL component does not statically import it.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/features/builder/packages/personal-site/effects/webgl
git commit -m "feat: add lazy personal site webgl effects"
```

## Task 7: Compile six distinct eight-page official snapshots

**Files:**

- Create: `backend/internal/personalsite/catalog/manifest.json`
- Create: `backend/internal/personalsite/catalog/templates/*.json`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/templates.ts`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/templates.test.ts`
- Modify: `backend/internal/builder/personal_site_registry.go`
- Modify: `backend/internal/builder/personal_site_registry_test.go`
- Create: `backend/internal/personalsite/catalog_contract_test.go`

- [ ] **Step 1: Write failing completeness/distinctness test**

```ts
it('contains six distinct templates with every required page', () => {
  const templates = loadOfficialTemplates()
  expect(templates.map(item => item.slug)).toEqual(['technical-vanguard', 'open-source-builder', 'indie-creator', 'digital-atelier', 'design-engineer-portfolio', 'creative-archive'])
  for (const template of templates) {
    expect(template.document.pages.map(page => page.routePath)).toEqual(REQUIRED_ROUTES)
    expect(validateBuilderDocument(template.document, personalSiteRegistry())).toEqual([])
  }
  expect(new Set(templates.map(structuralFingerprint)).size).toBe(6)
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- templates.test.ts`

Expected: FAIL because canonical manifest/snapshots are absent.

- [ ] **Step 3: Add canonical snapshots**

Create all six templates with eight meaningful pages, distinct node trees, sample content, responsive values, recommended themes, default preset, cover, component list, package version, template version, and effects. Use stable source IDs that the clone service remaps. Canonical JSON is UTF-8, sorted deterministically by the compiler, and contains no remote scripts/raw HTML/arbitrary CSS. Expand the Go personal-site registry to all 20 components/effects and require every embedded snapshot to pass `builder.ValidateDocument` before sync.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- templates.test.ts catalog.test.ts
(cd backend && go test ./internal/builder ./internal/personalsite -run 'PersonalSite|CatalogContract' -v)
git add backend/internal/personalsite/catalog backend/internal/personalsite/catalog_contract_test.go backend/internal/builder/personal_site_registry* frontend/src/features/builder/packages/personal-site/catalog
git commit -m "feat: add official personal site templates"
```

## Task 8: Add curated package asset manifest and hash verification

**Files:**

- Create: `frontend/public/personal-site/*`
- Create: `backend/internal/personalsite/catalog/assets.json`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/assets.ts`
- Create: `frontend/src/features/builder/packages/personal-site/catalog/assets.test.ts`

- [ ] **Step 1: Write failing hash/license test**

```ts
it('verifies every referenced package asset', async () => {
  const assets = loadPackageAssets()
  expect(assets.length).toBeGreaterThan(0)
  for (const asset of assets) {
    expect(asset.licenseSource).not.toBe('')
    expect(asset.alt).not.toBe('')
    expect(await sha256(readPublicAsset(asset.path))).toBe(asset.sha256)
  }
  expect(findUnknownTemplateAssetReferences(loadOfficialTemplates(), assets)).toEqual([])
})
```

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- assets.test.ts`

Expected: FAIL because asset manifest/files are absent.

- [ ] **Step 3: Add optimized trusted assets**

Add only versionable assets with stable ID, SHA-256, MIME, dimensions, size, license/source, alt, performance tier, and storage key. Prefer optimized SVG/WebP/AVIF; procedural WebGL scenes need no binary model. Reject oversized files and case-sensitive path mismatch.

- [ ] **Step 4: Verify GREEN and commit**

```bash
npm --prefix frontend test -- assets.test.ts templates.test.ts
git add frontend/public/personal-site backend/internal/personalsite/catalog/assets.json frontend/src/features/builder/packages/personal-site/catalog/assets*
git commit -m "feat: add trusted personal site package assets"
```

## Task 9: Add controlled official-template sync service and CLI

**Files:**

- Create: `backend/internal/personalsite/catalog.go`
- Create: `backend/internal/personalsite/catalog_test.go`
- Create: `backend/internal/builderapp/official_templates.go`
- Create: `backend/internal/builderapp/package_assets.go`
- Create: `backend/internal/builderapp/official_templates_test.go`
- Create: `backend/cmd/template-sync/main.go`
- Create: `backend/cmd/template-sync/main_test.go`
- Modify: `backend/internal/builderapp/audit.go`
- Modify: `backend/internal/builderapp/ports.go`
- Modify: `backend/internal/builderapp/records.go`
- Create: `backend/internal/storage/builder_mysql_assets.go`
- Modify: `backend/internal/storage/builder_mysql_integration_test.go`
- Modify: `backend/README.md`

- [ ] **Step 1: Write failing dry-run/idempotency tests**

```go
func TestOfficialTemplateSyncDryRunAndIdempotency(t *testing.T) {
    catalog := personalsite.MustLoadCatalog()
    transactions := newOfficialTemplateFakeTransactions()
    syncer := builderapp.NewOfficialTemplateSynchronizer(transactions, fixedClock, audit)
    dry, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{DryRun: true})
    require.NoError(t, err)
    require.Equal(t, 6, dry.CreateCount)
    require.Empty(t, transactions.Writes)
    first, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{})
    require.NoError(t, err)
    second, err := syncer.Sync(t.Context(), catalog, builderapp.OfficialSyncOptions{})
    require.NoError(t, err)
    require.Equal(t, 6, first.CreateCount)
    require.Equal(t, 6, second.UnchangedCount)
}
```

Add tests proving a changed hash creates version N+1, a failed template rolls back only that template, personal templates/documents are untouched, official owner is empty, and logs contain no snapshot/DSN.

Add package-asset cases proving the fixed owner scope `system_personal_site`, stable asset ID, storage key, and SHA-256 are immutable; a second identical sync is unchanged; a changed hash under the same asset ID is rejected; and no referenced asset is deleted.

- [ ] **Step 2: Verify RED**

Run: `cd backend && go test ./internal/personalsite ./internal/builderapp ./cmd/template-sync -run Official -v`

Expected: compile FAIL because catalog/synchronizer/CLI are absent.

- [ ] **Step 3: Implement embedded catalog and synchronizer**

```go
type OfficialSyncOptions struct { DryRun bool }
type OfficialSyncResult struct {
    Created []string
    Updated []string
    Unchanged []string
    Rejected map[string]string
}
type OfficialTemplateSynchronizer struct {
    transactions Transactions
    clock Clock
    audit AuditSink
}

type PackageAssetRecord struct {
    ID string
    OwnerID string
    Kind string
    MIMEType string
    ByteSize int64
    StorageProvider string
    ObjectKey string
    SHA256 string
    Width *uint32
    Height *uint32
    MetadataJSON json.RawMessage
    Status string
}
```

Load/validate embedded canonical JSON and every asset hash before DB access. First create or verify immutable package-asset records under owner `system_personal_site`; the Store exposes `GetPackageAsset` and `CreatePackageAsset`, and the MySQL adapter rejects any identity/hash/storage mismatch instead of updating it. For each template, open one transaction, lock/read the current version, compare canonical hash/package version, call existing `CreateTemplateVersion` only for missing/changed snapshots, and advance current version atomically. IDs are deterministic valid repository IDs from the catalog. Never update personal kind/owner, delete assets/versions, mutate documents, or print snapshot bytes.

- [ ] **Step 4: Implement explicit CLI**

```text
template-sync status
template-sync apply --package personal-site --dry-run
template-sync apply --package personal-site
```

The CLI uses existing MySQL env parsing, requires an explicit package, defaults to no write unless `apply` is present, prints created/updated/unchanged/rejected IDs, and returns nonzero on any rejection.

- [ ] **Step 5: Verify GREEN including MySQL adapter**

```bash
cd backend
go test -count=1 ./internal/personalsite ./internal/builderapp ./cmd/template-sync ./internal/storage
go test -race ./internal/builderapp ./cmd/template-sync ./internal/storage
go vet ./...
```

Expected: service/CLI/storage tests PASS. Run optional integration only against a new tmpfs MySQL database and assert second sync produces zero writes.

- [ ] **Step 6: Commit**

```bash
git add backend/internal/personalsite backend/internal/builderapp backend/internal/storage backend/cmd/template-sync backend/README.md
git commit -m "feat: sync official personal site templates"
```

## Task 10: Register package, expose catalog, and run full matrix acceptance

**Files:**

- Create: `frontend/src/features/builder/packages/personal-site/index.ts`
- Modify: `frontend/src/features/builder/packages/provider.ts`
- Modify: `frontend/src/features/builder/views/BuilderEditorView.vue`
- Modify: `frontend/src/views/TemplatesView.vue`
- Modify: `frontend/src/views/ThemesView.vue`
- Modify: `frontend/src/views/PresetsView.vue`
- Create: `frontend/src/features/builder/packages/personal-site/matrix.test.ts`
- Create: `frontend/src/features/builder/packages/personal-site/accessibility.test.ts`
- Create: `docs/personal-site-package-runbook.md`
- Modify: `README.md`
- Modify: `templates/personal-homepage-vue/source/README.md`

- [ ] **Step 1: Write failing 6x8 matrix test**

```ts
for (const template of loadOfficialTemplates()) {
  for (const theme of PERSONAL_THEMES) {
    it(template.slug + ' renders under ' + theme.id, async () => {
      const result = await renderTemplateMatrixCell(template, theme, { reducedMotion: true, webgl: false })
      expect(result.errors).toEqual([])
      expect(result.routes).toEqual(REQUIRED_ROUTES)
      expect(result.missingTokens).toEqual([])
      expect(result.horizontalOverflow).toBe(false)
    })
  }
}
```

Add package registration, visitor theme persistence, keyboard navigation, long content, WebGL failure fallback, repeated mount/dispose, and direct-use/edit clone parity tests.

- [ ] **Step 2: Verify RED**

Run: `npm --prefix frontend test -- matrix.test.ts accessibility.test.ts`

Expected: FAIL until provider/editor/catalog integration is complete.

- [ ] **Step 3: Register and integrate package**

`createPersonalSitePackage()` validates and returns independent registries. Provider registers it once at app composition. Editor resolves it by document package ID. Template catalog reads official/personal Builder API records and enriches official items with trusted manifest cover/pages/themes/components. Themes and presets views display the eight package themes and three identity presets without replacing legacy non-personal catalog data.

- [ ] **Step 4: Run complete automated verification**

```bash
cd backend && go test -count=1 ./... && go test -race ./cmd/server ./cmd/template-sync ./internal/builder ./internal/builderapi ./internal/builderapp ./internal/personalsite ./internal/storage && go vet ./...
cd ../frontend && npm test && npm run build
cd ../templates/personal-homepage-vue/source && npm run build
cd ../../.. && git diff --check
```

Expected: all checks PASS; frontend build has named lazy editor/motion/Three chunks; non-WebGL entry graph excludes Three.

- [ ] **Step 5: Run isolated sync and browser acceptance**

Use a new tmpfs MySQL project. Apply and verify migration 003, run template sync twice, and verify first run creates six official templates/versions plus package assets while second reports six unchanged and no row changes. Then test all templates at 1440x900, 900x1024, and 390x844; verify real routes, eight-theme switching/persistence, reduced motion, unsupported WebGL, keyboard focus, console, overflow, and resource stabilization.

- [ ] **Step 6: Record evidence and commit**

Record exact test/matrix counts, sync IDs/checksums, route chunks, viewports, performance/resource evidence, baseline warnings, rollback, and cleanup without secrets.

```bash
git add frontend/src/features/builder/packages frontend/src/features/builder/views/BuilderEditorView.vue frontend/src/views/TemplatesView.vue docs/personal-site-package-runbook.md README.md templates/personal-homepage-vue/source/README.md
git commit -m "docs: record combined builder phase 3 acceptance"
```

- [ ] **Step 7: Final combined review gate**

Review Phase 3A and Phase 3B complete ranges against both approved specifications. Completion requires Critical 0 / Important 0, clean worktree, removed temporary DB/services/secrets, and preserved legacy generator/non-personal templates.
## Plan self-review coverage map

- Spec sections 2–6 (goals, protocol, stable catalog, six templates): Tasks 1–2 and 7.
- Sections 7–9 (twenty components, ten effects, eight themes): Tasks 2–6.
- Sections 10–11 (content/assets and official synchronization): Tasks 8–9.
- Sections 12–14 (editor integration, security, dependencies/bundles): Tasks 1, 3–6, and 10.
- Sections 15–16 (matrix verification, compatibility, rollback): Tasks 9–10.
- Go and TypeScript registry parity, package-asset persistence, six immutable versions, 48 render cells, WebGL cleanup, and legacy-template isolation are explicit acceptance gates.
