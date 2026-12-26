import type { NodeStyle } from './model'

export type ReferenceLine = {
  role: 'heading' | 'text' | 'button'
  fontSize: number
  weight: NonNullable<NodeStyle['weight']>
  textAlign: NonNullable<NodeStyle['textAlign']>
  color?: string
  background?: string
}

export type LineBox = { left: number; right: number; height: number; color?: string }

export function ink(background: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(background.slice(i, i + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? '#000000' : '#ffffff'
}

export function defaultLine(first: boolean, single: boolean): ReferenceLine {
  return {
    role: first ? 'heading' : 'text', fontSize: first ? single ? 40 : 22 : 16,
    weight: first ? 700 : 400, textAlign: 'left',
  }
}

// 同列按相对字高区分眉题、主标题与正文；同高的短行不强行提升为标题。
// 左右边距以所在列为基准，字号则统一投影到设计稿宽度，避免窄列字号被放大。
export function inferLines(boxes: LineBox[], width: number, columnWidth: number): ReferenceLine[] {
  const largest = Math.max(...boxes.map((box) => box.height))
  const smallest = Math.min(...boxes.map((box) => box.height))
  return boxes.map(({ left, right, height, color }) => {
    const fontSize = Math.max(10, Math.min(128, Math.round(height * 1100 / width)))
    const heading = height >= largest * 0.85 && (height >= smallest * 1.3 || fontSize >= 24)
    const center = Math.abs(left - right) <= columnWidth * 0.08 && Math.min(left, right) > columnWidth * 0.04
    return {
      role: heading ? 'heading' : 'text', fontSize, weight: heading ? 700 : 400,
      textAlign: center ? 'center' : left > right + columnWidth * 0.08 ? 'right' : 'left',
      color,
    }
  })
}

export function transcriptLines(text: string) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean)
}
