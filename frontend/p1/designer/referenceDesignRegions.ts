import type { ReferenceBand } from './referenceDesignLayout'

export type Region = ReferenceBand & { texts: string[] }

export function regionsFrom(bands: ReferenceBand[]): Region[] {
  return bands.map((band) => ({ ...band, texts: band.columns.map(() => '') }))
}

function joinText(parts: string[]) {
  return parts.filter((part) => part.trim()).join('\n')
}

// 缩列时，原有文案按阅读顺序并入最后一列；不删除用户尚未应用的文字。
export function resizeRegion(region: Region, count: number): Region {
  if (!Number.isInteger(count) || count < 1 || count > 6) throw Error('分栏数应为 1 至 6')
  if (count === region.columns.length) return region
  const columns = Array.from({ length: count }, (_, i) => ({
    width: Math.round(100 / count),
    background: region.columns[i]?.background ?? region.background,
  }))
  const texts = columns.map((_, i) => i === count - 1 ? joinText(region.texts.slice(i)) : region.texts[i] ?? '')
  return { ...region, columns, texts, gap: count > 1 ? region.gap || 2 : 0 }
}

export function splitRegion(regions: Region[], index: number) {
  const current = regions[index]
  if (!current || current.height < 2 || regions.length >= 8) throw Error('分区过小或已达 8 个分区')
  const height = Math.floor(current.height / 2)
  const next = regions.slice()
  next.splice(index, 1, { ...current, height },
    { ...current, height: current.height - height, texts: current.texts.map(() => '') })
  return next
}

export function mergeRegion(regions: Region[], index: number) {
  const current = regions[index]
  const below = regions[index + 1]
  if (!current || !below) throw Error('没有可合并的下方分区')
  const count = Math.max(current.columns.length, below.columns.length)
  const base = resizeRegion(current, count)
  const texts = base.texts.map((value, i) => joinText([value, below.texts[i] ?? '']))
  const next = regions.slice()
  next.splice(index, 2, { ...base, height: current.height + below.height, texts })
  return next
}

export function validateTranscripts(regions: Region[]) {
  let length = 0
  regions.forEach((region, i) => region.texts.forEach((text, j) => {
    const label = '分区 ' + (i + 1) + ' 第 ' + (j + 1) + ' 列'
    length += text.length
    if (text.length > 2000 || text.split('\n').length > 16)
      throw Error(label + ' 最多 16 行、2000 字符')
    if (/[<>{}\u0000-\u0009\u000b-\u001f\u007f-\u009f\ud800-\udfff]|(?:https?:\/\/|javascript:|data:|blob:|file:)/iu.test(text))
      throw Error(label + ' 仅支持纯文字，不包含标签、变量或链接')
  }))
  if (length > 24000) throw Error('转录文字合计不能超过 24000 字符')
}

export const visionExample = JSON.stringify({
  regions: [
    { height: 40, columns: [{ text: '城市漫步\n夏日摄影展' }] },
    { height: 60, columns: [{ width: 60, text: '街景' }, { width: 40, text: '建筑' }] },
  ],
})

function record(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))) throw Error('视觉结构格式不符或包含未知字段')
}

function ratio(value: unknown) {
  if (value === undefined) return 1
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100)
    throw Error('高度和列宽权重应为 1 至 100 的整数')
  return value
}

function background(value: unknown, fallback: string) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw Error('背景色应为六位十六进制色值')
  return value
}

/** 视觉模型只提供布局与纯文字，不能指定图层 ID、动作、素材或任意样式。 */
export function readVision(raw: string, bands: ReferenceBand[]): Region[] {
  if (raw.length > 48000) throw Error('视觉结构最多 48000 字符')
  const source = /^\s*```json\s*\n([\s\S]*?)\n```\s*$/i.exec(raw)?.[1] ?? raw
  let result: unknown
  try {
    result = JSON.parse(source)
  } catch {
    throw Error('请粘贴完整的视觉结构 JSON')
  }
  record(result, ['regions'])
  if (!Array.isArray(result.regions) || !result.regions.length || result.regions.length > 8)
    throw Error('视觉结构应有 1 至 8 个分区')
  let fields = 1
  const regions = result.regions.map((item: unknown, index) => {
    record(item, ['height', 'background', 'columns'])
    fields += Object.keys(item).length
    if (!Array.isArray(item.columns) || item.columns.length < 1 || item.columns.length > 6)
      throw Error('每个分区应有 1 至 6 列')
    const base = bands[Math.min(index, bands.length - 1)]
    const fill = background(item.background, base.background)
    const texts: string[] = []
    const columns = item.columns.map((col: unknown, j) => {
      record(col, ['text', 'width', 'background'])
      fields += Object.keys(col).length
      if (typeof col.text !== 'string') throw Error('每列必须含 text 纯文字')
      texts.push(col.text.replace(/\r\n?/g, '\n'))
      return {
        width: ratio(col.width),
        background: background(col.background, item.background === undefined ? base.columns[j]?.background ?? fill : fill),
      }
    })
    return { ...base, background: fill, height: ratio(item.height), columns, texts }
  })
  // 只对通过白名单的扁平结构统计键，防止重复键被 JSON.parse 静默覆盖。
  if (source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length !== fields + 1)
    throw Error('视觉结构有重复字段')
  validateTranscripts(regions)
  const total = regions.reduce((sum, region) => sum + region.height, 0)
  return regions.map((region) => ({ ...region, height: Math.max(1, Math.round(region.height * 100 / total)) }))
}
