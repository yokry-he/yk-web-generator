import type { InjectionKey, Ref } from 'vue'
import type { Command, DesignNode, Device } from './model'

// 穿过属性抽屉共享当前画布，不从全局文档查找选区（断点预览也会渲染同名图层）。
export interface LayoutWorkspace {
  section: () => DesignNode | undefined
  selected: () => HTMLElement | undefined
  stackAt: () => number | undefined
  device: Readonly<Ref<Device>>
  direct: Ref<boolean>
  execute: (command: Command) => boolean
}

export const layoutWorkspaceKey: InjectionKey<LayoutWorkspace> = Symbol('layoutWorkspace')
