# Personal Site Builder Phase 3A Canvas Editor Design

## 1. Status and relationship to the roadmap

This specification defines Phase 3A of the combined Phase 3 milestone. Phase 3A delivers the reusable canvas-first editor. Phase 3B supplies the complete personal-site package that plugs into this editor. Both sub-phases are required before the combined milestone is accepted.

Phase 3A builds on the completed Builder v1 domain contracts and Phase 2 persistence/API. It must not add personal-homepage-specific branches to the reusable editor.

## 2. Goals

- Create an official template copy and navigate directly to `/builder/:documentId`.
- Deliver the selected tool-rail plus collapsible dual-panel workspace.
- Render and edit trusted template-package components through the shared Builder v1 registry.
- Support structured drag, drop, sorting, keyboard alternatives, command history, responsive values, schema-driven properties, autosave, conflict handling, versions, and device capability restrictions.
- Preserve the existing generator, project, template, theme, deployment, and settings routes.
- Keep editor-only dependencies out of unrelated main-console routes and generated sites.

## 3. Non-goals

- Arbitrary JavaScript, Vue templates, raw HTML, unrestricted CSS, custom media queries, or absolute-positioned infinite canvas.
- Real-time multi-user collaboration.
- AI image generation, AI 3D generation, membership, billing, quotas, team templates, or marketplace templates.
- User asset upload, isolated generated-site preview, or final project generation. Those remain in the later assets/preview/generation milestone.
- Personal-site component implementations inside the editor core; they belong to Phase 3B.

## 4. Locked product decisions

- Layout: stable left tool rail, collapsible resource panel, large central canvas, collapsible right inspector.
- Entry flow: an official template's “开始编辑” action clones an immutable template version, creates an independent project/document, and navigates to `/builder/:documentId`.
- Desktop is the complete editing surface; tablet has limited editing; mobile provides preview and light content changes.
- Every drag operation has menu and keyboard alternatives.
- UI operations dispatch domain commands; components never mutate the document tree directly.
- The server remains the cross-device source of truth. Browser storage holds only unacknowledged commands and session metadata.

## 5. Architecture and dependency direction

```text
Template catalog
  -> Builder creation client
  -> Phase 2 template clone/create API
  -> /builder/:documentId
      -> Editor route shell
      -> Builder session coordinator
          -> TemplatePackageRegistry
          -> Command dispatcher and local history
          -> Autosave queue and conflict resolver
      -> Tool rail and panels
      -> Canvas renderer
      -> DnD adapter
      -> Schema inspector
```

The reusable editor may depend on:

- Builder v1 TypeScript contracts and command executor.
- Phase 2 authenticated Builder HTTP API.
- A `TemplatePackage` interface for component, inspector, theme, effect, migration, and preview descriptors.
- Naive UI for main-console controls.
- `@dnd-kit/vue` only through a local adapter.

The editor core must not import personal-site presets, route keys, component IDs, theme IDs, or effect IDs. Phase 3B registers those through the package interface.

## 6. Route and template-entry flow

### 6.1 Routes

- `/templates`: existing catalog route, extended with official/personal Builder template actions.
- `/builder/:documentId`: standalone editor workspace outside the normal dashboard content shell.
- `/builder/:documentId/preview`: a route state within the editor shell, not the later milestone 4 isolated generated preview.

The main router validates the `documentId` shape before mounting the editor. Authentication and Builder permissions remain enforced by the API.

### 6.2 Start editing

```text
Select official template
-> inspect multipage preview and recommended themes
-> choose identity preset and initial theme
-> POST clone/create request with an idempotency key
-> receive project ID, document ID, revision, page revisions, and ETag
-> replace route with /builder/:documentId
-> load the persisted document and package registry
```

Repeated submission with the same idempotency key must return the same project/document result. A failed clone must leave no partial project, document, page, or asset reference.

## 7. Editor workspace

### 7.1 Top bar

