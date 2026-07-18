import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const catalogDir = dirname(fileURLToPath(import.meta.url))
const outputDir = join(catalogDir, 'templates')
const generatedMetadataFile = join(
  catalogDir,
  '../../../../frontend/src/features/builder/packages/personal-site/catalog/officialTemplates.generated.json',
)
const packageVersion = '1.0.0'
const routes = ['/', '/resume', '/projects', '/projects/:slug', '/gallery', '/notes', '/about', '/contact']
const keys = ['home', 'resume', 'projects', 'project-detail', 'gallery', 'notes', 'about', 'contact']
const titles = ['Home', 'Resume', 'Projects', 'Project detail', 'Gallery', 'Notes', 'About', 'Contact']
const assetManifestBytes = await readFile(join(catalogDir, 'assets.json'))
const assetManifest = JSON.parse(assetManifestBytes.toString('utf8'))
const assetById = new Map(assetManifest.assets.map((entry) => [entry.id, entry]))
const assetIdByPath = new Map(assetManifest.assets.map((entry) => [entry.path, entry.id]))
const asset = (id) => {
  const entry = assetById.get(id)
  if (!entry) throw new Error(`unknown package asset ${id}`)
  return entry.path
}

const specs = [
  { slug: 'technical-vanguard', name: 'Technical Vanguard', description: 'A systems-led portfolio for technical leaders.', preset: 'technical-leader', themes: ['dark-terminal', 'editorial-minimal'], layout: 'container-stack', pages: [['editorial-hero', 'profile-summary', 'project-list'], ['resume-timeline', 'skill-matrix'], ['project-list', 'bento-project-grid'], ['case-study'], ['media-gallery'], ['note-list'], ['profile-summary', 'skill-constellation'], ['contact-panel']] },
  { slug: 'open-source-builder', name: 'Open Source Builder', description: 'A transparent practice centered on shipped work and contribution.', preset: 'technical-leader', themes: ['citrus-grid', 'mist-blue-porcelain'], layout: 'stack', pages: [['split-hero', 'profile-summary', 'project-list'], ['interactive-career-timeline', 'skill-matrix'], ['project-list', 'contribution-heatmap'], ['case-study'], ['horizontal-case-gallery'], ['note-list'], ['profile-summary', 'skill-matrix', 'contribution-heatmap'], ['contact-panel']] },
  { slug: 'indie-creator', name: 'Indie Creator', description: 'A direct, energetic home for independently built products.', preset: 'indie-maker', themes: ['citrus-grid', 'digital-studio'], layout: 'slot', pages: [['editorial-hero', 'profile-summary', 'bento-project-grid'], ['interactive-career-timeline', 'skill-constellation'], ['bento-project-grid', 'project-list'], ['case-study'], ['fluid-photo-gallery'], ['note-list'], ['profile-summary', 'skill-constellation'], ['contact-panel']] },
  { slug: 'digital-atelier', name: 'Digital Atelier', description: 'An editorial studio journal for experiments and commissions.', preset: 'design-engineer', themes: ['editorial-minimal', 'lavender-glass'], layout: 'grid', pages: [['scene-hero-3d', 'profile-summary', 'horizontal-case-gallery'], ['resume-timeline', 'skill-constellation'], ['horizontal-case-gallery', 'bento-project-grid'], ['case-study'], ['fluid-photo-gallery', 'media-gallery'], ['note-list'], ['profile-summary', 'interactive-career-timeline'], ['contact-panel']] },
  { slug: 'design-engineer-portfolio', name: 'Design Engineer Portfolio', description: 'A precise case-study portfolio connecting systems and implementation.', preset: 'design-engineer', themes: ['mist-blue-porcelain', 'editorial-minimal'], layout: 'container', pages: [['split-hero', 'profile-summary', 'bento-project-grid'], ['interactive-career-timeline', 'skill-matrix'], ['project-wall-3d', 'project-list'], ['case-study'], ['media-gallery'], ['note-list'], ['profile-summary', 'skill-matrix'], ['contact-panel']] },
  { slug: 'creative-archive', name: 'Creative Archive', description: 'A layered archive of process, practice, and selected outcomes.', preset: 'indie-maker', themes: ['creative-gallery', 'botanical-calm'], layout: 'stack-grid', pages: [['scene-hero-3d', 'profile-summary', 'project-wall-3d'], ['resume-timeline', 'skill-constellation'], ['project-wall-3d', 'horizontal-case-gallery'], ['case-study'], ['fluid-photo-gallery'], ['note-list'], ['profile-summary', 'resume-timeline', 'skill-matrix'], ['contact-panel']] },
]

