import { normalizeHeights, type ImageSlot, type ReferenceBand, type Vertical } from './referenceDesignLayout'
import { defaultLine, transcriptLines, type ReferenceLine } from './referenceDesignType'

export type Region = ReferenceBand & { texts: string[] }

// 一个间隔最多占一份可用空间，增列后仍为所有列留出可见宽度。
// 画布以 1100px 为基准，18% 折合 198px，未超过引擎的 200px 上限。
export const maxSpacing = 18
export function gapLimit(padding: number, count: number) {
  return count <= 1 ? 0 : Math.min(maxSpacing, Math.floor((100 - 2 * padding) / count))
}

export function regionsFrom(bands: ReferenceBand[]): Region[] {
  return bands.map((band) => {
    const padding = Math.min(maxSpacing, band.padding)
    const gap = Math.min(gapLimit(padding, band.columns.length), band.gap)
    return { ...band, padding, gap, texts: band.columns.map(() => '') }
  })
}

// 分区之间移动公共边界，最后一区改动上边界。始终保留相邻区的文字和至少 1% 高度。
export function heightLimit(regions: Region[], index: number) {
  const neighbor = regions[index + 1] ?? regions[index - 1]
  return neighbor ? regions[index].height + neighbor.height - 1 : regions[index].height
}

export function adjustHeight(regions: Region[], index: number, height: number) {
  const current = regions[index]
  if (!current || !Number.isInteger(height) || height < 1 || height > heightLimit(regions, index))
    throw Error('分区高度超出可调整范围')
  if (regions.length === 1 || current.height === height) return regions
  const neighbor = regions[index + 1] ? index + 1 : index - 1
  const next = regions.slice()
  next[index] = { ...current, height }
  next[neighbor] = { ...next[neighbor], height: next[neighbor].height + current.height - height }
  return next
}

// 原图标注和 OCR 共用同一投影。导入或增列后，旧间距不能挤掉全部列宽。
export function columnBounds({ padding, gap, columns }: ReferenceBand) {
  const inset = Math.min(49, padding)
  const spacing = Math.min(gap, (100 - 2 * inset) / columns.length)
  const available = 100 - 2 * inset - spacing * (columns.length - 1)
  const total = columns.reduce((sum, col) => sum + col.width, 0)
  let left = inset
  return columns.map((column) => {
    const width = available * column.width / total
    const bounds = { left, width }
    left += width + spacing
    return bounds
  })
}

export function lineAt(region: Region, col: number, index: number) {
  return region.columns[col].lines?.[index] ?? defaultLine(index === 0, region.columns.length === 1)
}

export function setLine(region: Region, col: number, index: number, line: ReferenceLine): Region {
  const columns = region.columns.slice()
  const lines = columns[col].lines?.slice() ?? []
  lines[index] = line
  columns[col] = { ...columns[col], lines }
  return { ...region, columns }
}

export function transcribe(region: Region, col: number, text: string): Region {
  const texts = region.texts.slice()
  const before = transcriptLines(texts[col])
  const after = transcriptLines(text)
  texts[col] = text
  const columns = region.columns.slice()
  const previous = columns[col].lines
  // 新增、删除整行时，末尾未改动的行携带其样式一起移动。逐字修改保留本行样式。
  if (before.length && before.length !== after.length) {
    const lines = previous?.slice()
    let tail = 0
    while (tail < Math.min(before.length, after.length) && before.at(-tail - 1) === after.at(-tail - 1)) tail++
    if (before.length > after.length) lines?.splice(after.length - tail, before.length - after.length)
    else if (tail) lines?.splice(before.length - tail, 0,
      ...Array.from({ length: after.length - before.length }, () => defaultLine(false, columns.length === 1)))
    const delta = after.length - before.length
    const images = columns[col].images?.map(slot => ({
      ...slot, after: slot.after > before.length - tail ? slot.after + delta : Math.min(slot.after, after.length - tail),
    }))
    columns[col] = { ...columns[col], lines, ...(images && { images }) }
  }
  return { ...region, texts, columns }
}

