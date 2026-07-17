import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const catalogDir = dirname(fileURLToPath(import.meta.url))
const outputDir = join(catalogDir, 'templates')
const packageVersion = '1.0.0'
const routes = ['/', '/resume', '/projects', '/projects/:slug', '/gallery', '/notes', '/about', '/contact']
const keys = ['home', 'resume', 'projects', 'project-detail', 'gallery', 'notes', 'about', 'contact']
const titles = ['Home', 'Resume', 'Projects', 'Project detail', 'Gallery', 'Notes', 'About', 'Contact']

const specs = [
  ['technical-vanguard', 'Technical Vanguard', 'A systems-led portfolio for technical leaders.', 'technical-leader', ['dark-terminal', 'editorial-minimal'], 'container', 'skill-constellation'],
  ['open-source-builder', 'Open Source Builder', 'A transparent practice centered on shipped work and contribution.', 'technical-leader', ['citrus-grid', 'mist-blue-porcelain'], 'stack', 'contribution-heatmap'],
  ['indie-creator', 'Indie Creator', 'A direct, energetic home for independently built products.', 'indie-maker', ['citrus-grid', 'digital-studio'], 'slot', 'site-header'],
  ['digital-atelier', 'Digital Atelier', 'An editorial studio journal for experiments and commissions.', 'design-engineer', ['editorial-minimal', 'lavender-glass'], 'grid-container', 'note-list'],
  ['design-engineer-portfolio', 'Design Engineer Portfolio', 'A precise case-study portfolio connecting systems and implementation.', 'design-engineer', ['mist-blue-porcelain', 'editorial-minimal'], 'container-stack', 'case-study'],
  ['creative-archive', 'Creative Archive', 'A layered archive of process, practice, and selected outcomes.', 'indie-maker', ['creative-gallery', 'botanical-calm'], 'stack-grid-container', 'skill-matrix'],
]

const props = {
  'site-header': (name) => ({ brand: name, navItems: [{ label: 'Work', to: '/projects' }, { label: 'About', to: '/about' }, { label: 'Contact', to: '/contact' }] }),
  'site-footer': (name) => ({ copyright: `© 2026 ${name}.`, links: [{ label: 'Notes', to: '/notes' }, { label: 'Contact', to: '/contact' }] }),
  'project-list': (name) => ({ heading: `${name} — selected work`, projects: [{ slug: 'signal-system', title: 'Signal System', summary: 'A decision workspace that turns complex operational evidence into clear next actions.', year: '2026' }, { slug: 'field-atlas', title: 'Field Atlas', summary: 'A durable research archive built around observations, decisions, and outcomes.', year: '2025' }] }),
  'case-study': (name) => ({ title: `${name}: Signal System`, summary: 'The project began with a recurring question: how can a team understand the state of a system without losing the human decision?', outcome: 'The resulting workflow shortened investigation time and made recovery steps easier to review.', sections: [{ heading: 'Context', body: 'Operators were moving between disconnected tools while time-sensitive decisions accumulated.' }, { heading: 'Approach', body: 'Research, interaction models, and production prototypes evolved together in weekly learning loops.' }] }),
  'resume-timeline': (name) => ({ heading: `${name} — experience`, entries: [{ id: 'current', period: '2023—Now', role: 'Principal maker', company: 'Independent practice', summary: 'Leading strategy, systems design, and implementation for ambitious digital products.' }, { id: 'previous', period: '2019—2023', role: 'Product design engineer', company: 'Northstar Studio', summary: 'Built accessible product foundations and reusable interaction systems.' }] }),
  'interactive-career-timeline': (name) => ({ heading: `${name} — path`, entries: [{ id: 'practice', period: '2024—Now', role: 'Independent creator', company: 'Studio practice', summary: 'Shipping focused products and publishing the decisions behind them.' }, { id: 'platform', period: '2020—2024', role: 'Design engineer', company: 'Platform team', summary: 'Connected product design, frontend architecture, and accessibility.' }] }),
  'skill-matrix': (name) => ({ heading: `${name} — capabilities`, groups: [{ name: 'Direction', skills: ['Product strategy', 'Research synthesis', 'Systems framing'] }, { name: 'Delivery', skills: ['Vue and TypeScript', 'Prototyping', 'Accessibility'] }] }),
  'skill-constellation': (name) => ({ heading: `${name} — connected practice`, summary: 'Strategy, systems, and craft reinforce each other throughout the work.', skills: [{ id: 'strategy', name: 'Product strategy', group: 'Direction' }, { id: 'systems', name: 'Design systems', group: 'Structure' }, { id: 'craft', name: 'Frontend craft', group: 'Delivery' }] }),
  'note-list': (name) => ({ heading: `${name} — field notes`, notes: [{ slug: 'designing-for-recovery', title: 'Designing for recovery', excerpt: 'Reliable products make the next safe action visible before urgency arrives.', date: '2026-06-18' }, { slug: 'systems-with-character', title: 'Systems with character', excerpt: 'Reusable foundations can preserve, rather than erase, a product point of view.', date: '2026-05-02' }] }),
  'contact-panel': (name) => ({ heading: `Work with ${name}`, message: 'Share the problem, the constraint, and what a useful outcome would change.', links: [{ label: 'Email', href: 'mailto:hello@example.com' }, { label: 'GitHub', href: 'https://github.com/example' }] }),
  'contribution-heatmap': (name) => ({ heading: `${name} — making rhythm`, summary: 'A text-labeled view of experiments, releases, and documentation over time.', weeks: [{ id: 'week-1', label: 'Week one: 4 contributions', count: 4 }, { id: 'week-2', label: 'Week two: 7 contributions', count: 7 }, { id: 'week-3', label: 'Week three: 5 contributions', count: 5 }] }),
}

