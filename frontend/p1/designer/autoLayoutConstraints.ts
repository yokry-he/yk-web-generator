import type { NodeStyle } from './model'

// 单列断点只改变画布投影，不能用文档里的原始横排方向决定填充轴。
export function constraintFlow(parent: NodeStyle | undefined, style: NodeStyle, rendered?: string) {
  if (parent?.freeLayout || style.position === 'absolute') return 'absolute'
  if (!parent) return 'page'
  if (rendered === 'column') return 'column'
  if (parent.columns) return 'grid'
  return parent.direction ?? 'column'
}

export type ConstraintFlow = ReturnType<typeof constraintFlow>

export function fillConstraint(flow: ConstraintFlow, parent?: NodeStyle) {
  const vertical = flow === 'column'
  const mode = vertical ? 'heightMode' : 'widthMode'
  const flex = vertical || flow === 'row'
  const label = flex ? '填充剩余' : flow === 'grid' ? '铺满单元格' : '填满宽度'
  const reason = flex && parent?.[mode] === 'hug'
    ? (vertical ? '父级高度' : '父级宽度') + '由内容撑开，没有独立的剩余空间'
    : ''
  return { mode, label, flex, reason } as const
}

// 固定的是未叠加画布缩放、图层旋转的布局尺寸。超出文档范围时整次放弃，避免静默裁剪。
export function measuredSize(el: HTMLElement, width: boolean, height: boolean): NodeStyle | undefined {
  const css = getComputedStyle(el)
  const w = Number.parseFloat(css.width) || el.offsetWidth
  const h = Number.parseFloat(css.height) || el.offsetHeight
  const valid = (n: number) => n >= 1 && n <= 3200
  if ((width && !valid(w)) || (height && !valid(h))) return
  return {
    ...(width ? { widthMode: 'fixed', widthPx: w } : {}),
    ...(height ? { heightMode: 'fixed', heightPx: h } : {}),
  }
}
