import type { CSSProperties } from 'vue'
import { applyAppearance, gradientImage } from './appearanceStyle'
import { validUpload } from './media'
import type { DesignNode, DesignPage, Device, FlowStep, NodeKind, NodeStyle, Variable } from './model'

export interface CanvasProps {
  page: DesignPage
  selectedId: string | null
  multiple?: string[]
  preview: boolean
  device: Device
  assets: Record<string, string>
  variables?: Variable[]
  sources?: ReadonlyMap<string, DesignNode>
}

export interface CanvasContext {
  props: CanvasProps
  additional: ReadonlySet<string>
  editing: string | null
  select(id: string | null, extend?: boolean): void
  context(id: string, event: MouseEvent): void
  change(id: string, text: string): void
  navigate(id: string): void
  section(id: string): { domId: string; expanded: boolean } | undefined
  toggle(id: string): void
  run(steps: FlowStep[]): void
}

export const labels: Record<NodeKind, string> = {
  section: '容器',
  heading: '标题',
  text: '正文',
  button: '按钮',
  image: '图片',
  form: '表单',
  booking: '预约',
  divider: '分隔线',
  widget: '组件',
  instance: '关联实例',
}

export function deviceStyle(node: DesignNode, device: Device): NodeStyle {
  return device === 'desktop' || !node[device] ? node.style : { ...node.style, ...node[device] }
}

// 同一素材可同时用于上百个图层；仅缓存通过校验的上传资源，表或内容变更时重新检查。
const uploads = new WeakMap<CanvasProps['assets'], Map<string, string>>()
export function assetUrl(assets: CanvasProps['assets'], key?: string): string | undefined {
  if (!key || !/^[a-z0-9][a-z0-9_-]*$/i.test(key) || key in Object.prototype || !Object.hasOwn(assets, key)) return
  const raw = assets[key]
  if (/^upload-/i.test(key)) {
    const cache = uploads.get(assets)
    if (cache?.get(key) === raw) return raw
    if (!validUpload(key, raw)) return
    if (cache) cache.set(key, raw)
    else uploads.set(assets, new Map([[key, raw]]))
    return raw
  }
  if (typeof raw !== 'string' || !raw.trim()) return
  if (/^data:image\/(?:png|webp|gif|jpe?g|avif);base64,[a-z0-9+/]+=*$/i.test(raw)) return raw
  if (typeof location === 'undefined') return
  try {
    const url = new URL(raw, location.href)
    if (url.origin !== location.origin || !['http:', 'https:', 'blob:'].includes(url.protocol)) return
    if (!url.username && !url.password) return url.href
  } catch {
    // 无效地址按缺失素材展示，不能回退到文档里的原始字符串。
    return
  }
}

const px = (n?: number) => (Number.isFinite(n) ? n + 'px' : undefined)
const shadows = {
  none: 'none',
  sm: '0 1px 3px #171e2d1a, 0 2px 6px #171e2d0a',
  md: '0 4px 10px #171e2d12, 0 12px 28px #171e2d14',
}

export function nodeStyle(node: DesignNode, style: NodeStyle, src?: string): CSSProperties {
  const cover = node.kind === 'section' && src
  const button = node.kind === 'button'
  const fonts = {
    sans: 'Inter, system-ui, sans-serif',
    serif: 'Georgia, "Songti SC", serif',
    mono: 'ui-monospace, Consolas, monospace',
  }
  const css: CSSProperties = {
    width: Number.isFinite(style.width) ? style.width + '%' : undefined,
    minHeight: px(style.minHeight),
    maxWidth: style.maxWidth ? 'min(100%, ' + px(style.maxWidth) + ')' : undefined,
    flexGrow: style.grow,
    alignSelf: style.self,
    zIndex: style.zIndex,
    padding: px(style.padding),
    borderRadius: px(style.radius),
    borderWidth: px(style.borderWidth),
    borderStyle: style.borderWidth ? 'solid' : undefined,
    borderColor: style.borderColor,
    boxShadow: style.shadow && shadows[style.shadow],
    fontSize: px(style.fontSize),
    fontFamily: style.fontFamily && fonts[style.fontFamily],
    lineHeight: style.lineHeight,
    opacity: style.opacity == null ? undefined : style.opacity / 100,
    backdropFilter: style.blur ? 'blur(' + px(style.blur) + ')' : undefined,
    fontWeight: style.weight,
    textAlign: style.textAlign,
    color: style.color || (cover || button ? '#fff' : undefined),
    backgroundColor: style.background || (button || cover ? '#1d293d' : undefined),
  }
  // 统一输出简写，避免断点切换时清除单边样式误删其继承值。
  if ([style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].some(Number.isFinite)) {
    const vertical = style.padding ?? (button ? 12 : 0)
    const horizontal = style.padding ?? (button ? 22 : 0)
    css.padding = [
      style.paddingTop ?? vertical,
      style.paddingRight ?? horizontal,
      style.paddingBottom ?? vertical,
      style.paddingLeft ?? horizontal,
    ]
      .map(px)
      .join(' ')
  }
  if (style.position === 'absolute') {
    css.position = 'absolute'
    css.left = (style.x ?? 0) + '%'
    css.top = px(style.y ?? 0)
    const remaining = 100 - (style.x ?? 0) + '%'
    css.maxWidth = style.maxWidth ? 'min(' + remaining + ', ' + px(style.maxWidth) + ')' : remaining
  }
  applyAppearance(css, style, button, style.hover === 'dim' || node.motion?.transition?.effect === 'dim')
  if (style.gradientEnd) css.backgroundImage = gradientImage(style, css.backgroundColor)
  if (node.kind === 'form' || node.kind === 'section') {
    css.rowGap = px(style.rowGap ?? style.gap)
    css.columnGap = px(style.columnGap ?? style.gap)
  }
  if (node.kind === 'section') {
    if (style.columns) {
      css.display = 'grid'
      css.gridTemplateColumns = `repeat(${style.columns}, minmax(0, 1fr))`
    } else {
      css.flexDirection = style.direction ?? 'column'
      css.flexWrap = style.wrap ? 'wrap' : undefined
      css.justifyContent = style.justify
    }
    css.alignItems = style.align
    if (cover) {
      const shade = 'rgba(8, 13, 22, .59)'
      const safeUrl = cover.replace(/["\\]/g, '\\$&')
      const tint = css.backgroundImage
        ? css.backgroundImage.replace(/#[a-f\d]{6}/gi, '$&99')
        : `linear-gradient(${shade}, ${shade})`
      css.backgroundImage = `${tint}, url("${safeUrl}")`
    }
  }
  return css
}