const projectItems = (name) => [
  { id: 'signal', slug: 'signal-system', title: 'Signal System', summary: `${name} turns complex operational evidence into clear next actions.`, image: asset('project-signal'), imageAlt: 'Signal System interface map', year: '2026' },
  { id: 'atlas', slug: 'field-atlas', title: 'Field Atlas', summary: 'A durable research archive connecting observations, decisions, and outcomes.', image: asset('project-atlas'), imageAlt: 'Field Atlas research workspace', year: '2025' },
]

const props = {
  'profile-summary': (name) => ({ name, role: 'Design engineer and systems maker', summary: 'I connect strategy, interaction design, and implementation to make difficult tools feel direct.', avatar: asset('profile-portrait'), avatarAlt: `Portrait illustration for ${name}` }),
  'project-list': (name) => ({ heading: `${name} — selected work`, projects: projectItems(name).map(({ slug, title, summary, year }) => ({ slug, title, summary, year })) }),
  'case-study': (name) => ({ title: `${name}: Signal System`, summary: 'A decision workspace shaped around investigation, recovery, and learning.', outcome: 'The new workflow shortened investigation time and made recovery steps easier to review.', sections: [{ heading: 'Context', body: 'Operators moved between disconnected tools while time-sensitive decisions accumulated.' }, { heading: 'Approach', body: 'Research, interaction models, and production prototypes evolved together in weekly learning loops.' }] }),
  'resume-timeline': (name) => ({ heading: `${name} — experience`, entries: [{ id: 'current', period: '2023—Now', role: 'Principal maker', company: 'Independent practice', summary: 'Leading strategy, systems design, and implementation for ambitious digital products.' }, { id: 'previous', period: '2019—2023', role: 'Product design engineer', company: 'Northstar Studio', summary: 'Built accessible product foundations and reusable interaction systems.' }] }),
  'interactive-career-timeline': (name) => ({ heading: `${name} — path`, entries: [{ id: 'practice', period: '2024—Now', role: 'Independent creator', company: 'Studio practice', summary: 'Shipping focused products and publishing the decisions behind them.' }, { id: 'platform', period: '2020—2024', role: 'Design engineer', company: 'Platform team', summary: 'Connected product design, frontend architecture, and accessibility.' }] }),
  'skill-matrix': (name) => ({ heading: `${name} — capabilities`, groups: [{ name: 'Direction', skills: ['Product strategy', 'Research synthesis', 'Systems framing'] }, { name: 'Delivery', skills: ['Vue and TypeScript', 'Prototyping', 'Accessibility'] }] }),
  'skill-constellation': (name) => ({ heading: `${name} — connected practice`, summary: 'Strategy, systems, and craft reinforce each other throughout the work.', skills: [{ id: 'strategy', name: 'Product strategy', group: 'Direction' }, { id: 'systems', name: 'Design systems', group: 'Structure' }, { id: 'craft', name: 'Frontend craft', group: 'Delivery' }] }),
  'note-list': (name) => ({ heading: `${name} — field notes`, notes: [{ slug: 'designing-for-recovery', title: 'Designing for recovery', excerpt: 'Reliable products make the next safe action visible before urgency arrives.', date: '2026-06-18' }, { slug: 'systems-with-character', title: 'Systems with character', excerpt: 'Reusable foundations can preserve a product point of view.', date: '2026-05-02' }] }),
  'contact-panel': (name) => ({ heading: `Work with ${name}`, message: 'Share the problem, the constraint, and what a useful outcome would change.', links: [{ label: 'Email', href: 'mailto:hello@example.com' }, { label: 'GitHub', href: 'https://github.com/example' }] }),
  'media-gallery': (name) => ({ heading: `${name} — process gallery`, items: [{ id: 'map', src: asset('gallery-map'), alt: 'A systems map connecting research, decisions, and delivery', caption: 'Mapping relationships before changing the interface.' }, { id: 'prototype', src: asset('gallery-prototype'), alt: 'A high fidelity product prototype', caption: 'Testing hierarchy with a working prototype.' }] }),
  'editorial-hero': (name) => ({ heading: `${name} makes complex systems understandable`, summary: 'Strategy, systems thinking, and frontend craft come together in a hands-on practice.', cta: { label: 'Explore selected work', to: '/projects' }, image: asset('hero-editorial'), imageAlt: `${name} editorial project composition` }),
  'split-hero': (name) => ({ heading: `${name} turns complicated workflows into calm products`, summary: 'Research and implementation stay connected from the first sketch to the shipped experience.', cta: { label: 'Read the approach', to: '/about' }, image: asset('hero-split'), imageAlt: `${name} split hero systems composition` }),
  'scene-hero-3d': (name) => ({ heading: `${name} works across connected disciplines`, summary: 'An accessible poster explains the practice before any optional scene enhancement loads.', poster: asset('hero-scene'), posterAlt: 'Layered spatial grid connecting research, systems, and craft', hotspots: [{ id: 'research', label: 'Research', detail: 'Finding the decision behind the request.' }, { id: 'systems', label: 'Systems', detail: 'Making useful patterns reusable.' }] }),
  'project-wall-3d': (name) => ({ heading: `${name} — project wall`, projects: projectItems(name) }),
  'horizontal-case-gallery': (name) => ({ heading: `${name} — case studies`, cases: projectItems(name) }),
  'bento-project-grid': (name) => ({ heading: `${name} — project index`, projects: projectItems(name) }),
  'contribution-heatmap': (name) => ({ heading: `${name} — contribution rhythm`, summary: 'Each cell is text-labeled so color is never the only signal.', weeks: [{ id: 'week-1', label: 'Week one: 4 contributions', count: 4 }, { id: 'week-2', label: 'Week two: 7 contributions', count: 7 }, { id: 'week-3', label: 'Week three: 5 contributions', count: 5 }] }),
  'fluid-photo-gallery': (name) => ({ heading: `${name} — working fragments`, summary: 'Material studies and interface experiments behind the finished work.', items: [{ id: 'map', src: asset('gallery-map'), alt: 'Systems map showing connected product modules', width: 1200, height: 900, caption: 'Mapping relationships before changing the interface.' }, { id: 'prototype', src: asset('gallery-prototype'), alt: 'High fidelity interface prototype', width: 960, height: 1200, caption: 'Testing hierarchy through a working prototype.' }] }),
}

