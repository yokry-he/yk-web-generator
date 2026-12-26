import { buildCreation } from './creationLayers'
import { planRequest, readPlan, type BlockSpec } from './creationPlan'
import { applyCommand, makeNode } from './engine'
import { gridTrackKeys, type DesignDoc, type DesignNode, type DesignPage } from './model'
import type { ReferenceBand, ReferenceLayout } from './referenceDesignLayout'
import { lineAt, validateTranscripts, type Region } from './referenceDesignRegions'
import { ink, transcriptLines } from './referenceDesignType'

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

function paint(node: DesignNode, background: string) {
  node.style.background = background
  for (const child of node.children) {
    if (child.kind === 'heading' || child.kind === 'text') child.style.color = ink(background)
  }
}

function textLayers(region: Region, col: number) {
  const fill = region.columns[col].background
  const layers = transcriptLines(region.texts[col]).map((line, i) => {
    const { role, fontSize, weight, textAlign, color, background } = lineAt(region, col, i)
    const layer = makeNode(role)
    layer.text = line
    if (role === 'button') {
      // 参考图不能证明交互目标，连预设的占位链接也不带入项目。
      delete layer.href
      layer.style.self = textAlign === 'center' ? 'center' : textAlign === 'right' ? 'end' : 'start'
      layer.style.background = background ?? ink(fill)
    }
    Object.assign(layer.style, {
      fontSize, weight, textAlign, color: color ?? ink(layer.style.background ?? fill),
      lineHeight: role === 'heading' ? 1.2 : role === 'button' ? 1.4 : 1.6,
    })
    const mobileSize = Math.min(fontSize, region.columns.length === 1 ? 28 : 22)
    if (mobileSize !== fontSize) layer.mobile = { fontSize: mobileSize }
    return layer
  })
  // 逆序插入，同一位置的多个图片仍保持原阅读顺序。取消默认示例素材，等待用户替换。
  for (const slot of [...(region.columns[col].images ?? [])].reverse()) {
    const image = makeNode('image')
    delete image.asset
    image.text = '待替换配图'
    image.style = { width: 100, heightMode: 'fixed', heightPx: slot.height, minHeight: 0, imageFit: 'cover' }
    image.mobile = { heightPx: Math.min(200, slot.height) }
    layers.splice(slot.after, 0, image)
  }
  return layers
}

function styleBand(node: DesignNode, block: BlockSpec, band: ReferenceBand, fullHeight: number, region?: Region) {
  const { columns, padding, gap } = band
  const hero = block.kind === 'hero'
  const height = Math.round(fullHeight * band.height / 100)
  node.style.padding = Math.min(80, Math.max(16, padding * 11))
  node.style.minHeight = height
  if (region || hero || block.kind === 'features') {
    node.style.padding = Math.min(200, padding * 11)
    // 横向留白不应撑高窄横幅，纵向只需保留安全间距。
    const vertical = Math.min(node.style.padding, 32, Math.round(height * 0.12))
    node.style.paddingTop = node.style.paddingBottom = vertical
    node.mobile = { ...node.mobile, padding: Math.min(18, node.style.padding) }
    node.tablet = { ...node.tablet, padding: Math.min(40, node.style.padding) }
  }
  if (region) {
    const lines = region.texts.flatMap((text, col) => transcriptLines(text)
      .map((value, i) => ({ value, role: lineAt(region, col, i).role })))
    const title = lines.find(({ role }) => role === 'heading') ?? lines[0]
    node.text = title ? [...title.value].slice(0, 32).join('') : region.columns.some(col => col.images?.length) ? '配图区' : '空白分区'
  }
  if (hero) {
    node.style.justify = columns[0].justify ?? 'center'
    delete node.style.backgroundImage
    node.mobile = { ...node.mobile, minHeight: Math.min(280, height) }
    // 参考图无法推断站内链接，不沿用首屏预设自动添加的跳转。
    node.children = node.children.filter((child) => child.kind !== 'button')
    if (!region) node.text = block.title
  }
  if (hero || block.kind === 'features' || block.kind === 'pricing')
    paint(node, hero ? columns[0].background : band.background)
  if (region && hero) {
    node.style.align = 'stretch'
    node.children = textLayers(region, 0)
  }

  const grid = node.children.find((child) => child.kind === 'section' && child.style.columns)
  if (!grid || grid.children.length !== columns.length) return
  // 无外边距、无沟槽的拼色布局应贴合分界，保留卡片自身的文字安全边距。
  const flush = padding === 0 && gap === 0 && columns.length > 1
  if (region) {
    node.children = [grid]
    grid.text = '分栏'
    grid.style.grow = 1
  }
  grid.style.columns = columns.length
  grid.style.gap = Math.min(200, gap * 11)
  grid.mobile = { ...grid.mobile, gap: Math.min(12, grid.style.gap) }
  grid.tablet = { columns: Math.min(2, columns.length), track1: 1, track2: 1, gap: Math.min(24, grid.style.gap) }
  grid.children.forEach((card, i) => {
    paint(card, columns[i].background)
    card.style.justify = columns[i].justify ?? 'start'
    if (region) {
      card.text = '第 ' + (i + 1) + ' 列'
      card.children = textLayers(region, i)
    }
    grid.style[gridTrackKeys[i]] = columns[i].width
    if (flush) card.style.radius = 0
    if (columns.length > 3) card.style.padding = 12
  })
}

export function referenceBlocks(raw: string) {
  return readPlan(raw, 'blocks')[0].blocks
}

export function buildReference(
  blocks: BlockSpec[], bands: ReferenceBand[], aspect: number, doc: DesignDoc, page: DesignPage, selection: string[],
  regions?: Region[],
) {
  if (regions) validateTranscripts(regions)
  const draft = buildCreation([{ name: '参考图', blocks }], 'blocks', doc, page, '', selection)
  // 长截图按最高分区统一缩放，避免横幅和网格各自截断后丢失校正比例。
  // 仅约束最小高度，正文换行仍可撑开区块。
  const tallest = Math.max(...bands.map((band) => band.height))
  const fullHeight = Math.min(1100 * aspect, 800 * 100 / tallest)
  // buildCreation 的预览与 insert 共享新建图层；着色后再次预演同一批命令，绝不修改原页。
  draft.pages[0].nodes.forEach((node, index) => styleBand(node, blocks[index], bands[index], fullHeight, regions?.[index]))
  applyCommand(doc, page.id, draft.command)
  return draft
}