const pageTypes = [
  ['skill-constellation', 'resume-timeline', 'project-list', 'case-study', 'contribution-heatmap', 'note-list', 'skill-matrix', 'contact-panel'],
  ['contribution-heatmap', 'interactive-career-timeline', 'project-list', 'case-study', 'site-footer', 'note-list', 'skill-matrix', 'contact-panel'],
  ['site-header', 'interactive-career-timeline', 'project-list', 'case-study', 'contribution-heatmap', 'note-list', 'skill-constellation', 'contact-panel'],
  ['note-list', 'resume-timeline', 'project-list', 'case-study', 'contribution-heatmap', 'site-footer', 'skill-matrix', 'contact-panel'],
  ['case-study', 'interactive-career-timeline', 'project-list', 'skill-constellation', 'contribution-heatmap', 'note-list', 'skill-matrix', 'contact-panel'],
  ['skill-matrix', 'resume-timeline', 'project-list', 'case-study', 'contribution-heatmap', 'note-list', 'skill-constellation', 'contact-panel'],
]

const allowedEffects = {
  'site-header': ['scroll-reveal'], 'site-footer': ['scroll-reveal'], 'project-list': ['scroll-reveal', 'depth-tilt'],
  'case-study': ['scroll-reveal'], 'resume-timeline': ['scroll-reveal'], 'interactive-career-timeline': ['scroll-reveal'],
  'skill-matrix': ['scroll-reveal', 'spotlight-surface'], 'skill-constellation': ['spotlight-surface', 'magnetic-pointer'],
  'note-list': ['scroll-reveal'], 'contact-panel': ['scroll-reveal', 'magnetic-pointer'], 'contribution-heatmap': ['scroll-reveal'],
}

function node(id, kind, componentType, children = {}, componentProps = {}, effects = [], responsive = {}) {
  return { bindings: {}, children, componentType, componentVersion: 1, editor: { label: id, locked: false }, effects, id, kind, props: componentProps, responsive, styles: {}, visibility: { base: true } }
}

