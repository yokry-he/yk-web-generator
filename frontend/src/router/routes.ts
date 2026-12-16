export const viewIds = ['generator', 'projects', 'templates', 'themes', 'presets', 'deployment', 'runs', 'settings'] as const

export type ViewId = (typeof viewIds)[number]

export interface AppRouteMeta {
  id: ViewId
  labelKey: string
  sectionKey: string
}

export const appRouteMeta: AppRouteMeta[] = [
  { id: 'projects', labelKey: 'studio.projects', sectionKey: 'studio.workspace' },
  { id: 'templates', labelKey: 'studio.newSite', sectionKey: 'studio.workspace' },
  { id: 'generator', labelKey: 'studio.generator', sectionKey: 'studio.workspace' },
  { id: 'themes', labelKey: 'studio.styles', sectionKey: 'studio.resources' },
  { id: 'presets', labelKey: 'studio.presets', sectionKey: 'studio.resources' },
  { id: 'deployment', labelKey: 'studio.deploy', sectionKey: 'studio.operations' },
  { id: 'runs', labelKey: 'studio.activity', sectionKey: 'studio.operations' },
  { id: 'settings', labelKey: 'studio.settings', sectionKey: 'studio.operations' },
]

export function routePathForView(viewId: ViewId) {
  return `/${viewId}`
}

export function isViewId(value: unknown): value is ViewId {
  return typeof value === 'string' && viewIds.includes(value as ViewId)
}