const assetValue = { kind: 'asset' }
const assetObject = (fields) => ({ kind: 'object', fields })
const assetList = (item) => ({ kind: 'list', item })
const projectAssetSchema = assetObject({ image: assetValue })
const componentAssetSchemas = {
  'profile-summary': assetObject({ avatar: assetValue }),
  'media-gallery': assetObject({ items: assetList(assetObject({ src: assetValue })) }),
  'editorial-hero': assetObject({ image: assetValue }),
  'split-hero': assetObject({ image: assetValue }),
  'scene-hero-3d': assetObject({ poster: assetValue }),
  'project-wall-3d': assetObject({ projects: assetList(projectAssetSchema) }),
  'horizontal-case-gallery': assetObject({ cases: assetList(projectAssetSchema) }),
  'bento-project-grid': assetObject({ projects: assetList(projectAssetSchema) }),
  'fluid-photo-gallery': assetObject({ items: assetList(assetObject({ src: assetValue })) }),
}

const allowedEffects = {
  'profile-summary': ['scroll-reveal'], 'project-list': ['depth-tilt'], 'case-study': ['scroll-reveal'],
  'resume-timeline': ['scroll-reveal'], 'interactive-career-timeline': ['scroll-reveal'], 'skill-matrix': ['spotlight-surface'],
  'skill-constellation': ['magnetic-pointer'], 'note-list': ['scroll-reveal'], 'contact-panel': ['magnetic-pointer'],
  'media-gallery': ['image-distortion'], 'editorial-hero': ['kinetic-heading'], 'split-hero': ['scroll-reveal'],
  'scene-hero-3d': ['particle-field'], 'project-wall-3d': ['project-orbit'], 'horizontal-case-gallery': ['scroll-reveal'],
  'bento-project-grid': ['spotlight-surface'], 'contribution-heatmap': ['scroll-reveal'], 'fluid-photo-gallery': ['image-distortion'],
}