function wrap(slug, pageKey, variant, component) {
  const prefix = `${slug}-${pageKey}`
  const effectId = allowedEffects[component][0]
  const leaf = node(`${prefix}-content`, 'component', component, {}, props[component](specs.find((item) => item[0] === slug)[1]), [{ enabled: true, id: effectId, intensity: 'medium', options: {} }], { columns: { base: 1, desktop: 3, tablet: 2 } })
  let branch
  if (variant === 'container') branch = node(`${prefix}-container`, 'container', 'layout.container', { default: [leaf] }, {}, [], { gap: { base: 16, desktop: 32, tablet: 24 } })
  if (variant === 'stack') branch = node(`${prefix}-stack`, 'stack', 'layout.stack', { default: [leaf] }, {}, [], { gap: { base: 16, desktop: 32, tablet: 24 } })
  if (variant === 'slot') branch = node(`${prefix}-slot`, 'slot', 'layout.slot', { default: [leaf] })
  if (variant === 'grid-container') branch = node(`${prefix}-grid`, 'grid', 'layout.grid', { default: [node(`${prefix}-container`, 'container', 'layout.container', { default: [leaf] })] }, {}, [], { columns: { base: 1, desktop: 2, tablet: 2 } })
  if (variant === 'container-stack') branch = node(`${prefix}-container`, 'container', 'layout.container', { default: [node(`${prefix}-stack`, 'stack', 'layout.stack', { default: [leaf] })] })
  if (variant === 'stack-grid-container') branch = node(`${prefix}-stack`, 'stack', 'layout.stack', { default: [node(`${prefix}-grid`, 'grid', 'layout.grid', { default: [node(`${prefix}-container`, 'container', 'layout.container', { default: [leaf] })] })] })
  const section = node(`${prefix}-section`, 'section', 'layout.section', { default: [branch] }, {}, [], { gap: { base: 24, desktop: 64, tablet: 40 } })
  return node(`${prefix}-root`, 'page-root', 'layout.page-root', { default: [section] })
}

function deepSort(value) {
  if (Array.isArray(value)) return value.map(deepSort)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, deepSort(value[key])]))
  return value
}

function canonical(value) {
  return `${JSON.stringify(deepSort(value), null, 2)}\n`
}

await mkdir(outputDir, { recursive: true })
const manifestEntries = []
for (let index = 0; index < specs.length; index += 1) {
  const [slug, name, description, preset, themes, variant, coverComponent] = specs[index]
  const types = pageTypes[index]
  const document = {
    assetIds: [], dataSources: { identity: { introduction: `${name} brings clear thinking and careful craft to complex digital work. 作品注重清晰、可靠与长期价值。`, name } },
    globalSettings: { breakpoints: [{ id: 'mobile', minWidth: 0 }, { id: 'tablet', minWidth: 768 }, { id: 'desktop', minWidth: 1200 }], defaultThemeId: themes[0], seoDefaults: { description, titleSuffix: ` | ${name}` }, typography: { body: 'Inter, sans-serif', display: 'Inter, sans-serif', mono: 'JetBrains Mono, monospace' } },
    id: `official-source-${slug}-document`, pages: routes.map((routePath, pageIndex) => ({ id: `${slug}-${keys[pageIndex]}-page`, key: keys[pageIndex], root: wrap(slug, keys[pageIndex], variant, types[pageIndex]), routePath, seo: { description: `${titles[pageIndex]} page for ${name}.`, title: titles[pageIndex] }, sortOrder: pageIndex, title: titles[pageIndex] })),
    projectId: `official-source-${slug}-project`, revision: 0, schemaVersion: 1, templatePackageId: 'personal-site',
  }
  const effects = [...new Set(types.flatMap((type) => allowedEffects[type].slice(0, 1)))]
  const template = { componentTypes: [...new Set(types)], cover: { alt: `${name} template composition preview`, componentType: coverComponent, kind: 'component' }, defaultPresetId: preset, description, document, effects, id: `official-template-${String(index + 1).padStart(2, '0')}-${slug}`, name, packageId: 'personal-site', packageVersion, recommendedThemeIds: themes, slug, templateVersion: 1 }
  const bytes = canonical(template)
  const file = `templates/${slug}.json`
  await writeFile(join(catalogDir, file), bytes, 'utf8')
  manifestEntries.push({ file, id: template.id, sha256: createHash('sha256').update(bytes, 'utf8').digest('hex'), slug })
}
await writeFile(join(catalogDir, 'manifest.json'), canonical({ packageId: 'personal-site', packageVersion, templates: manifestEntries }), 'utf8')
