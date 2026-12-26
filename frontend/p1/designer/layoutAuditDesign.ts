import { isHexColor } from './appearance'
import { statePaint } from './buttonStates'
import { deviceStyle } from './canvasStyle'
import type { DesignNode, Device } from './model'

type ContrastKind = 'contrast' | 'hover-contrast' | 'selected-contrast'
type ContrastFinding = {
  [K in ContrastKind]: { kind: K; ink: string; paper: string; minimum: 3 | 4.5 }
}[ContrastKind]

export type DesignFinding =
  | ContrastFinding
  | { kind: 'irregular-gap'; gap: number; common: number }
  | { kind: 'small-text'; fontSize: number }
  | { kind: 'tight-lines'; lineHeight: number }
  | { kind: 'hierarchy'; heading: number; body: number }
  | { kind: 'consistency'; radius: number; common: number }

function hex(channels: number[]) {
  return '#' + channels.map((n) => n.toString(16).padStart(2, '0')).join('')
}

// 只解析画布可产生的实色；半透明、广色域等不能当作不透明的 sRGB。
function solid(value: string) {
  if (/^#[a-f\d]{3}$/i.test(value)) return value.toLowerCase().replace(/[a-f\d]/g, '$&$&')
  if (isHexColor(value)) return value.toLowerCase()
  const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(value)
  if (rgb) return hex(rgb.slice(1).map(Number))
}

// null 表示整组受合成或叠放影响；undefined 表示底色未知，但内层实色仍可独立判断。
export function backdrop(css: CSSStyleDeclaration, parent: string | null | undefined) {
  const effect = (value: string) => value && value !== 'none'
  if (parent === null || (css.opacity && Number(css.opacity) !== 1) ||
    (css.mixBlendMode && css.mixBlendMode !== 'normal') || effect(css.filter) || effect(css.maskImage) ||
    effect(css.backdropFilter) || css.position === 'absolute' || css.position === 'sticky') return null
  if (effect(css.backgroundImage) || css.boxShadow?.includes('inset')) return
  const color = css.backgroundColor
  if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') return parent
  return solid(color)
}

function channels(color: string) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
}

