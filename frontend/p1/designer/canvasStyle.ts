import type { CSSProperties } from 'vue'
import { applyAppearance, gradientImage, overlayImage } from './appearanceStyle'
import { DesignSources, projectStyles } from './designSystem'
import { validUpload } from './media'
import { shapeClip } from './shape'
import { gridTrackKeys } from './model'
import { fonts } from './richText'
import type { DesignNode, DesignPage, Device, FlowStep, NodeKind, NodeStyle, Variable } from './model'

export interface CanvasProps {
  page: DesignPage
  selectedId: string | null
  multiple?: string[]
  preview: boolean
  device: Device
  stackAt?: number
  assets: Record<string, string>
  variables?: Variable[]
  sources?: ReadonlyMap<string, DesignNode>
}

export interface CanvasContext {
  props: CanvasProps
  additional: ReadonlySet<string>
  primary: ReadonlySet<string>
  editing: string | null
  select(id: string | null, extend?: boolean): void
  context(id: string, event: MouseEvent): void
  change(id: string, text: string, runs?: DesignNode['textRuns']): void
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

// 子层在自己的渲染作用域解析。令牌先覆盖基础值，设备覆盖再生效，校验规则与交付一致。
export function boundStyle(node: DesignNode, device: Device, sources: CanvasProps['sources'], previous?: NodeStyle) {
  if (!(sources instanceof DesignSources)) return deviceStyle(node, device)
  const local = node.children.length ? { ...node, children: [] } : node
  const next = deviceStyle(projectStyles([local], sources.tokens)[0], device)
  // 资源表换版并不意味着当前图层的有效样式改变。嵌套样式数组仍按不可变引用比较。
  if (!previous || previous === next) return next
  const keys = Object.keys(next) as (keyof NodeStyle)[]
  return keys.length === Object.keys(previous).length && keys.every((key) => next[key] === previous[key])
    ? previous : next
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

// 自由坐标、跨度只属于直接父子关系。实例的内层画布没有父布局，不能再定位一次。
export interface ParentLayout {
  freeLayout?: boolean
  columns?: number
  direction?: NodeStyle['direction']
  index?: number
}

// 实例外壳只取参与父布局的属性；组件内层仍保留自己的自由布局开关。
export function instancePlacement(
  outer: NodeStyle, instance: DesignNode, source: DesignNode | undefined, device: Device,
): NodeStyle {
  const local = deviceStyle(instance, device)
  const inherited = source && deviceStyle(source, device)
  return {
    ...outer,
    freeX: local.freeX ?? inherited?.freeX,
    freeY: local.freeY ?? inherited?.freeY,
    columnSpan: local.columnSpan ?? inherited?.columnSpan,
    rowSpan: local.rowSpan ?? inherited?.rowSpan,
  }
}

// 未摆放的同级给出错开的起点，切换模式不写子树，也不覆盖锁定项或其他断点。
export function freeOffset(index: number) {
  return Math.min(3200, index * 64)
}

export const fixedSize = { widthPx: 240, heightPx: 120 } as const

// 只对显式尺寸模式接管对应轴。默认保留旧稿的百分比、最小高度和组件固有尺寸。
function sizeItem(css: CSSProperties, style: NodeStyle, parent?: ParentLayout) {
  const absolute = parent?.freeLayout || style.position === 'absolute'
  const row = !absolute && !parent?.columns && parent?.direction === 'row'
  const column = !absolute && !parent?.columns && !row
  if (!absolute) {
    css.marginTop = px(style.marginTop)
    css.marginRight = px(style.marginRight)
    css.marginBottom = px(style.marginBottom)
    css.marginLeft = px(style.marginLeft)
    const space = (style.marginLeft ?? 0) + (style.marginRight ?? 0)
    if (space) {
      const room = `max(0px, 100% - ${space}px)`
      css.maxWidth = style.maxWidth ? `min(${room}, ${style.maxWidth}px)` : room
    }
    if (style.position === 'sticky') {
      css.position = 'sticky'
      css.top = px(style.stickyTop ?? 0)
      css.zIndex ??= 1
      // 横排或网格默认拉伸到整行高时，吸顶项没有可滚动的距离。
      if (!column && (!style.self || style.self === 'auto')) css.alignSelf = 'start'
    }
  }
  const w = style.widthMode
  const h = style.heightMode
  if (w === 'fixed') {
    css.width = px(style.widthPx ?? fixedSize.widthPx)
    css.minWidth = '0px'
  } else if (w === 'hug') css.width = 'fit-content'
  else if (w === 'fill') {
    css.width = row || column ? 'auto' : '100%'
    if (column) css.alignSelf = 'stretch'
  }
  if (h === 'fixed' || h === 'hug') {
    css.height = h === 'fixed' ? px(style.heightPx ?? fixedSize.heightPx) : 'fit-content'
    css.minHeight = '0px'
  } else if (h === 'fill') {
    if (absolute) css.height = `max(0px, 100% - ${css.top})`
    else if (!column) css.alignSelf = 'stretch'
    css.minHeight ??= '0px'
  }
  // 主轴填充按剩余空间分配，交叉轴填充由拉伸处理。网格与绝对定位均不参与分配。
  const main = row ? w : column ? h : undefined
  if (main === 'fill') {
    css.flexBasis = '0%'
    css.flexGrow = style.grow || 1
    css.flexShrink = 1
  } else if (main === 'fixed' || main === 'hug') {
    css.flexGrow = 0
    css.flexShrink = main === 'fixed' ? 0 : 1
  }
}

export function nodeStyle(
  node: DesignNode, style: NodeStyle, src?: string, parent?: ParentLayout,
): CSSProperties {
  const cover = node.kind === 'section' && src
  const button = node.kind === 'button'
  const css: CSSProperties = {
    // 独立旋转不覆盖悬停 transform 和动效 translate / scale；零角不创建层叠上下文。
    rotate: style.rotation ? style.rotation + 'deg' : undefined,
    transformOrigin: style.rotation ? (style.originX ?? 50) + '% ' + (style.originY ?? 50) + '%' : undefined,
    aspectRatio: style.aspectRatio && (!style.heightMode || style.heightMode === 'auto')
      ? String(style.aspectRatio) : undefined,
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
  if (parent?.freeLayout) {
    css.position = 'absolute'
    // 小断点仍保留可选取的边缘；不把收窄后的坐标回写到大断点。
    const x = px(style.freeX ?? 0)
    css.left = `min(${x}, max(0px, 100% - 32px))`
    css.top = px(style.freeY ?? freeOffset(parent.index ?? 0))
    const remaining = `max(min(32px, 100%), 100% - ${x})`
    css.maxWidth = style.maxWidth ? `min(${remaining}, ${px(style.maxWidth)})` : remaining
  } else if (style.position === 'absolute') {
    css.position = 'absolute'
    css.left = (style.x ?? 0) + '%'
    css.top = px(style.y ?? 0)
    const remaining = 100 - (style.x ?? 0) + '%'
    css.maxWidth = style.maxWidth ? 'min(' + remaining + ', ' + px(style.maxWidth) + ')' : remaining
  } else if (parent?.columns) {
    if (style.columnSpan) css.gridColumn = 'span ' + Math.min(parent.columns, style.columnSpan)
    if (style.rowSpan) css.gridRow = 'span ' + style.rowSpan
  }
  sizeItem(css, style, parent)
  // 形状只裁切图片和空区块；加入内容后不能遮住可聚焦的子层。
  if ((node.kind === 'image' || (node.kind === 'section' && !node.children.length)) && style.shapeMask)
    css.clipPath = shapeClip(style)
  if (node.kind === 'image' && (style.imageZoom ?? 100) > 100) css.overflow = 'clip'
  applyAppearance(css, style, button, style.hover === 'dim' || node.motion?.transition?.effect === 'dim')
  if (style.gradientEnd) css.backgroundImage = gradientImage(style, css.backgroundColor, !!cover)
  if (node.kind === 'form' || node.kind === 'section') {
    css.rowGap = px(style.rowGap ?? style.gap)
    css.columnGap = px(style.columnGap ?? style.gap)
  }
  if (node.kind === 'section') {
    if (style.freeLayout) {
      css.display = 'block'
      // 绝对定位的子层不撑高容器；无显式高度时给新容器留出可操作的画布。
      css.minHeight ??= px(Math.max(240, freeOffset(node.children.length)))
    } else if (style.columns) {
      css.display = 'grid'
      const tracks = gridTrackKeys.slice(0, style.columns).map((key) => style[key] ?? 1)
      css.gridTemplateColumns = tracks.every((value) => value === 1)
        ? `repeat(${style.columns}, minmax(0, 1fr))`
        : tracks.map((value) => `minmax(0, ${value}fr)`).join(' ')
    } else {
      css.flexDirection = style.direction ?? 'column'
      css.flexWrap = style.wrap ? 'wrap' : undefined
      css.justifyContent = style.justify
    }
    css.alignItems = style.align
    if (cover) {
      const shade = 'rgba(8, 13, 22, .59)'
      const safeUrl = cover.replace(/["\\]/g, '\\$&')
      const tint = css.backgroundImage ?? `linear-gradient(${shade}, ${shade})`
      css.backgroundImage = `${tint}, url("${safeUrl}")`
    }
  }
  const top = overlayImage(style)
  if (top) css.backgroundImage = css.backgroundImage ? top + ', ' + css.backgroundImage : top
  return css
}
