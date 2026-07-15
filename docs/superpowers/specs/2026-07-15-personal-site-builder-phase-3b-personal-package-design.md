# Personal Site Builder Phase 3B Personal Site Package Design

## 1. Status and relationship to Phase 3A

This specification defines Phase 3B of the combined Phase 3 milestone. It supplies the complete personal-site package consumed by the reusable Phase 3A editor. The package includes three identity presets, six immutable official templates, eight real pages, twenty registered components, eight themes, ten effects, curated package assets, and controlled official-template synchronization.

Phase 3B must not bypass Builder v1 validation, Phase 2 persistence, or Phase 3A command and inspector boundaries.

## 2. Goals

- Let users directly use or edit six complete multipage official personal-site templates.
- Make every template render correctly under all eight themes.
- Provide meaningful sample content for all eight routes in every template.
- Register twenty versioned components and ten independent effects with editor and output descriptors.
- Use `motion-v` for ordinary motion and dynamically loaded Three.js for WebGL effects.
- Provide reduced-motion, unsupported-WebGL, loading, failure, and static fallbacks.
- Keep official templates immutable and reproducible through canonical package manifests and versioned database snapshots.

## 3. Non-goals

- User-uploaded assets, asset replacement workflows, isolated generated preview, or final source generation.
- AI image or 3D generation, paid effects, membership, billing, marketplace, team sharing, or template review workflow.
- Arbitrary template code, third-party runtime plugins, raw HTML, or unrestricted CSS.
- A traditional UI component library inside generated personal sites.

## 4. Package identity and protocol

The package has stable ID `personal-site`, schema version `1`, and an independently incremented semantic package version. It implements the Phase 3A `TemplatePackage` protocol with:

- Identity preset descriptors.
- Component descriptors and migrations.
- Theme descriptors and semantic tokens.
- Effect descriptors, conflicts, and runtime loaders.
- Page blueprints.
- Official template manifests and canonical snapshots.
- Trusted package asset manifests.
- Editor preview and output component loaders.

Registry startup fails closed on duplicate IDs, missing versions, invalid property schemas, missing migrations, unknown component/effect/theme references, invalid page roots, or unresolvable package assets.

## 5. Stable catalog

### 5.1 Identity presets

| ID | Display name | Content emphasis |
| --- | --- | --- |
| `technical-leader` | 技术负责人 | System impact, leadership, architecture, writing |
| `indie-maker` | 独立开发者 | Products, growth, build logs, customer value |
| `design-engineer` | 设计工程师 | Design systems, prototypes, interaction, visual craft |

Presets provide default structured content and ordering preferences. Applying a preset never deletes user content; initial preset selection occurs while cloning the official template.

### 5.2 Themes

| ID | Display name |
| --- | --- |
| `editorial-minimal` | 编辑部极简 |
| `digital-studio` | 数字工作室 |
| `creative-gallery` | 创意画廊 |
| `dark-terminal` | 深色终端 |
| `mist-blue-porcelain` | 雾蓝瓷光 |
| `citrus-grid` | 柑橘网格 |
| `botanical-calm` | 植物静谧 |
| `lavender-glass` | 淡紫玻璃 |

### 5.3 Pages

Every official template contains these real Vue Router routes:

| Page key | Route | Purpose |
| --- | --- | --- |
| `home` | `/` | Primary narrative and featured work |
| `resume` | `/resume` | Experience, skills, education, recognition |
| `projects` | `/projects` | Filterable project collection |
| `project-detail` | `/projects/:slug` | Structured case study |
| `gallery` | `/gallery` | Visual media collection |
| `notes` | `/notes` | Articles, talks, or build logs |
| `about` | `/about` | Personal story and working principles |
| `contact` | `/contact` | Contact channels and conversion action |

Navigation uses real routes, not page anchors. Empty optional collections show useful empty states. The home page cannot be deleted.

## 6. Six official templates

| ID | Name | Default preset | Recommended themes | Distinct composition |
| --- | --- | --- | --- | --- |
| `technical-vanguard` | 技术领航者 | `technical-leader` | `editorial-minimal`, `mist-blue-porcelain`, `dark-terminal` | Editorial hero, impact metrics, architecture cases, leadership timeline |
| `open-source-builder` | 开源构建者 | `technical-leader` | `dark-terminal`, `digital-studio`, `citrus-grid` | Contribution heatmap, repositories, talks, community activity |
| `indie-creator` | 独立创造者 | `indie-maker` | `citrus-grid`, `digital-studio`, `editorial-minimal` | Product grid, growth evidence, build log, compact conversion panels |
| `digital-atelier` | 数字工作室 | `indie-maker` | `digital-studio`, `lavender-glass`, `mist-blue-porcelain` | Split hero, services, client cases, horizontal portfolio, contact funnel |
| `design-engineer-portfolio` | 设计工程师 | `design-engineer` | `lavender-glass`, `mist-blue-porcelain`, `digital-studio` | System specimens, prototypes, interaction cases, motion-led storytelling |
| `creative-archive` | 创意档案馆 | `design-engineer` | `creative-gallery`, `botanical-calm`, `lavender-glass` | Image-led hero, fluid gallery, visual experiments, process archive |

