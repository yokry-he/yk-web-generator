import type { BuilderPage } from './types'

export const PRODUCT_MANAGEMENT_KEY = 'product-management'
export const PRODUCT_MANAGEMENT_ROUTE = '/manage/products'
export function isManagementComponent(type: string): boolean {
  return type === 'business.table' || type === 'business.edit-form'
}

export function isManagementPage(page: BuilderPage): boolean {
  if (page.key === PRODUCT_MANAGEMENT_KEY) return true
  if (page.routePath !== PRODUCT_MANAGEMENT_ROUTE) return false
  const pending = [page.root]
  while (pending.length) {
    const node = pending.pop()!
    if (isManagementComponent(node.componentType)) return true
    for (const children of Object.values(node.children)) pending.push(...children)
  }
  return false
}
