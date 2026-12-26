import type { BlockType } from './creationPlan'
import type { DesignNode, NodeStyle } from './model'

export const creationLooks = {
  original: { label: '原版', detail: '默认排版', ink: '#193e38', paper: '#edf6f2' },
  editorial: { label: '书刊', detail: '衬线居中 · 宽松留白', ink: '#54283a', paper: '#fcf6ed' },
  bold: { label: '醒目', detail: '粗体左排 · 强对比', ink: '#16191f', paper: '#deff56' },
} as const
export type CreationLook = keyof typeof creationLooks

function dress(node: DesignNode, style: NodeStyle, mobile?: NodeStyle) {
  node.style = { ...node.style, ...style }
  if (mobile) node.mobile = { ...node.mobile, ...mobile }
}

// 仅接收 creationLayers 刚构造的区块；按类型识别结构，不按可变的用户文案匹配。
export function styleCreationBlock(
  root: DesignNode,
  kind: BlockType,
  activeId: string,
  look: Exclude<CreationLook, 'original'>,
) {
  const book = look === 'editorial'
  const { ink, paper } = creationLooks[look]
  const title: NodeStyle = {
    color: ink, fontFamily: book ? 'serif' : 'sans', weight: book ? 500 : 700,
    textAlign: book ? 'center' : 'left', lineHeight: book ? 1.4 : 1.2,
  }
  const [first, second] = root.children
  if (kind === 'nav') {
    dress(root, {
      background: book ? paper : ink, direction: book ? 'column' : 'row',
      padding: book ? 24 : 16, gap: 10,
    }, { align: book ? 'center' : 'start', padding: 14 })
    dress(first, { ...title, fontSize: 22, color: book ? ink : paper })
    dress(second, { justify: book ? 'center' : 'start' })
    for (const link of second.children) {
      const active = link.href === '#' + activeId
      dress(link, {
        color: book ? (active ? paper : ink) : (active ? ink : '#ffffff'),
        background: book ? (active ? ink : paper) : (active ? paper : ink),
        padding: 9, radius: book ? 4 : 0, weight: active ? 700 : 500,
      })
    }
    return
  }
  if (kind === 'hero') {
    // 叠色保留原封面素材；没有品牌行、简介或跳转按钮时也不依赖固定下标。
    const tint = book ? paper : ink
    dress(root, {
      background: tint, gradientStart: tint, gradientEnd: tint, gradientOpacity: book ? 84 : 72,
      align: book ? 'center' : 'start', justify: book ? 'center' : 'end',
      minHeight: book ? 480 : 380, gap: book ? 24 : 16, padding: book ? 60 : 36,
    }, { minHeight: book ? 360 : 300, padding: 20 })
    if (!root.style.backgroundImage) {
      dress(root, { minHeight: 240, padding: 32, gap: 14 }, { minHeight: 180, padding: 18 })
    }
    for (const child of root.children) {
      if (child.kind === 'button')
        dress(child, { background: book ? ink : paper, color: book ? paper : ink, radius: book ? 4 : 0 })
      else if (child.kind === 'heading')
        dress(child, {
          ...title, color: book ? ink : paper, fontSize: book ? 48 : 60, maxWidth: book ? 780 : 920,
        }, { fontSize: book ? 30 : 34 })
      else dress(child, { color: book ? ink : '#ffffff', textAlign: title.textAlign, maxWidth: 640 })
    }
    if (!root.style.backgroundImage) {
      const heading = root.children.find((node) => node.kind === 'heading')
      if (heading) dress(heading, { fontSize: 36 }, { fontSize: 26 })
    }
    return
  }

  dress(root, { background: book ? paper : '#f2f4f6', padding: book ? 48 : 28, gap: book ? 26 : 14 },
    { padding: 16, gap: book ? 18 : 12 })
  const copy = kind === 'contact' ? first.children : root.children
  for (const child of copy) {
    if (child.kind === 'heading')
      dress(child, { ...title, fontSize: book ? 34 : 38 }, { fontSize: 26 })
    if (child.kind === 'text')
      dress(child, { color: ink, textAlign: title.textAlign, fontSize: 16, lineHeight: book ? 1.8 : 1.5 })
  }
  if (kind === 'contact') {
    if (book) dress(root, { columns: 0, align: 'center' }, { columns: 0 })
    else dress(root, { track1: 2, track2: 3 })
    dress(second, { maxWidth: book ? 640 : 900, radius: book ? 6 : 0, gap: book ? 20 : 14 })
  } else if (kind === 'features' || kind === 'pricing') {
    const list = root.children[root.children.length - 1]
    if (!book) dress(list, { columns: 1, gap: 6 })
    list.children.forEach((card, i) => {
      const [number, name, value] = card.children
      const featured = kind === 'pricing' && i === 1
      const color = featured ? paper : ink
      dress(card, {
        background: featured ? ink : '#ffffff', gap: book ? 16 : 12, padding: book ? 28 : 18,
        radius: 0, borderTopWidth: book ? 2 : 0, borderTopColor: ink,
      })
      if (!book) dress(card, { columns: 3, track1: 1, track2: 3, track3: 6, align: 'center' },
        { columns: 1, gap: 6, padding: 14 })
      dress(number, { color, textAlign: title.textAlign, fontSize: book ? 16 : 20, weight: 700 })
      dress(name, { ...title, color, fontSize: 24 })
      dress(value, { color, textAlign: title.textAlign, lineHeight: 1.7 })
    })
  } else {
    // 数据组件和预约独立保留交互区，只有说明与组件同时存在时才分栏。
    const content = root.children[root.children.length - 1]
    if (!book && root.children.length === 2)
      dress(root, { columns: 2, track1: 1, track2: 2, align: 'center' }, { columns: 1 })
    if (content.kind === 'widget') dress(content, { ...title, fontSize: book ? 24 : 28 })
    dress(content, { background: '#ffffff', padding: book ? 24 : 16, borderTopWidth: 4,
      borderTopColor: book ? ink : paper }, { padding: 10 })
  }
}