The top bar contains back navigation, page name, save status, undo/redo, breakpoint, zoom, preview, create-version, and future generation entry. Generation stays disabled with an explanation until the later generation milestone.

### 7.2 Tool rail and resource panel

Tool-rail sections are pages, layers, components, assets, data, themes, and history. Assets initially show trusted package assets and a clear notice that user uploads arrive in the later asset milestone. Data exposes only structured package data sources.

Only one resource panel is open at a time. Closing it must return focus to the triggering rail button. Panel state is UI preference, not Builder document state.

### 7.3 Canvas

The canvas renders the current page with the exact package registry used by final output. Editor chrome is layered outside component DOM so generated markup does not inherit selection handles or editor wrappers.

Canvas states include loading, ready, empty, unsupported component, component error, package-version mismatch, and permission/read-only. Selection is identified by stable node ID, never DOM position.

### 7.4 Inspector

The default inspector is generated from component property schemas. It groups content, layout, style, responsive, motion, data, accessibility, and advanced metadata. Standard controls use Naive UI. Complex components may register a custom inspector that still emits validated Builder commands.

Property editing uses explicit commit semantics:

- Text and numeric controls preview locally and commit on debounce or blur.
- Discrete choices commit immediately.
- Invalid values remain visible in the input with an error and do not enter command history.
- Responsive overrides show base, inherited, and overridden values distinctly.

## 8. Drag-and-drop and keyboard model

`@dnd-kit/vue` is isolated behind `builder/dnd-adapter`. The package is currently pre-1.0, so no domain or view component may depend directly on its event object types.

The adapter converts pointer, touch, and keyboard events into a stable local operation:

```ts
interface BuilderDropOperation {
  activeNodeId: string
  targetNodeId: string
  targetSlot: string | null
  placement: 'before' | 'inside' | 'after'
}
```

The command planner checks registry parent, child, slot, depth, page, and cycle constraints before it displays a valid drop target and again before dispatching `MoveNode` or `InsertNode`.

Keyboard and menu actions include move up, move down, move inside, move outside, duplicate, and delete. Screen-reader announcements are in Chinese and describe the moved component, new parent, and position. Focus returns to the moved node after completion.

## 9. Responsive capability policy

Breakpoints remain Builder v1 values:

- Desktop: `>= 1200px`.
- Tablet: `768px-1199px`.
- Mobile: `< 768px`.

Capabilities are enforced by a policy service used by commands and UI:

| Capability | Desktop | Tablet | Mobile |
| --- | --- | --- | --- |
| Nested drag and cross-container move | yes | no | no |
| Same-level reorder | yes | yes | no |
| Content and link editing | yes | yes | yes |
| Layout and responsive values | yes | limited | no |
| Theme selection | yes | yes | yes |
| Undo/redo | yes | yes | no |
| Version creation | yes | yes | yes |
| Real preview | yes | yes | yes |

Hiding a control is not sufficient. Unsupported commands must be rejected with a stable capability error.

## 10. State, history, autosave, and conflicts

### 10.1 Session state

The session coordinator owns:

- Last acknowledged document, revision, page revisions, and ETag.
- Optimistic document derived from acknowledged state plus pending commands.
- Selected page/node, viewport, zoom, and panel preferences.
- Undo/redo entries for acknowledged and pending commands.
- Autosave queue, retry state, client session ID, and idempotency keys.

### 10.2 Save lifecycle

```text
validate locally
-> execute optimistic command
-> record inverse command
-> enqueue command batch
-> debounce
-> send base revision, page revision, session ID, and idempotency key
-> accept canonical response and ETag
-> rebase later pending commands
```

Save states are `saved`, `saving`, `retrying`, `conflict`, and `error`. Temporary network and 5xx failures use bounded exponential retry with the same idempotency key. After the retry limit, automatic requests stop and the user receives explicit retry/export/reload choices.

### 10.3 Conflict policy