Each template contains all eight pages but uses a distinct node tree, section order, component combination, media ratio, typography rhythm, and effect assignment. A theme switch alone must never turn one template into another.

The catalog shows cover, description, audience, page preview, component list, default preset, recommended themes, package version, and template version. “直接使用” and “开始编辑” call the same clone service; only the destination route differs.

## 7. Component catalog

### 7.1 Core content components

| ID | Display name | Primary data |
| --- | --- | --- |
| `site-header` | 站点头部 | Navigation, identity, theme switcher |
| `site-footer` | 站点底部 | Copyright, channels, secondary links |
| `profile-summary` | 个人摘要 | Name, role, bio, availability |
| `project-list` | 项目列表 | Project summaries and filters |
| `case-study` | 案例详情 | Problem, process, outcome, media |
| `resume-timeline` | 履历时间线 | Experience and education entries |
| `skill-matrix` | 技能矩阵 | Skill groups and evidence |
| `note-list` | 文章列表 | Notes, talks, build logs |
| `contact-panel` | 联系面板 | Channels and structured calls to action |
| `media-gallery` | 媒体画廊 | Trusted package/user asset references |

### 7.2 Showcase components

| ID | Display name | Runtime class |
| --- | --- | --- |
| `editorial-hero` | 编辑式 Hero | DOM + motion-v |
| `split-hero` | 分屏 Hero | DOM + motion-v |
| `scene-hero-3d` | 3D 场景 Hero | lazy Three.js + static poster |
| `project-wall-3d` | 3D 项目卡墙 | lazy Three.js + CSS grid fallback |
| `horizontal-case-gallery` | 横向案例展廊 | DOM + motion-v |
| `bento-project-grid` | Bento 项目矩阵 | DOM + motion-v |
| `interactive-career-timeline` | 交互职业时间线 | DOM + motion-v |
| `skill-constellation` | 技术能力星图 | SVG/Canvas + reduced fallback |
| `contribution-heatmap` | 开源贡献热力图 | semantic SVG/grid |
| `fluid-photo-gallery` | 流体照片画廊 | DOM/WebGL enhancement + static masonry |

Every descriptor defines stable type/version, allowed parents/slots, property schema/defaults, inspector groups, responsive defaults, data inputs, theme capabilities, allowed effects, static fallback, performance class, accessibility requirements, preview loader, output loader, and migration chain.

## 8. Effect catalog and runtime

| ID | Implementation | Fallback |
| --- | --- | --- |
| `scroll-reveal` | motion-v viewport animation | Content visible without transition |
| `magnetic-pointer` | pointer motion | Normal link/button interaction |
| `spotlight-surface` | CSS variables + motion value | Static surface color |
| `kinetic-heading` | motion-v text transform | Normal heading |
| `depth-tilt` | pointer/gyroscope transform with consent | Static card |
| `particle-field` | lazy Three.js | CSS gradient/poster |
| `shader-gradient` | lazy Three.js shader plane | Static gradient |
| `image-distortion` | lazy Three.js texture effect | Standard responsive image |
| `project-orbit` | lazy Three.js scene | Accessible project list/grid |
| `terminal-sequence` | timed DOM sequence | Complete static terminal text |

Effects are registered capabilities, not copied into component implementations. A descriptor defines compatible components, conflicts, reduced-motion behavior, input devices, lazy chunk, performance tier, and lifecycle.

Every WebGL controller implements `mount`, `resize`, `pause`, `resume`, and `dispose`. Disposal releases animation frames, observers, event listeners, controls, geometries, materials, textures, render targets, image bitmaps owned by the effect, and the renderer. Removing a Three.js object from a scene is not considered cleanup.

The runtime pauses when the document is hidden or the effect leaves its configured viewport margin. Device pixel ratio and particle density are capped by breakpoint and capability. A failed effect is logged with a stable code and replaced by its fallback without blocking content, navigation, theme switching, or saving.

## 9. Theme system

All themes share semantic tokens and page DOM. Token groups include:

- Canvas, surface, elevated surface, text, muted text, border, accent, and focus colors.
- Display/body/mono font stacks and type scale.
- Spacing density, container widths, radii, borders, and shadows.
- Card composition, image treatment, motion duration/intensity, and advanced background capability.

Theme application sets `data-theme` on the root and CSS custom properties on explicit theme scopes. Components may consume only semantic tokens and documented component tokens. They may not branch on theme ID or target another component's internal DOM.

Visitor theme precedence is:

1. Valid explicit saved theme.
2. Saved follow-system mode mapped to a supported light/dark theme.
3. Generated/default project theme.
4. `editorial-minimal` safe default.

The switcher supports keyboard navigation, visible focus, complete names, system mode, and invalid-value recovery without a page reload.

## 10. Content and package assets

Template sample content is structured JSON, not HTML. Rich text uses a restricted mark-and-block schema. URLs allow only approved schemes and are normalized before persistence.