function node(id, kind, componentType, children = {}, componentProps = {}, effects = [], responsive = {}) {
  return { bindings: {}, children, componentType, componentVersion: 1, editor: { label: id, locked: false }, effects, id, kind, props: componentProps, responsive, styles: {}, visibility: { base: true } }
}

function leaf(prefix, type, name, index) {
  const effectId = allowedEffects[type][0]
  return node(`${prefix}-${String(index + 1).padStart(2, '0')}-${type}`, 'component', type, {}, props[type](name), [{ enabled: true, id: effectId, intensity: 'medium', options: {} }], { columns: { base: 1, desktop: 3, tablet: 2 } })
}

function wrap(spec, pageKey, types) {
  const prefix = `${spec.slug}-${pageKey}`
  const leaves = types.map((type, index) => leaf(prefix, type, spec.name, index))
  let branch
  if (spec.layout === 'container-stack') branch = node(`${prefix}-container`, 'container', 'layout.container', { default: [node(`${prefix}-stack`, 'stack', 'layout.stack', { default: leaves })] })
  if (spec.layout === 'stack') branch = node(`${prefix}-stack`, 'stack', 'layout.stack', { default: leaves })
  if (spec.layout === 'slot') branch = node(`${prefix}-slot`, 'slot', 'layout.slot', { default: leaves })
  if (spec.layout === 'grid') branch = node(`${prefix}-grid`, 'grid', 'layout.grid', { default: leaves.map((item, index) => node(`${prefix}-cell-${String(index + 1).padStart(2, '0')}`, 'container', 'layout.container', { default: [item] })) }, {}, [], { columns: { base: 1, desktop: 3, tablet: 2 } })
  if (spec.layout === 'container') branch = node(`${prefix}-container`, 'container', 'layout.container', { default: leaves })
  if (spec.layout === 'stack-grid') branch = node(`${prefix}-stack`, 'stack', 'layout.stack', { default: [node(`${prefix}-grid`, 'grid', 'layout.grid', { default: leaves.map((item, index) => node(`${prefix}-cell-${String(index + 1).padStart(2, '0')}`, 'container', 'layout.container', { default: [item] })) })] })
  const section = node(`${prefix}-section`, 'section', 'layout.section', { default: [branch] }, {}, [], { gap: { base: 24, desktop: 64, tablet: 40 } })
  return node(`${prefix}-root`, 'page-root', 'layout.page-root', { default: [section] })
}

function rejectAssetPathsOutsideSchema(value, context) {
  if (typeof value === 'string') {
    if (value.startsWith('/personal-site/')) throw new Error(`${context} contains a package asset path outside an asset schema`)
    return
  }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) for (let index = 0; index < value.length; index += 1) rejectAssetPathsOutsideSchema(value[index], `${context}[${index}]`)
  else for (const key of Object.keys(value).sort()) rejectAssetPathsOutsideSchema(value[key], `${context}.${key}`)
}

function collectSchemaAssetPaths(value, schema, assets, assetSeen, context) {
  if (schema.kind === 'asset') {
    const id = assetIdByPath.get(value)
    if (!id) throw new Error(`${context} must use a declared package asset path`)
    if (!assetSeen.has(id)) { assetSeen.add(id); assets.push(id) }
    return
  }
  if (schema.kind === 'list') {
    if (!Array.isArray(value)) return
    for (let index = 0; index < value.length; index += 1) collectSchemaAssetPaths(value[index], schema.item, assets, assetSeen, `${context}[${index}]`)
    return
  }
  if (schema.kind === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    for (const key of Object.keys(value).sort()) {
      if (schema.fields[key]) collectSchemaAssetPaths(value[key], schema.fields[key], assets, assetSeen, `${context}.${key}`)
      else rejectAssetPathsOutsideSchema(value[key], `${context}.${key}`)
    }
  }
}

