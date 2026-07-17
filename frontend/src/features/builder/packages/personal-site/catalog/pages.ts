import type { PageDescriptor } from './types'
import { safeDeepFreezeCatalogValue } from './safeValue'

export const PERSONAL_PAGES = safeDeepFreezeCatalogValue([
  { key: 'home', route: '/', title: '首页' },
  { key: 'resume', route: '/resume', title: '履历' },
  { key: 'projects', route: '/projects', title: '项目' },
  { key: 'project-detail', route: '/projects/:slug', title: '项目详情' },
  { key: 'gallery', route: '/gallery', title: '画廊' },
  { key: 'notes', route: '/notes', title: '文章' },
  { key: 'about', route: '/about', title: '关于' },
  { key: 'contact', route: '/contact', title: '联系' },
] as const satisfies readonly PageDescriptor[])