Curated images, SVGs, fonts, GLB/GLTF, and HDR files live in the versioned package asset manifest. Each entry has stable ID, content hash, MIME type, dimensions where applicable, size, license/source, alt text, performance tier, and storage key.

A controlled sync command imports official template manifests, immutable template versions, and package asset metadata idempotently. It may create a new official template version when the canonical snapshot hash changes, but it never mutates an existing version or user project. Milestone 4 later adds user upload and replacement workflows; it reuses these asset records and references.

## 11. Official-template synchronization

The source-of-truth manifest is compiled and validated before database access. Synchronization requires an explicit operator command and supports dry-run. It performs:

```text
validate package registry and assets
-> compile canonical template snapshots
-> compare template/package version and hash
-> insert missing official catalog records
-> insert new immutable versions only when changed
-> set current version after all inserts succeed
-> report created, unchanged, and rejected items
```

The operation is transactional per template, idempotent, auditable, and restricted to official records with empty owner scope. It cannot archive personal templates, modify user documents, or delete package assets that remain referenced. Rollback disables or repoints the catalog current version; it does not delete versions or derived projects.

## 12. Editor integration

Phase 3A discovers this package through the package registry. The component browser groups core and showcase components and displays performance/accessibility badges. The inspector is schema-driven; only complex structured editors may be registered by the package.

Changing identity preset after project creation is an explicit merge command that previews affected fields and never removes user-authored content. Applying a theme changes global settings only. Adding an effect validates component compatibility, reduced-motion fallback, and conflicts before creating the command.

Editor preview and generated output consume the same descriptors and component contracts. Editor decorations remain outside package component DOM.

## 13. Security and failure handling

- Only package IDs and versions in the trusted server registry may load.
- Template snapshots are canonicalized, hashed, schema-validated, and immutable.
- Component props reject raw HTML, scriptable URLs, arbitrary CSS, and unknown object keys.
- Package assets are hash-verified and license/source metadata is mandatory.
- WebGL context creation, shader compilation, asset loading, and runtime exceptions fall back locally.
- Missing components, effects, themes, or assets preserve source configuration and display diagnostics; they are not silently discarded.
- Server validation repeats package, version, ownership, component, effect, theme, and asset checks.

## 14. Dependencies and bundle policy

- Add `motion-v` and `three` only to the personal-site runtime/template package paths that use them. The design review verified `motion-v@2.3.0` and `three@0.185.1`, both MIT, on 2026-07-15; their unpacked package sizes were approximately 555 KB and 23.2 MB respectively, which makes lazy Three.js boundaries mandatory.
- Reuse existing `@vueuse/core` for media queries, visibility, reduced motion, and persisted visitor preference.
- Do not add GSAP or a generated-site UI component library.
- Ordinary motion imports must be tree-shakable. Three.js and each heavy effect are dynamically imported from effect loaders.
- A route that uses no WebGL effect must not request the Three.js chunk.
- Package assets, components, themes, and effects are split by route and actual manifest references.

## 15. Verification matrix and exit criteria

Registry tests cover unique IDs, property schemas, migration continuity, parent/slot rules, effect conflicts, theme token completeness, asset hashes, page roots, route uniqueness, and canonical manifest output.

Template tests cover:

- All six templates contain all eight required pages and meaningful sample content.
- Each template has a distinct structural fingerprint beyond theme and content values.
- Default preset and recommended themes exist.
- Direct-use and edit actions clone the same immutable version into independent projects.
- Official sync is dry-run capable, idempotent, versioned, transactional per template, and unable to modify personal data.

Render tests execute the complete `6 templates x 8 themes` matrix and assert no missing component, invalid token, duplicate route, runtime exception, or horizontal overflow at target breakpoints.

Component/effect tests cover property boundaries, empty states, keyboard/focus behavior, semantic output, reduced motion, unsupported WebGL, image failure, lazy loading, pause/resume, resize, route unmount, repeated mount/dispose, and resource-count stabilization.

Browser checks cover every template at desktop, tablet, and mobile widths; real route navigation; visitor theme persistence; long content; keyboard-only interaction; visible focus; reduced motion; WebGL fallback; and console errors.

Bundle evidence must prove:

- Main-console routes do not load package preview/motion/Three.js code unless requested.
- Non-WebGL personal pages do not load Three.js.
- Editor dependencies are absent from package output boundaries.
- Heavy effects are named lazy chunks and only referenced by manifests that use them.

Phase 3B exits when all catalog, registry, sync, render, accessibility, lifecycle, and bundle checks pass. The combined Phase 3 milestone exits only when Phase 3A also passes its editor criteria.

## 16. Compatibility and rollback

- Official package sync is feature-flagged and operator-triggered.
- Disabling the package removes creation entry points but preserves templates, versions, documents, and derived projects.
- Existing non-personal templates and the legacy generator do not import or validate against personal-site IDs.
- New package versions create new immutable official template versions. Existing projects remain pinned to their copied snapshot until the user explicitly migrates.
