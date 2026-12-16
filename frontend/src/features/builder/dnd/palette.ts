import type { Component, InjectionKey, Ref } from 'vue'

export interface PaletteDrop {
  type: string
  parentId: string
  slot: string
  beforeId?: string
}

// 只有交互编辑器提供拖拽控件，独立访客运行时无需加载拖拽库。
export const paletteKey: InjectionKey<{
  active: Readonly<Ref<string | null>>
  source: Component
  target: Component
}> = Symbol('builder-palette')
