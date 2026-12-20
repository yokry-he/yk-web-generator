import { buildCreation } from './creationLayers'
import { planRequest, readPlan, type BlockSpec } from './creationPlan'
import { applyCommand } from './engine'
import { gridTrackKeys, type DesignDoc, type DesignNode, type DesignPage } from './model'
import type { ReferenceBand, ReferenceLayout } from './referenceDesignLayout'

export function referenceRequest({ palette, bands }: ReferenceLayout) {
  // 请求只取受限的颜色和比例，不序列化文件、画布、原始尺寸或项目上下文。
  const summary = {
    palette: palette.slice(0, 6).filter((color) => /^#[0-9a-f]{6}$/i.test(color)),
    bands: bands.map(({ height, padding, gap, columns }) => ({
      height, padding, gap, widths: columns.map(({ width }) => width),
    })),
  }
  return planRequest('blocks', [
    '根据布局摘要为作品集设计示例内容。按顺序每个分区设计一个区块，单列用 hero，多列用 features，items 数与列数一致。',
    '高度为全图百分比，边距、间隔和各列宽度为图宽百分比，颜色由编辑器应用。',
    JSON.stringify(summary),
  ].join('\n'), { copy: [] })
}

export function localReferenceBlocks(bands: ReferenceBand[]): BlockSpec[] {
  return bands.map(({ columns }, index) => {
    const title = index ? '作品系列 ' + (index + 1) : '精选作品'
    if (columns.length === 1) return { kind: 'hero', title, description: '记录每一次灵感从草图到成品的过程。' }
    return {
      kind: 'features', title, description: '',
      items: columns.map((_, i) => ({
        label: '作品 ' + (i + 1),
        value: ['构思与草图', '色彩与材料', '形态与空间', '细节与纹理', '光影与节奏', '呈现与回顾'][i],
      })),
    }
  })
}

function ink(background: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(background.slice(i, i + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff'
}

function paint(node: DesignNode, background: string) {
  node.style.background = background
  for (const child of node.children) {
    if (child.kind === 'heading' || child.kind === 'text') child.style.color = ink(background)
  }
}

function styleBand(node: DesignNode, block: BlockSpec, band: ReferenceBand, aspect: number) {
  const { columns, padding, gap } = band
  const hero = block.kind === 'hero'
  const height = Math.round(1100 * aspect * band.height / 100)
  node.style.padding = Math.min(80, Math.max(16, padding * 11))
  node.style.minHeight = Math.min(hero ? 560 : 420, height)
  if (hero) {
    delete node.style.backgroundImage
    node.mobile = { ...node.mobile, minHeight: Math.min(280, height) }
    // 参考图无法推断站内链接，不沿用首屏预设自动添加的跳转。
    node.children = node.children.filter((child) => child.kind !== 'button')
    node.text = block.title
  }
  if (hero || block.kind === 'features' || block.kind === 'pricing')
    paint(node, hero ? columns[0].background : band.background)

  const grid = node.children.find((child) => child.kind === 'section' && child.style.columns)
  if (!grid || grid.children.length !== columns.length) return
  grid.style.columns = columns.length
  grid.style.gap = Math.max(8, Math.min(48, gap * 11))
  grid.tablet = { columns: Math.min(2, columns.length), track1: 1, track2: 1 }
  grid.children.forEach((card, i) => {
    grid.style[gridTrackKeys[i]] = columns[i].width
    paint(card, columns[i].background)
    if (columns.length > 3) card.style.padding = 12
  })
}

export function referenceBlocks(raw: string) {
  return readPlan(raw, 'blocks')[0].blocks
}

export function buildReference(
  blocks: BlockSpec[], bands: ReferenceBand[], aspect: number, doc: DesignDoc, page: DesignPage, selection: string[],
) {
  const draft = buildCreation([{ name: '参考图', blocks }], 'blocks', doc, page, '', selection)
  // buildCreation 的预览与 insert 共享新建图层；着色后再次预演同一批命令，绝不修改原页。
  draft.pages[0].nodes.forEach((node, index) => styleBand(node, blocks[index], bands[index], aspect))
  applyCommand(doc, page.id, draft.command)
  return draft
}
