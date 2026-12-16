import type { InjectionKey } from 'vue'
import type { ProductRow } from '../../management/products'

export type PreviewState<Row = Record<string,string>> =
  | { status: 'loading' }
  | { status: 'error'; denied?: boolean }
  | { status: 'ready'; rows: Row[] }

export interface PreviewCollection<Row> {
  states: ReadonlyMap<string, PreviewState<Row>>
  load(id: string, refresh?: boolean): Promise<void>
}

// 独立画布只依赖此注入契约，网络请求和工作台会话由已登录的编辑器提供。
export interface BusinessPreview extends PreviewCollection<Record<string,string>> {
  actions: PreviewCollection<ProductRow>
}
export const businessPreviewKey: InjectionKey<BusinessPreview> = Symbol('businessPreview')