function collect(document) {
  const components = [], effects = [], assets = [], componentSeen = new Set(), effectSeen = new Set(), assetSeen = new Set()
  for (const page of document.pages) {
    const work = [page.root]
    while (work.length) {
      const current = work.pop()
      if (props[current.componentType] && !componentSeen.has(current.componentType)) { componentSeen.add(current.componentType); components.push(current.componentType) }
      for (const effect of current.effects) if (!effectSeen.has(effect.id)) { effectSeen.add(effect.id); effects.push(effect.id) }
      collectSchemaAssetPaths(current.props, componentAssetSchemas[current.componentType] ?? assetObject({}), assets, assetSeen, `${current.id}.props`)
      const slots = Object.keys(current.children).sort().reverse()
      for (const slot of slots) for (let index = current.children[slot].length - 1; index >= 0; index--) work.push(current.children[slot][index])
    }
  }
  return { assets, components, effects }
}

function deepSort(value) {
  if (Array.isArray(value)) return value.map(deepSort)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, deepSort(value[key])]))
  return value
}

const canonical = (value) => `${JSON.stringify(deepSort(value), null, 2)}\n`

await mkdir(outputDir, { recursive: true })
const manifestEntries = []
const generatedTemplateMetadata = []
for (let index = 0; index < specs.length; index += 1) {
  const spec = specs[index]
  const document = {
    assetIds: [], dataSources: { identity: { introduction: `${spec.name} brings clear thinking and careful craft to complex digital work. 作品注重清晰、可靠与长期价值。`, name: spec.name } },
    globalSettings: { breakpoints: [{ id: 'mobile', minWidth: 0 }, { id: 'tablet', minWidth: 768 }, { id: 'desktop', minWidth: 1200 }], defaultThemeId: spec.themes[0], seoDefaults: { description: spec.description, titleSuffix: ` | ${spec.name}` }, typography: { body: 'Inter, sans-serif', display: 'Inter, sans-serif', mono: 'JetBrains Mono, monospace' } },
    id: `${spec.slug}-document-source`, pages: routes.map((routePath, pageIndex) => ({ id: `${spec.slug}-${keys[pageIndex]}-page`, key: keys[pageIndex], root: wrap(spec, keys[pageIndex], spec.pages[pageIndex]), routePath, seo: { description: `${titles[pageIndex]} page for ${spec.name}.`, title: titles[pageIndex] }, sortOrder: pageIndex, title: titles[pageIndex] })),
    projectId: `${spec.slug}-project-source`, revision: 0, schemaVersion: 2, templatePackageId: 'personal-site', templatePackageVersion: packageVersion,
  }
  const usage = collect(document)
  rejectAssetPathsOutsideSchema(document.dataSources, `${spec.slug}.dataSources`)
  document.assetIds = usage.assets
  const template = { componentTypes: usage.components, cover: { alt: `${spec.name} template composition preview`, componentType: spec.pages[0][0], kind: 'component' }, defaultPresetId: spec.preset, description: spec.description, document, effects: usage.effects, id: `official-template-${String(index + 1).padStart(2, '0')}-${spec.slug}`, name: spec.name, packageId: 'personal-site', packageVersion, recommendedThemeIds: spec.themes, slug: spec.slug, templateVersion: 1 }
  const bytes = canonical(template)
  const file = `templates/${spec.slug}.json`
  await writeFile(join(catalogDir, file), bytes, 'utf8')
  manifestEntries.push({ file, id: template.id, sha256: createHash('sha256').update(bytes, 'utf8').digest('hex'), slug: spec.slug })
  generatedTemplateMetadata.push({
    componentTypes: template.componentTypes,
    cover: { alt: template.cover.alt, componentType: template.cover.componentType },
    defaultPresetId: template.defaultPresetId,
    description: template.description,
    effects: template.effects,
    id: template.id,
    name: template.name,
    packageId: template.packageId,
    packageVersion: template.packageVersion,
    pages: template.document.pages.map((page) => ({ key: page.key, route: page.routePath, title: page.title })),
    recommendedThemeIds: template.recommendedThemeIds,
    slug: template.slug,
    templateVersion: template.templateVersion,
  })
}
await writeFile(join(catalogDir, 'manifest.json'), canonical({ assetsFile: 'assets.json', assetsSha256: createHash('sha256').update(assetManifestBytes).digest('hex'), packageId: 'personal-site', packageVersion, templates: manifestEntries }), 'utf8')
await writeFile(generatedMetadataFile, canonical({
  assets: assetManifest.assets.map(({ id, path }) => ({ id, path, kind: 'image' })),
  templates: generatedTemplateMetadata,
}), 'utf8')
