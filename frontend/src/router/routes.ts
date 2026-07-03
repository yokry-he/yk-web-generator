export const viewIds = ['generator', 'projects', 'templates', 'themes', 'presets', 'deployment', 'runs', 'settings'] as const

export type ViewId = (typeof viewIds)[number]

export interface AppRouteMeta {
  id: ViewId
  labelKey: string
  sectionKey: string
}

export const appRouteMeta: AppRouteMeta[] = [
  { id: 'generator', labelKey: 'generator', sectionKey: 'generator' },
  { id: 'projects', labelKey: 'navProjects', sectionKey: 'generator' },
  { id: 'templates', labelKey: 'navTemplates', sectionKey: 'assetManagement' },
  { id: 'themes', labelKey: 'navThemes', sectionKey: 'assetManagement' },
  { id: 'presets', labelKey: 'navPresets', sectionKey: 'assetManagement' },
  { id: 'deployment', labelKey: 'navDeployment', sectionKey: 'privateDeployment' },
  { id: 'runs', labelKey: 'navRuns', sectionKey: 'privateDeployment' },
  { id: 'settings', labelKey: 'navSettings', sectionKey: 'privateDeployment' },
]

export function routePathForView(viewId: ViewId) {
  return viewId === 'generator' ? '/' : `/${viewId}`
}

export function isViewId(value: unknown): value is ViewId {
  return typeof value === 'string' && viewIds.includes(value as ViewId)
}
