import type { ProductRow } from '../../management/products'
import { apiPathSegment, authSession, type ApplicationRequestSource } from '../../auth/session'

export interface BusinessQuery {
  id: string
  name: string
  columns: string[]
  public: boolean
}
export interface ProductAction { id: string; name: string }
export interface ProductActionInput {
  name: string
  connectionId: string
  table: string
  idColumn: string
  titleColumn: string
  priceColumn: string
  listedColumn: string
  revisionColumn: string
}
export type ProductAccess = 'none' | 'read' | 'edit'
export interface ProductMember { id: string; name: string; email: string; access: ProductAccess }

export interface ConnectionInput {
  name: string
  host: string
  port: number
  database: string
  user: string
  secretRef: string
  enabled: boolean
}
export interface BusinessConnection extends ConnectionInput {
  id: string
}
export interface QueryInput {
  name: string
  connectionId: string
  table: string
  columns: string[]
  filterColumn?: string
  filterValue?: string
  orderColumn?: string
  public: boolean
}

export class BusinessRequestError extends Error {
  constructor(readonly status: number) { super('业务数据请求失败') }
}

export function createBusinessApi(source: ApplicationRequestSource = authSession) {
  async function request<T>(documentId: string, route: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await source.request('/api/builder/documents/' + apiPathSegment(documentId) + '/business/' + route, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (!response.ok) throw new BusinessRequestError(response.status)
    return response.status === 204 ? undefined as T : response.json() as Promise<T>
  }
  return {
    actionPreview: (id: string, actionId: string) =>
      request<{rows: ProductRow[]}>(id, 'actions/' + apiPathSegment(actionId) + '/preview'),
    actions: (id: string) => request<{ actions: ProductAction[] }>(id, 'actions'),
    createAction: (id: string, input: ProductActionInput) => request<ProductAction>(id, 'actions', 'POST', input),
    members: (id: string, search: string) => request<{ members: ProductMember[] }>(id, 'members?search=' + encodeURIComponent(search)),
    setAccess: (id: string, userID: string, access: ProductAccess) =>
      request<void>(id, 'members/' + apiPathSegment(userID), 'PUT', { access }),
    catalog: (id: string) => request<{ canManage: boolean; queries: BusinessQuery[] }>(id, 'catalog'),
    connections: (id: string) => request<{ connections: BusinessConnection[] }>(id, 'connections'),
    createConnection: (id: string, input: ConnectionInput) => request<BusinessConnection>(id, 'connections', 'POST', input),
    setConnectionEnabled: (id: string, connectionId: string, enabled: boolean) =>
      request<BusinessConnection>(id, 'connections/' + apiPathSegment(connectionId), 'PATCH', { enabled }),
    createQuery: (id: string, input: QueryInput) => request<BusinessQuery>(id, 'queries', 'POST', input),
    preview: (id: string, queryId: string, publicOnly = false) => request<{ rows: Record<string,string>[] }>(
      id, 'queries/' + apiPathSegment(queryId) + '/preview' + (publicOnly ? '?public=1' : ''),
    ),
  }
}
