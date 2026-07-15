# Personal Site Builder Delivery Roadmap

> **For agentic workers:** Each phase has its own implementation plan. Complete phases in order and keep the legacy generator path working after every phase.

**Goal:** Deliver the complete personal-site builder from the approved design without coupling personal-homepage rules into the reusable builder core.

**Architecture:** The program is split into five delivery milestones. The combined Phase 3 milestone contains two independently testable sub-phases: Phase 3A builds the reusable editor and Phase 3B supplies the complete personal-site package. Later milestones add asset/preview/generation integration and delivery governance.

**Tech Stack:** Go 1.26, Vue 3.5, TypeScript 5.9, Vite 7, Vitest, Naive UI in the main console, `@dnd-kit/vue`, Vue Router, motion-v, Three.js, VueUse, MySQL 8.

---

## Phase order and exit criteria

1. **Builder core contracts**
   - Plan: `docs/superpowers/plans/2026-07-13-personal-site-builder-phase-1-core.md`
   - Exit: TypeScript and Go agree on document/node semantics; registry, command history, validation, and v1 migrations pass isolated tests.
2. **Persistence and HTTP API**
   - Add the documented builder, page, version, template, template-version, media-asset, and reference tables using migration `002` with detailed comments.
   - Exit: clean install, upgrade, rollback, autosave idempotency, optimistic locking, snapshots, template cloning, and personal-template versioning pass Go tests.
3. **Combined editor and personal-site milestone (absorbs the former Phase 4)**
   - Phase 3A adds `/builder/:documentId`, the tool-rail plus collapsible-panel canvas shell, schema-driven inspector, responsive capabilities, history, autosave/conflict handling, keyboard alternatives, and an isolated `@dnd-kit/vue` adapter.
   - Phase 3B adds three identity presets, eight themes, eight pages, twenty components, ten effects, six immutable official templates, and controlled official-template synchronization.
   - Designs: `docs/superpowers/specs/2026-07-15-personal-site-builder-phase-3a-editor-design.md` and `docs/superpowers/specs/2026-07-15-personal-site-builder-phase-3b-personal-package-design.md`.
   - Exit: both sub-phase criteria pass, including desktop/tablet/mobile editing policy, keyboard alternatives, the six-template by eight-theme render matrix, lazy Three.js effects, resource disposal, and reduced-motion/static fallbacks.
4. **Assets, preview, and hybrid generation (formerly Phase 5)**
   - Add media upload/reference management, isolated preview, immutable-version generation, generated TypeScript page definitions, asset collection, and manual-change protection.
   - Exit: generated projects install and build independently; generation is reproducible from a saved version; the editor dependency is absent from output.
5. **Documentation and release verification (formerly Phase 6)**
   - Add generated `README.md`, generated `AGENTS.md`, main-project docs, migration/rollback runbook, full browser matrix, bundle inspection, and performance evidence.
   - Exit: Go tests, frontend tests, both production builds, migration round trip, desktop/tablet/mobile checks, accessibility checks, and performance diagnostics pass.

## Dependency and scope gates

- Install `@dnd-kit/vue` only in Phase 3A and isolate its pre-1.0 API behind a local adapter.
- Install motion-v and Three.js only in Phase 3B; dynamically import Three.js effects and do not add GSAP.
- Do not modify the database in Phase 1.
- Do not add AI image/3D generation, memberships, billing, team templates, marketplace templates, or real-time collaboration in these five milestones.
- If the existing asset schema cannot express composite unique indexes and foreign keys cleanly, Phase 2 must first introduce explicit column/index/constraint metadata while preserving the current API response fields.
- If a phase would break non-personal templates, stop and provide migration, compatibility, rollback, and smaller-alternative analysis before continuing.

## Verification baseline after every phase

```bash
go test ./...
npm --prefix frontend run build
npm --prefix templates/personal-homepage-vue/source run build
```

Once Phase 1 adds frontend tests, also run:

```bash
npm --prefix frontend test
```
