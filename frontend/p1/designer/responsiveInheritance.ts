import { resolveInstance } from './instances'
import type { DesignNode, NodeStyle } from './model'

export function inheritance(node?: DesignNode, source?: DesignNode) {
  if (!node) return
  // 实例变体可能遮盖源的小端样式，只解析根节点，不遍历实例子树。
  const root = source ? resolveInstance(node, { ...source, children: [] }) : node
  const keys = (style?: NodeStyle) => Object.keys(style ?? {}) as (keyof NodeStyle)[]
  const desktop = [...new Set([...keys(root.style), ...(root.tokenRefs ?? []).map((item) => item.field)])]
  const branches = (['tablet', 'mobile'] as const).map((device) => ({
    device,
    inherited: desktop.filter((key) => !Object.hasOwn(root[device] ?? {}, key)),
    overrides: keys(root[device]),
  }))
  return { desktop, branches }
}
