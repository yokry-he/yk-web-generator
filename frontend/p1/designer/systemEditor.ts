import type { InjectionKey, Ref } from 'vue'
import type { Command, DesignNode } from './model'

// 抽屉与属性栏共享当前编辑器的历史事务，独立画布无需挂载编辑器。
export const systemEditorKey: InjectionKey<{
  execute: (command: Command, mergeKey?: string) => boolean
  selected: Readonly<Ref<DesignNode[]>>
  locked: Readonly<Ref<boolean>>
}> = Symbol('systemEditor')