function combine(parts: { region: Region; col: number }[]) {
  const texts: string[] = []
  const lines: ReferenceLine[] = []
  const images: ImageSlot[] = []
  for (const { region, col } of parts) {
    const text = region.texts[col] ?? ''
    const values = transcriptLines(text)
    for (const slot of region.columns[col]?.images ?? [])
      images.push({ ...slot, after: lines.length + Math.min(slot.after, values.length) })
    if (!values.length) continue
    texts.push(text)
    values.forEach((_, i) => lines.push(lineAt(region, col, i)))
  }
  return { text: texts.join('\n'), lines, ...(images.length && { images }) }
}

// 缩列时，原有文案按阅读顺序并入最后一列；不删除用户尚未应用的文字。
export function resizeRegion(region: Region, count: number): Region {
  if (!Number.isInteger(count) || count < 1 || count > 6) throw Error('分栏数应为 1 至 6')
  if (count === region.columns.length) return region
  const average = Math.round(region.columns.reduce((sum, column) => sum + column.width, 0) / region.columns.length)
  const columns = Array.from({ length: count }, (_, i) => ({
    ...region.columns[i],
    width: region.columns[i]?.width ?? average,
    background: region.columns[i]?.background ?? region.background,
  }))
  const texts = columns.map((_, i) => region.texts[i] ?? '')
  if (count < region.columns.length) {
    const last = count - 1
    const joined = combine(region.columns.slice(last).map((_, i) => ({ region, col: last + i })))
    texts[last] = joined.text
    columns[last].lines = joined.lines
    if (joined.images) columns[last].images = joined.images
  }
  const gap = Math.min(gapLimit(region.padding, count), region.columns.length === 1 ? 2 : region.gap)
  return { ...region, columns, texts, gap }
}

export function splitRegion(regions: Region[], index: number, upperHeight?: number) {
  const current = regions[index]
  if (!current || current.height < 2 || regions.length >= 8) throw Error('分区过小或已达 8 个分区')
  const height = upperHeight ?? Math.floor(current.height / 2)
  if (!Number.isInteger(height) || height < 1 || height >= current.height) throw Error('拆分位置超出分区')
  const next = regions.slice()
  // 未指定切点时沿用旧的空白下区。指定时按各列图文顺序切分，行样式随原文移动。
  function part(upper: boolean): Region {
    const texts: string[] = []
    const columns = current.columns.map((column, col) => {
      const { lines, images, ...base } = column
      const raw = current.texts[col].split('\n')
      const indices = raw.flatMap((line, i) => line.trim() ? [i] : [])
      const slots = images ?? []
      const total = indices.length + slots.length
      const cut = upperHeight === undefined ? total : Math.round(total * height / current.height)
      const above = slots.filter((slot, i) => Math.min(slot.after, indices.length) + i < cut).length
      const boundary = cut - above
      const selected = upper ? slots.slice(0, above) : slots.slice(above).map(slot => ({
        ...slot, after: slot.after - boundary,
      }))
      const split = indices[boundary] ?? raw.length
      texts.push((upper ? raw.slice(0, split) : raw.slice(split)).join('\n'))
      // 下区的首行可能原本是正文。没有显式样式时也沿用原行的默认层级。
      const styles = upper
        ? boundary === indices.length ? lines : lines?.slice(0, boundary)
        : indices.slice(boundary).map((_, i) => lineAt(current, col, boundary + i))
      return { ...base, ...(styles?.length && { lines: styles }), ...(selected.length && { images: selected }) }
    })
    return { ...current, height: upper ? height : current.height - height, columns, texts }
  }
  next.splice(index, 1, part(true), part(false))
  return next
}

export function mergeRegion(regions: Region[], index: number) {
  const current = regions[index]
  const below = regions[index + 1]
  if (!current || !below) throw Error('没有可合并的下方分区')
  const base = current.columns.length >= below.columns.length ? current : below
  const texts: string[] = []
  const columns = base.columns.map((column, col) => {
    if (!below.texts[col]?.trim() && !below.columns[col]?.images?.length) {
      texts.push(current.texts[col] ?? '')
      return { ...(current.columns[col] ?? column), width: column.width }
    }
    const joined = combine([{ region: current, col }, { region: below, col }])
    texts.push(joined.text)
    return { ...column, lines: joined.lines, ...(joined.images && { images: joined.images }) }
  })
  const next = regions.slice()
  next.splice(index, 2, { ...base, height: current.height + below.height, columns, texts })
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
    { height: 40, columns: [{ text: '城市漫步\n夏日摄影展', lines: [
      { role: 'heading', fontSize: 42, weight: 700, textAlign: 'center' }, { role: 'text', textAlign: 'center' },
    ] }] },
    { height: 60, padding: 4, gap: 2, columns: [{ width: 60, text: '街景' }, { width: 40, text: '建筑' }] },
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

function spacing(value: unknown, fallback: number) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > maxSpacing)
    throw Error('边距与列距应为 0 至 18 的整数百分比')
  return value
}