- Server-approved non-overlapping page changes may merge and return a canonical response.
- The same page, node, property, or incompatible global change produces `409 Conflict`.
- Conflict UI offers reload latest, preserve local commands as an exportable recovery payload, or create a version from the current server state before resolving.
- No branch silently overwrites a newer server revision.

Browser storage contains only the recovery payload, session ID, and timestamps. It is cleared after acknowledgement and bounded by document ID, actor ID, age, and size.

## 11. Error boundaries and recovery

- Route load failure shows retry, return-to-templates, and request ID.
- Unsupported component versions render a non-editable diagnostic placeholder while preserving raw configuration.
- A component render exception replaces only that node and keeps the workspace usable.
- An effect exception disables only the effect and keeps static content.
- Template package mismatch blocks writes until the package migration or supported version is available.
- `401` redirects through the existing login flow; `403` shows read-only denial; `404` does not reveal ownership; `409` opens conflict handling; `422` maps field problems to the inspector; `5xx` preserves pending commands.

## 12. Accessibility and interaction quality

- All tools, dialogs, drawers, menus, tabs, and inspector controls have keyboard paths and visible focus.
- Canvas nodes expose semantic selection labels without changing generated markup.
- Drag announcements use a polite live region; destructive actions require confirmation and preserve focus.
- Color is not the only signal for save state, selection, errors, inherited responsive values, or drop validity.
- Reduced-motion preference disables editor transition flourishes and is forwarded to package previews.
- Mobile does not stack the full desktop sidebars above content; it uses compact navigation and bottom sheets.

## 13. Security boundary

- Only trusted, versioned template packages may register components or inspectors.
- Schema validation whitelists property types, URLs, routes, colors, dimensions, enums, and package assets.
- The editor never evaluates user code or injects raw HTML/CSS.
- The server reruns command, registry, ownership, revision, and capability validation.
- Error messages shown to users omit SQL, stack traces, secrets, storage paths, and internal package paths.

## 14. Dependencies and performance budgets

- Add `@dnd-kit/vue` to the main frontend only. The design review verified version `0.5.0`, MIT license, Vue `^3.5.0` peer requirement, and approximately 148 KB unpacked size on 2026-07-15. Pin the resolved compatible version in the existing lockfile and wrap it in the adapter described above.
- Keep Naive UI as the editor control library; do not add a second form/control library.
- Lazy-load the entire editor route. Existing non-editor routes must not import the editor, package preview, motion, or Three.js chunks.
- Selection and pointer movement must not serialize documents or write the save queue on every frame.
- Large page trees use keyed node rendering and collapsed-layer virtualization when the visible layer count warrants it.
- Browser performance evidence must include interaction latency, long tasks, horizontal overflow, and route chunk inspection at desktop, tablet, and mobile widths.

## 15. Verification and exit criteria

Unit tests cover capability policy, drop-operation conversion, command planning, selection, inspector value conversion, history, queue rebasing, retries, recovery payload bounds, and error mapping.

Component tests cover shell focus, panel behavior, save-state announcements, keyboard movement, invalid drops, responsive inheritance, conflict choices, unsupported components, and route loading states.

API integration tests cover template clone-to-route, ETag progression, exact idempotent replay, authorization, conflict, version creation, and retry-safe failures.

Browser checks cover:

- Desktop full editing and keyboard alternatives.
- Tablet drawer layout and forbidden complex moves.
- Mobile preview/light editing without horizontal overflow.
- Focus return, live-region text, visible focus, reduced motion, loading, empty, error, and read-only states.
- Existing generator and non-personal template routes.

Phase 3A exits only when the editor can load a registered test package, perform and persist supported edits, recover safely from failures, and enforce device restrictions. Combined milestone acceptance additionally requires Phase 3B.

## 16. Compatibility and rollback

- The editor route is feature-flagged separately from Phase 2 persistence.
- Disabling the route does not delete Builder documents, versions, templates, or assets.
- Existing generator APIs and non-personal templates continue unchanged.
- If `@dnd-kit/vue` changes incompatibly, only the local adapter and its contract tests should require changes.
