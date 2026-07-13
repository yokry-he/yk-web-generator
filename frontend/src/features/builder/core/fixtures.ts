import {
  BUILDER_SCHEMA_VERSION,
  type BuilderDocument,
  type BuilderNode,
} from './types'

/** Creates a complete node with empty optional editor/runtime configuration. */
function createNode(
  node: Pick<
    BuilderNode,
    'id' | 'kind' | 'componentType' | 'editor' | 'children'
  > &
    Partial<Pick<BuilderNode, 'props'>>,
): BuilderNode {
  return {
    id: node.id,
    kind: node.kind,
    componentType: node.componentType,
    componentVersion: 1,
    props: node.props ?? {},
    styles: {},
    responsive: {},
    effects: [],
    bindings: {},
    visibility: { base: true },
    editor: node.editor,
    children: node.children,
  }
}

/**
 * Returns a deterministic, fully independent v1 document for tests and examples.
 * The literal is rebuilt on each call so consumers may safely mutate their copy.
 */
export function createBuilderFixture(): BuilderDocument {
  const hero = createNode({
    id: 'hero-main',
    kind: 'component',
    componentType: 'content.hero',
    props: {
      eyebrow: 'Personal site',
      heading: 'Build a memorable personal presence',
    },
    editor: { locked: false, label: 'Main hero' },
    children: { default: [] },
  })

  const container = createNode({
    id: 'home-hero-container',
    kind: 'container',
    componentType: 'layout.container',
    editor: { locked: false, label: 'Hero container' },
    children: { default: [hero] },
  })

  const section = createNode({
    id: 'home-hero-section',
    kind: 'section',
    componentType: 'layout.section',
    editor: { locked: false, label: 'Hero section' },
    children: { default: [container] },
  })

  const root = createNode({
    id: 'home-page-root',
    kind: 'page-root',
    componentType: 'layout.page-root',
    editor: { locked: false, label: 'Home page' },
    children: { default: [section] },
  })

  return {
    id: 'builder-fixture-v1',
    projectId: 'fixture-project',
    templatePackageId: 'personal-site',
    schemaVersion: BUILDER_SCHEMA_VERSION,
    revision: 0,
    globalSettings: {
      defaultThemeId: 'personal-light',
      breakpoints: [
        { id: 'mobile', minWidth: 0 },
        { id: 'tablet', minWidth: 768 },
        { id: 'desktop', minWidth: 1200 },
      ],
      typography: {
        display: 'Inter',
        body: 'Inter',
        mono: 'JetBrains Mono',
      },
      seoDefaults: {
        titleSuffix: ' | Personal Site',
        description: 'A personal site built with the visual builder.',
      },
    },
    dataSources: {},
    assetIds: [],
    pages: [
      {
        id: 'home-page',
        key: 'home',
        title: 'Home',
        routePath: '/',
        sortOrder: 0,
        seo: {
          title: 'Home',
          description: 'A personal site home page.',
        },
        root,
      },
    ],
  }
}
