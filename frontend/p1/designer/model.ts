// 平板与手机分别继承桌面值；坐标 x、宽度、不透明度以百分比计，y 使用逻辑像素。
export type Device = 'desktop' | 'tablet' | 'mobile'
export type NodeKind =
  | 'section'
  | 'heading'
  | 'text'
  | 'image'
  | 'button'
  | 'form'
  | 'booking'
  | 'divider'
  | 'widget'
  | 'instance'
// 按钮点击、表单验证成功后，按序读取该页即时状态。仅允许声明式动作。
export interface FlowStep {
  action: 'show' | 'hide' | 'toggle' | 'scroll' | 'navigate' | 'notice' | 'refresh'
  target: string
  condition?: { sectionId: string; state: 'visible' | 'hidden' }
}
export type WidgetKind = 'tabs' | 'accordion' | 'carousel' | 'chart' | 'table'
export interface WidgetConfig {
  kind: WidgetKind
  items: { label: string; value: string; asset?: string }[]
  // 只持久化展示列和投影结果，不保存原始数据文件及未选择的字段。
  dataset?: { label: string; value: string; pageSize: number; searchable: boolean; sortable: boolean; feed?: string }
}
export interface MediaItem {
  id: string
  name: string
  src: string
  favorite: boolean
}
export interface FormField {
  id: string
  label: string
  kind: 'text' | 'email' | 'textarea'
  required: boolean
}
export interface FormConfig {
  fields: FormField[]
  submit: string
  success: string
  // 记录集按图层 ID 隔离，改展示名或调整字段顺序不会改变归属。
  records?: {
    name: string
    access: 'staff' | 'owner'
    workflow: 'receipt' | 'review'
  }
}
export interface Variable {
  key: string
  value: string
}
export interface InstanceText {
  id: string // 源组件内部图层 ID，不按排序或标题匹配
  text: string
}
export type StyleToken = { id: string; name: string } & (
  | { kind: 'color' | 'fontFamily'; value: string }
  | { kind: 'spacing' | 'margin' | 'fontSize' | 'weight' | 'lineHeight' | 'radius'; value: number }
)
export interface StyleTheme {
  name: string
  values: { tokenId: string; value: string | number }[]
}
export type TokenField =
  | 'color' | 'background' | 'borderColor' | 'padding' | 'gap'
  | 'marginTop' | 'marginRight' | 'marginBottom' | 'marginLeft'
  | 'radius' | 'radiusTopLeft' | 'radiusTopRight' | 'radiusBottomLeft' | 'radiusBottomRight'
  | 'fontSize' | 'weight' | 'lineHeight' | 'fontFamily'
export interface TokenRef {
  field: TokenField
  tokenId: string
}
export interface ComponentProp {
  id: string
  name: string
  kind: 'text' | 'visible'
  targetId: string
}
export interface PropValue {
  id: string
  value: string | boolean
}
export interface ShadowLayer {
  x: number
  y: number
  blur: number
  spread: number
  color: string
  opacity: number
  inset: boolean
}
export type BorderLine = 'solid' | 'dashed' | 'dotted' | 'double'
export interface GradientStop {
  color: string
  position: number
}

