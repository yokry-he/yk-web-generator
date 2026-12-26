import { deviceStyle } from './canvasStyle'
import { isHref } from './engine'
import { interactions } from './interaction'
import type { DesignNode, DesignPage, Device } from './model'

export type LinkFinding = { kind: 'empty-link' } | { kind: 'broken-link' }

export function linkProblem(node: DesignNode, device: Device, pages?: ReadonlySet<string>): LinkFinding['kind'] | undefined {
  if (node.kind !== 'button') return
  const style = deviceStyle(node, device)
  if (style.buttonMode === 'disabled') return
  const action = interactions(node, style).find((item) => item.trigger === 'click')
  if (action?.action === 'navigate' && pages && !pages.has(action.pageId)) return 'broken-link'
  if (action || node.motion?.trigger === 'click' || style.buttonMode === 'toggle' || style.buttonMode === 'selected') return
  // 无项目上下文的旧画布只核对显式占位符，不推断缺省字段或跨页引用。
  if (node.href === '#' || node.href === '' || (pages && node.href == null)) return 'empty-link'
}

// href 跨端共享。不能让修复在另一个断点上给状态按钮额外加上跳转。
export function linkEditable(node: DesignNode) {
  return node.kind === 'button' && !node.toggleTarget && !node.steps?.length && node.motion?.trigger !== 'click' &&
    ![node.style, node.mobile, node.tablet].some((s) => s?.buttonMode === 'toggle' || s?.buttonMode === 'selected')
}

export function linkOptions(pages: DesignPage[], currentId: string) {
  return pages.flatMap((page, index) => page.id !== currentId && isHref('#' + page.id)
    ? [{ label: (index + 1) + ' · ' + page.name, value: page.id }] : [])
}