// WCAG 2.2 1.4.3：先将 sRGB 线性化，比较时不对比值取整。
function luminance(color: string) {
  const [r, g, b] = channels(color).map((n) => {
    const v = n / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

export function contrastRatio(ink: string, paper: string) {
  const a = luminance(ink) + 0.05
  const b = luminance(paper) + 0.05
  return Math.max(a, b) / Math.min(a, b)
}

export function contrastLabel(ratio: number) {
  return Math.floor(ratio * 100) / 100 + ':1'
}

// 在原色到黑、白的两条路径上找最小混入量。每次以最终写回的六位色值复核。
export function readableInk(ink: string, paper: string, minimum: number) {
  if (!isHexColor(ink) || !isHexColor(paper) || contrastRatio(ink, paper) >= minimum) return
  const rgb = channels(ink)
  let best = 256
  let color: string | undefined
  for (const end of [0, 255]) {
    const mix = (step: number) => hex(rgb.map((c) => Math.round(c + (end - c) * step / 255)))
    if (contrastRatio(mix(255), paper) < minimum) continue
    let low = 0
    let high = 255
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2)
      if (contrastRatio(mix(mid), paper) >= minimum) high = mid
      else low = mid
    }
    if (high < best) {
      best = high
      color = mix(high)
    }
  }
  return color
}

interface Target { id: string; label: string }
type Report = (target: Target, finding: DesignFinding, detail: string) => void
interface Sample { target: Target; value: number }

// 同组至少三个，且只有一个明显偏离。两种常用规格并存时不推断设计意图。
function outlier(group: Sample[]) {
  if (group.length < 3) return
  const counts = new Map<number, number>()
  for (const { value } of group) counts.set(value, (counts.get(value) ?? 0) + 1)
  const common = [...counts].find(([, count]) => count === group.length - 1)?.[0]
  if (common == null) return
  const item = group.find(({ value }) => value !== common)!
  if (Math.abs(item.value - common) >= 4) return { ...item, common }
}

// 每个直接父级单独比较。只保存实测值，不持有 DOM，也不把名称或原文放入调整指令。
export function designGroup(parent: HTMLElement, report: Report, device: Device = 'desktop') {
  let heading: { target: Target; index: number; size: number; weight: number; ink?: string } | undefined
  const buttons = new Map<string, Sample[]>()
  const sections = new Map<string, Sample[]>()
  const column = !parent.dataset.flow || parent.dataset.flow === 'column'
  let checked = 0

  function section(target: Target, node: DesignNode, css: CSSStyleDeclaration, gap: number) {
    const s = deviceStyle(node, device)
    if (s.gap !== gap || s.rowGap != null || s.columnGap != null || s.wrap || s.justify === 'space-between' ||
      s.rotation || s.freeLayout || s.columns || (s.position && s.position !== 'flow') ||
      node.tokenRefs?.some((ref) => ref.field === 'gap')) return
    const key = [css.flexDirection, css.padding, css.alignItems, css.backgroundColor,
      node.children.map((child) => child.kind).join(',')].join('|')
    const group = sections.get(key) ?? []
    group.push({ target, value: gap })
    sections.set(key, group)
  }

  function sample(
    target: Target, node: DesignNode, el: HTMLElement, css: CSSStyleDeclaration,
    text: CSSStyleDeclaration, paper: string | null | undefined, index: number, copy: HTMLElement,
  ) {
    if (paper === null || node.textRuns?.length || el.dataset.buttonState ||
      !['heading', 'text', 'button'].includes(node.kind)) return
    const size = parseFloat(text.fontSize)
    const weight = text.fontWeight === 'bold' ? 700 : Number(text.fontWeight) || 400
    const ink = solid(text.color)
    if (!(size > 0)) return
    // 按排版像素提示，不把画布缩放当作小字号，也不把经验值当作合规结论。
    if (node.kind === 'text' && size < 12)
      report(target, { kind: 'small-text', fontSize: size }, `正文 ${size} px，建议至少 12 px`)
    // 只对实际换行的正文提示阅读密度；单行标签和 normal 行高不作推断。
    if (node.kind === 'text' && text.lineHeight.endsWith('px')) {
      const px = parseFloat(text.lineHeight)
      const lineHeight = Number((px / size).toFixed(3))
      if (lineHeight >= 1 && lineHeight < 1.2 && copy.clientHeight > px * 1.5)
        report(target, { kind: 'tight-lines', lineHeight }, `多行正文行高为字号的 ${lineHeight} 倍，建议增至 1.5 倍`)
    }
    const minimum = size >= 24 || (size >= 14 * 96 / 72 && weight >= 700) ? 3 : 4.5
    function check(kind: ContrastKind, ink: string, paper: string) {
      checked++
      const ratio = contrastRatio(ink, paper)
      if (ratio < minimum) report(target, { kind, ink, paper, minimum },
        `文字 ${ink}，底色 ${paper}，对比度 ${contrastLabel(ratio)}，建议至少 ${minimum}:1`)
    }
    if (paper && ink) {
      check('contrast', ink, paper)
      if (node.kind === 'button') {
        const style = deviceStyle(node, device)
        // 复用作品的状态覆盖规则。只检查明确配置的状态，不把默认色重复计入。
        for (const state of ['hover', 'selected'] as const) {
          if (state === 'selected' && style.buttonMode !== 'toggle') continue
          const paint = statePaint(style, state)
          if (!paint.color && !paint.backgroundColor) continue
          check(state === 'hover' ? 'hover-contrast' : 'selected-contrast',
            paint.color ?? ink, paint.backgroundColor ?? paper)
        }
      }
    }
    // 顺排且相邻才视为标题与正文。跳过大号展示文字，以及同字号但已通过字重、颜色区分的标题。
    if (column && node.kind === 'heading') heading = { target, index, size, weight, ink }
    if (node.kind === 'text' && heading && index === heading.index + 1 && size <= 22 &&
      (heading.size <= size - 2 || (ink && heading.size <= size && heading.weight <= weight && heading.ink === ink))) {
      report(heading.target, { kind: 'hierarchy', heading: heading.size, body: size },
        `标题 ${heading.size} px，相邻正文 ${size} px`)
    }
    if (node.kind !== 'button' || !ink || !paper || !/^\d+(?:\.\d+)?px$/.test(css.borderRadius)) return
    const key = [ink, paper, size, weight, text.fontFamily, css.padding, css.border, css.boxShadow].join('|')
    const group = buttons.get(key) ?? []
    group.push({ target, value: parseFloat(css.borderRadius) })
    buttons.set(key, group)
  }

  function finish() {
    for (const group of buttons.values()) {
      const item = outlier(group)
      if (item) report(item.target, { kind: 'consistency', radius: item.value, common: item.common },
        `圆角 ${item.value} px，同组其余 ${group.length - 1} 个同款按钮均为 ${item.common} px`)
    }
    for (const group of sections.values()) {
      const item = outlier(group)
      if (item) report(item.target, { kind: 'irregular-gap', gap: item.value, common: item.common },
        `间距 ${item.value} px，同组其余 ${group.length - 1} 个同结构区块均为 ${item.common} px`)
    }
    return checked
  }
  return { sample, section, finish }
}
