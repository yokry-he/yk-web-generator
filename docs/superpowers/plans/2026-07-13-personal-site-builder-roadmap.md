# Personal Site Builder Delivery Roadmap

> **For agentic workers:** Each phase has its own implementation plan. Complete phases in order and keep the legacy generator path working after every phase.

**Goal:** Deliver the complete personal-site builder from the approved design without coupling personal-homepage rules into the reusable builder core.

**Architecture:** The program is split into six independently testable phases. Phase 1 establishes versioned builder contracts and command semantics; later phases add persistence, editor UI, the personal-site package, asset/preview/generation integration, and delivery governance.

**Tech Stack:** Go 1.26, Vue 3.5, TypeScript 5.9, Vite 7, Vitest, Naive UI in the main console, `@dnd-kit/vue`, Vue Router, motion-v, Three.js, VueUse, MySQL 8.

---

## Phase order and exit criteria

1. **Builder core contracts**
   - Plan: `docs/superpowers/plans/2026-07-13-personal-site-builder-phase-1-core.md`
   - Exit: TypeScript and Go agree on document/node semantics; registry, command history, validation, and v1 migrations pass isolated tests.
2. **Persistence and HTTP API**
   - Add the documented builder, page, version, template, template-version, media-asset, and reference tables using migration `002` with detailed comments.
   - Exit: clean install, upgrade, rollback, autosave idempotency, optimistic locking, snapshots, template cloning, and personal-template versioning pass Go tests.
3. **Canvas-first editor**
   - Add `/builder/:documentId`, a standalone canvas-first shell, schema-driven inspector, responsive breakpoints, history, autosave status, and `@dnd-kit/vue` adapter.
   - Exit: desktop editing and keyboard alternatives pass Vitest and browser checks; tablet/mobile capability restrictions are enforced.
4. **Personal-site package**
   - Add three identity presets, eight themes, eight pages, twenty components, ten effects, and six official starter templates.
   - Exit: every starter template renders under every theme; Three.js effects load lazily and dispose correctly; reduced-motion/static fallbacks pass.
5. **Assets, preview, and hybrid generation**
   - Add media upload/reference management, isolated preview, immutable-version generation, generated TypeScript page definitions, asset collection, and manual-change protection.
   - Exit: generated projects install and build independently; generation is reproducible from a saved version; the editor dependency is absent from output.
6. **Documentation and release verification**
   - Add generated `README.md`, generated `AGENTS.md`, main-project docs, migration/rollback runbook, full browser matrix, bundle inspection, and performance evidence.
   - Exit: Go tests, frontend tests, both production builds, migration round trip, desktop/tablet/mobile checks, accessibility checks, and performance diagnostics pass.

## Dependency and scope gates

- Install `@dnd-kit/vue` only in Phase 3 after Phase 1 contracts are stable.
- Install motion-v and Three.js only in Phase 4; do not add GSAP.
- Do not modify the database in Phase 1.
- Do not add AI image/3D generation, memberships, billing, team templates, marketplace templates, or real-time collaboration in these six phases.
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