export interface AdvancedAppearance {
  // 独立于基础渐变的顶层填充；空颜色显式关闭继承的叠加。
  overlayColor?: string
  overlayEnd?: string
  overlayEndOpacity?: number
  overlayX?: number
  overlayY?: number
  overlayEndX?: number
  overlayEndY?: number
  overlayOpacity?: number
  overlayAngle?: number
  overlayType?: 'linear' | 'radial' | 'solid' | 'mesh'
  borderTopWidth?: number
  borderRightWidth?: number
  borderBottomWidth?: number
  borderLeftWidth?: number
  borderTopColor?: string
  borderRightColor?: string
  borderBottomColor?: string
  borderLeftColor?: string
  borderTopStyle?: BorderLine
  borderRightStyle?: BorderLine
  borderBottomStyle?: BorderLine
  borderLeftStyle?: BorderLine
  radiusTopLeft?: number
  radiusTopRight?: number
  radiusBottomLeft?: number
  radiusBottomRight?: number
  shadows?: ShadowLayer[] // 按绘制顺序覆盖在预设之上，空数组表示关闭自定义层
  gradientType?: 'linear' | 'radial'
  gradientStart?: string // 空串恢复跟随底色
  gradientStops?: GradientStop[] // 旧中间色之外的附加色标，按数组整体覆盖
  gradientOpacity?: number
  backgroundBlendMode?: AdvancedAppearance['blendMode']
  gradientMiddle?: string // 空串显式移除继承的中间色
  gradientStop?: number
  gradientX?: number
  gradientY?: number
  mask?: 'none' | 'linear' | 'radial'
  maskAngle?: number
  maskStart?: number
  filterBlur?: number
  brightness?: number
  contrast?: number
  saturation?: number
  grayscale?: number
  hueRotate?: number
  sepia?: number
  invert?: number
  blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'soft-light' | 'difference'
  letterSpacing?: number
  wordSpacing?: number
  fontStyle?: 'normal' | 'italic'
  textDecoration?: 'none' | 'underline' | 'line-through'
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize'
}
// 按列存为独立的数值字段：窄端只改一列时，其余列仍能跟随桌面和源组件。
export const gridTrackKeys = ['track1', 'track2', 'track3', 'track4', 'track5', 'track6'] as const
export type GridTrack = (typeof gridTrackKeys)[number]
export const resizeAnchors = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const
export interface TransformStyle {
  rotation?: number
  originX?: number // 旋转中心相对未旋转边框盒的百分比，默认 50
  originY?: number
  aspectRatio?: number // 自动高度的首选宽高比，0 取消继承的比例
  lockAspect?: boolean // 手柄缩放时锁定实测比例，独立于 CSS 首选比例
  resizeAnchor?: 'auto' | (typeof resizeAnchors)[number]
}
export interface ShapeStyle {
  imageFit?: 'cover' | 'contain' | 'fill'
  imageFocusX?: number
  imageFocusY?: number
  imageZoom?: number
  shapeMask?: 'none' | 'circle' | 'ellipse' | 'rounded' | 'diamond' | 'polygon'
  shapeRadius?: number
  shapePoints?: number[] // 依次为 x、y 百分比，3–12 个顶点，不接收路径或标记。
}
export interface NodeStyle extends AdvancedAppearance, TransformStyle, ShapeStyle, Partial<Record<GridTrack, number>> {
  direction?: 'row' | 'column'
  align?: 'start' | 'center' | 'end' | 'stretch'
  justify?: 'start' | 'center' | 'end' | 'space-between'
  gap?: number
  padding?: number
  radius?: number
  fontSize?: number
  weight?: 400 | 500 | 600 | 700
  textAlign?: 'left' | 'center' | 'right'
  color?: string
  background?: string
  backgroundImage?: string
  minHeight?: number
  width?: number // 百分比
  widthMode?: 'percent' | 'fixed' | 'hug' | 'fill'
  heightMode?: 'auto' | 'fixed' | 'hug' | 'fill'
  widthPx?: number
  heightPx?: number
  marginTop?: number
  marginRight?: number
  marginBottom?: number
  marginLeft?: number
  columns?: number // 0 为弹性布局，1–6 列默认各占 1fr
  freeLayout?: boolean // 只控制直接子项；关闭后恢复原来的弹性或网格配置
  freeX?: number // 父容器自由布局时使用逻辑像素，不改普通绝对定位的百分比 x
  freeY?: number
  columnSpan?: number // 当前端列数不足时仅在渲染时收窄
  rowSpan?: number
  borderWidth?: number
  borderColor?: string
  shadow?: 'none' | 'sm' | 'md'
  position?: 'flow' | 'absolute' | 'sticky'
  stickyTop?: number
  x?: number
  y?: number
  opacity?: number
  lineHeight?: number
  fontFamily?: 'sans' | 'serif' | 'mono' | 'kai' | 'fangsong'
  gradientEnd?: string
  gradientAngle?: number
  blur?: number
  hover?: 'none' | 'lift' | 'grow' | 'dim'
  wrap?: boolean
  rowGap?: number
  columnGap?: number
  paddingTop?: number
  paddingRight?: number
  paddingBottom?: number
  paddingLeft?: number
  maxWidth?: number
  grow?: number
  self?: 'auto' | 'start' | 'center' | 'end' | 'stretch'
  zIndex?: number
  buttonMode?: 'normal' | 'toggle' | 'selected' | 'disabled'
  hoverBackground?: string
  hoverColor?: string
  selectedBackground?: string
  selectedColor?: string
  disabledBackground?: string
  disabledColor?: string
}
// 变体只覆盖外观；坐标、交互、断点及子树始终归组件与实例管理。
export const variantFields = [
  'background',
  'color',
  'borderColor',
  'borderWidth',
  'radius',
  'opacity',
  'shadow',
  'fontSize',
] as const
export interface ComponentVariant {
  id: string
  name: string
  style: Pick<NodeStyle, (typeof variantFields)[number]>
}
export const textRunFields = ['fontFamily', 'fontSize', 'weight', 'fontStyle', 'textDecoration', 'color', 'background'] as const
export type TextRunStyle = Pick<NodeStyle, (typeof textRunFields)[number]>
export interface TextRun {
  // 原文 UTF-16 半开区间，和浏览器 selectionStart / selectionEnd 一致。
  start: number
  end: number
  style: TextRunStyle
}
export interface DesignNode {
  id: string
  kind: NodeKind
  text: string
  textRuns?: TextRun[]
  asset?: string
  href?: string
  form?: FormConfig
  widget?: WidgetConfig
  name?: string
  locked?: boolean
  reusable?: boolean
  allowNested?: boolean
  componentProps?: ComponentProp[]
  propValues?: PropValue[]
  tokenRefs?: TokenRef[]
  variants?: ComponentVariant[]
  variantId?: string
  sourceId?: string // 仅关联实例，指向本项目的可复用源图层
  customText?: string // 仅关联实例；空串表示跟随源图层
  textOverrides?: InstanceText[]
  steps?: FlowStep[]
  motion?: import('./motion').NodeMotion
  toggleTarget?: string // 本页容器 ID，优先于 href
  hidden?: boolean // 容器初始在预览中隐藏
  style: NodeStyle
  tablet?: NodeStyle
  mobile?: NodeStyle
  children: DesignNode[]
}
export interface DesignPage {
  id: string
  name: string
  nodes: DesignNode[]
}
export interface Breakpoints {
  mobile: number
  tablet: number
  stackAt?: number
}
export interface DesignDoc {
  collections?: import('./collections').Collection[]
  presentation?: import('./presentation').Presentation
  schemaVersion: 1 | 2
  breakpoints?: Breakpoints
  pages: DesignPage[]
  variables?: Variable[]
  styleTokens?: StyleToken[]
  styleThemes?: StyleTheme[]
  media?: MediaItem[]
}
export type NodePatch = Partial<
  Pick<
    DesignNode,
    | 'text'
    | 'textRuns'
    | 'asset'
    | 'href'
    | 'style'
    | 'tablet'
    | 'mobile'
    | 'form'
    | 'widget'
    | 'toggleTarget'
    | 'hidden'
    | 'name'
    | 'locked'
    | 'reusable'
    | 'allowNested'
    | 'componentProps'
    | 'propValues'
    | 'tokenRefs'
    | 'variants'
    | 'variantId'
    | 'customText'
    | 'textOverrides'
    | 'steps'
    | 'motion'
  >
>
export interface Destination {
  parentId: string | null
  index: number
}
export type Command =
  | { type: 'collections'; collections: import('./collections').Collection[] }
  | { type: 'breakpoints'; value: Breakpoints }
  | { type: 'styleTokens'; styleTokens: StyleToken[] }
  | { type: 'styleThemes'; styleThemes: StyleTheme[] }
  | { type: 'detach'; id: string }
  | { type: 'media'; media: MediaItem[] }
  | { type: 'group'; ids: string[]; id: string }
  | { type: 'ungroup'; id: string }
  | { type: 'batch'; commands: Command[] }
  | { type: 'variables'; variables: Variable[] }
  | { type: 'addPage'; page: DesignPage }
  | { type: 'renamePage'; id: string; name: string }
  | { type: 'removePage'; id: string }
  | { type: 'movePage'; id: string; index: number }
  | { type: 'transferRoot'; id: string; destination: string; edge: 'start' | 'end' }
  | { type: 'duplicatePage'; id: string; name: string }
  | { type: 'patch'; id: string; patch: NodePatch }
  | { type: 'insert'; node: DesignNode; to: Destination }
  | { type: 'move'; id: string; to: Destination }
  | { type: 'duplicate'; id: string }
  | { type: 'remove'; id: string }