function readLine(value: unknown, first: boolean, single: boolean): ReferenceLine {
  record(value, ['role', 'fontSize', 'weight', 'textAlign', 'color', 'background'])
  const role = value.role === undefined ? defaultLine(first, single).role : value.role
  if (role !== 'heading' && role !== 'text' && role !== 'button') throw Error('文字类型应为 heading、text 或 button')
  const line = defaultLine(role === 'heading', single)
  line.role = role
  const { fontSize, weight, textAlign, color, background: fill } = value
  if (fontSize !== undefined) {
    if (typeof fontSize !== 'number' || !Number.isInteger(fontSize) || fontSize < 10 || fontSize > 128)
      throw Error('字号应为 10 至 128 的整数')
    line.fontSize = fontSize
  }
  if (weight !== undefined) {
    if (weight !== 400 && weight !== 500 && weight !== 600 && weight !== 700) throw Error('不支持此字重')
    line.weight = weight
  }
  if (textAlign !== undefined) {
    if (textAlign !== 'left' && textAlign !== 'center' && textAlign !== 'right') throw Error('文字对齐方式无效')
    line.textAlign = textAlign
  }
  if (color !== undefined) line.color = background(color, '')
  if (fill !== undefined) {
    if (role !== 'button') throw Error('仅按钮行可设置底色')
    line.background = background(fill, '')
  }
  return line
}

/** 视觉结构只提供布局、纯文字和受限的逐行样式，不能指定图层 ID、动作或素材。 */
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
    record(item, ['height', 'background', 'columns', 'padding', 'gap'])
    fields += Object.keys(item).length
    if (!Array.isArray(item.columns) || item.columns.length < 1 || item.columns.length > 6)
      throw Error('每个分区应有 1 至 6 列')
    const base = bands[Math.min(index, bands.length - 1)]
    const fill = background(item.background, base.background)
    const count = item.columns.length
    const padding = spacing(item.padding, Math.min(base.padding, maxSpacing))
    const limit = gapLimit(padding, count)
    const gap = spacing(item.gap, Math.min(base.gap, limit))
    if (gap > limit) throw Error('当前分栏的列距不能超过 ' + limit + '%')
    const texts: string[] = []
    const columns = item.columns.map((col: unknown, j) => {
      record(col, ['text', 'width', 'background', 'lines', 'justify'])
      fields += Object.keys(col).length
      if (typeof col.text !== 'string') throw Error('每列必须含 text 纯文字')
      texts.push(col.text.replace(/\r\n?/g, '\n'))
      let justify: Vertical | undefined
      if (col.justify !== undefined) {
        if (col.justify !== 'start' && col.justify !== 'center' && col.justify !== 'end') throw Error('列内纵向位置无效')
        justify = col.justify
      }
      let lines: ReferenceLine[] | undefined
      if (col.lines !== undefined) {
        if (!Array.isArray(col.lines) || col.lines.length !== transcriptLines(texts[j]).length || col.lines.length > 16)
          throw Error('lines 应与每列非空文字行一一对应，最多 16 行')
        lines = col.lines.map((line: unknown, i) => {
          const style = readLine(line, !i, count === 1)
          fields += Object.keys(line as object).length
          return style
        })
      }
      return {
        ...(justify && { justify }),
        ...(lines && { lines }),
        width: ratio(col.width),
        background: background(col.background, item.background === undefined ? base.columns[j]?.background ?? fill : fill),
      }
    })
    return { ...base, padding, gap, background: fill, height: ratio(item.height), columns, texts }
  })
  // 只对通过白名单的结构统计键，防止重复键被 JSON.parse 静默覆盖。
  if (source.replace(/"(?:[^"\\]|\\.)*"/g, '').split(':').length !== fields + 1)
    throw Error('视觉结构有重复字段')
  validateTranscripts(regions)
  return normalizeHeights(regions)
}
