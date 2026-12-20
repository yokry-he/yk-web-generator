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
  action: 'show' | 'hide' | 'toggle' | 'scroll' | 'navigate' | 'notice'
  target: string
  condition?: { sectionId: string; state: 'visible' | 'hidden' }
}
export type WidgetKind = 'tabs' | 'accordion' | 'carousel' | 'chart' | 'table'
export interface WidgetConfig {
  kind: WidgetKind
  items: { label: string; value: string; asset?: string }[]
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
  | { kind: 'color'; value: string }
  | { kind: 'spacing' | 'fontSize' | 'radius'; value: number }
)
export type TokenField = 'color' | 'background' | 'borderColor' | 'padding' | 'gap' | 'radius' | 'fontSize'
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
export interface AdvancedAppearance {
  radiusTopLeft?: number
  radiusTopRight?: number
  radiusBottomLeft?: number
  radiusBottomRight?: number
  shadows?: ShadowLayer[] // 按绘制顺序覆盖在预设之上，空数组表示关闭自定义层
  gradientType?: 'linear' | 'radial'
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
  blendMode?: 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'soft-light' | 'difference'
  letterSpacing?: number
  wordSpacing?: number
  fontStyle?: 'normal' | 'italic'
  textDecoration?: 'none' | 'underline' | 'line-through'
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize'
}
export interface NodeStyle extends AdvancedAppearance {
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
  columns?: number // 0 为弹性布局，1–6 为等宽分栏
  borderWidth?: number
  borderColor?: string
  shadow?: 'none' | 'sm' | 'md'
  position?: 'flow' | 'absolute'
  x?: number
  y?: number
  opacity?: number
  lineHeight?: number
  fontFamily?: 'sans' | 'serif' | 'mono'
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
export interface DesignNode {
  id: string
  kind: NodeKind
  text: string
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
export interface DesignDoc {
  schemaVersion: 1 | 2
  pages: DesignPage[]
  variables?: Variable[]
  styleTokens?: StyleToken[]
  media?: MediaItem[]
}
export type NodePatch = Partial<
  Pick<
    DesignNode,
    | 'text'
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
  | { type: 'styleTokens'; styleTokens: StyleToken[] }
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
  | { type: 'duplicatePage'; id: string; name: string }
  | { type: 'patch'; id: string; patch: NodePatch }
  | { type: 'insert'; node: DesignNode; to: Destination }
  | { type: 'move'; id: string; to: Destination }
  | { type: 'duplicate'; id: string }
  | { type: 'remove'; id: string }
