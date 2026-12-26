import { cloneManyForPaste } from './engine'
import type { Command, DesignNode, DesignPage } from './model'

// 与画布粘贴共用编号、组件和交互引用的重映射规则；只在目标页执行一次插入。
export function boardCopy(node: DesignNode, target: DesignPage, pages: DesignPage[], edge: 'start' | 'end'): Command {
  const [copy] = cloneManyForPaste([node], target, pages)
  return { type: 'insert', node: copy, to: { parentId: null, index: edge === 'start' ? 0 : target.nodes.length } }
}
