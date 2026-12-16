import { apiPathSegment, authSession } from '../auth/session'
import { priceInYuan } from './price'

export { priceInYuan } from './price'

export interface ProductRow {
  id: string
  title: string
  priceCents: string
  listed: boolean
  revision: string
}

export interface ProductCatalog {
  name: string
  actionId: string
  canEdit: boolean
  layout: ('business.table' | 'business.edit-form')[]
  rows: ProductRow[]
  columns?: { base: number; tablet: number; desktop: number }
  nextCursor?: string
}

export interface ProductDraft {
  price: string
  listed: boolean
  revision: string
  conflict: boolean
  error: string
}

export function priceInCents(yuan: string): string | null {
  const match = /^(\d{1,18})(?:\.(\d{1,2}))?$/.exec(yuan.trim())
  if (!match) return null
  const cents = (match[1] + (match[2] ?? '').padEnd(2, '0')).replace(/^0+(?=\d)/, '')
  return BigInt(cents) <= 18446744073709551615n ? cents : null
}

export function draftFromRow(row: ProductRow): ProductDraft {
  return { price: priceInYuan(row.priceCents), listed: row.listed, revision: row.revision, conflict: false, error: '' }
}

export class ProductRequestError extends Error {
  constructor(readonly status: number) { super('商品请求失败') }
}

function productsPath(documentId: string) {
  return '/api/manage/' + apiPathSegment(documentId) + '/products'
}

async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await authSession.request(path, {
    signal,
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) throw new ProductRequestError(response.status)
  return response.json() as Promise<T>
}

export function readProducts(documentId: string, signal: AbortSignal, after?: string) {
  const query = after === undefined ? '' : '?after=' + apiPathSegment(after)
  return request<ProductCatalog>(productsPath(documentId) + query, signal)
}

export function saveProduct(documentId: string, rowId: string, signal: AbortSignal,
  body: { actionId: string; expectedRevision: string; priceCents: string; listed: boolean }) {
  return request<ProductRow>(productsPath(documentId) + '/' + apiPathSegment(rowId), signal, body)
}
