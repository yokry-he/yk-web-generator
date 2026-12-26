<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, reactive, ref, useId, watch, type Component } from 'vue'
import { NButton, NRadioButton, NRadioGroup, NSelect, NSwitch, NTooltip } from 'naive-ui'
import {
  IconAlignCenter,
  IconAlignLeft,
  IconAlignRight,
  IconArrowDown,
  IconArrowRight,
  IconClose,
  IconDown,
  IconEdit,
  IconExpand,
  IconEyeInvisible,
  IconFontColors,
  IconInteraction,
  IconLayers,
  IconLayout,
  IconMobile,
  IconPalette,
  IconPen,
  IconRight,
  IconStar,
  IconThunderbolt,
  IconUndo,
} from '@arco-design/web-vue/es/icon'
import type { DesignNode, DesignPage, Device, NodePatch, NodeStyle, TransformStyle, Variable } from './model'
import { gridTrackKeys } from './model'
import type { ShapeStyle } from './model'
import { deviceStyle } from './canvasStyle'
import { resolveInstance } from './instances'
import {
  clampNumber,
  columnOptions,
  fontOptions,
  weights,
  hoverOptions,
  isNumericField,
  positionOptions,
  replaceField,
  selfOptions,
  shadowOptions,
  type NumericField,
} from './inspector'
import { marginEdges, sizeAxes, type Spacing, type SpacingPart } from './layout'
import { locate } from './engine'
import InspectorSearch from './InspectorSearch.vue'
import InspectorNumber from './InspectorNumber.vue'
import { detailItems, focusProperty, type InspectorItem } from './inspectorSearch'
import { activeAppearance, corners, type AppearanceField, type AppearancePanel, type LayerMergeKey } from './appearance'
import AppearanceControls from './AppearanceControls.vue'
import LayoutControls from './LayoutControls.vue'
import LayoutPlacement from './LayoutPlacement.vue'
import FlowEditor from './FlowEditor.vue'
import MotionPanel from './MotionPanel.vue'
import ButtonStates from './ButtonStates.vue'
import FormEditor from './FormEditor.vue'
import WidgetEditor from './WidgetEditor.vue'
import { radioTheme } from './controls'
import InspectorAsset from './InspectorAsset.vue'
import InspectorColor from './InspectorColor.vue'
import InspectorLink from './InspectorLink.vue'
import InspectorText from './InspectorText.vue'
import { supportsRichText } from './richText'

const TransformControls = defineAsyncComponent(() => import('./TransformControls.vue'))
const ShapeControls = defineAsyncComponent(() => import('./ShapeControls.vue'))

const props = defineProps<{
  node: DesignNode
  source?: DesignNode
  device: Device
  assets: Record<string, string>
  pages: DesignPage[]
  page: DesignPage
  variables: Variable[]
}>()
const emit = defineEmits<{ patch: [patch: NodePatch, mergeKey?: string]; dataset: [] }>()
const id = useId()
const panelRoot = ref<HTMLElement>()
// 连续浏览图层时复用控件；交互后换层则丢弃未提交的输入、焦点和文字选区。
const controlsRevision = ref(0)
const TypeShelf = defineAsyncComponent(() => import('./TypeShelf.vue'))
const typeShelfOpen = ref(false)
watch(() => props.node.id, () => { typeShelfOpen.value = false })
let interacted = false
function rememberInteraction() {
  interacted = true
}
watch(
  () => props.node.id,
  () => {
    if (interacted) controlsRevision.value++
    interacted = false
  },
)
const target = computed(() => (props.device === 'desktop' ? 'style' : props.device))
const responsive = computed(() => target.value !== 'style')
const deviceLabel = computed(() => ({ desktop: '桌面端', tablet: '平板端', mobile: '移动端' })[props.device])
const instance = computed(() => props.node.kind === 'instance')
function sameStyle(previous: NodeStyle | undefined, next: NodeStyle) {
  return previous && Object.keys(previous).length === Object.keys(next).length &&
    (Object.keys(next) as (keyof NodeStyle)[]).every((key) => next[key] === previous[key])
}
const local = computed<NodeStyle | undefined>((previous) => {
  const next = props.node[target.value]
  return next && sameStyle(previous, next) ? previous : next
})
const overrides = computed(() => Object.keys(local.value ?? {}).length)
const deviceStatus = computed(() => {
  if (overrides.value) return deviceLabel.value + '覆盖 ' + overrides.value + ' 项'
  if (!instance.value) return deviceLabel.value + ' · 继承桌面样式'
  const variant = props.source?.variants?.find((entry) => entry.id === props.node.variantId)
  if (variant) return deviceLabel.value + ' · 变体：' + variant.name
  return deviceLabel.value + (responsive.value ? ' · 无本端覆盖' : ' · 跟随源样式')
})
const hasInstanceStyle = computed(() =>
  [props.node.style, props.node.tablet, props.node.mobile].some((item) => item && Object.keys(item).length),
)
// 展开只用于读取根样式；写回必须以实例自身的稀疏覆盖为基准。
function resolveRoot(node: DesignNode) {
  return node.kind === 'instance' && props.source ? resolveInstance(node, props.source) : node
}
const root = computed(() => resolveRoot(props.node))
const inherited = computed(() => {
  if (!responsive.value && !instance.value) return undefined
  const base = { ...props.node, [target.value]: {} }
  return deviceStyle(resolveRoot(base), props.device)
})
// 默认值只供控件展示，不写入断点覆盖。
const defaults: NodeStyle = {
  columns: 0,
  direction: 'column',
  wrap: false,
  self: 'auto',
  grow: 0,
  borderWidth: 0,
  shadow: 'none',
  position: 'flow',
  x: 0,
  y: 0,
  gradientAngle: 135,
  opacity: 100,
  blur: 0,
  hover: 'none',
}
const style = computed<NodeStyle>((previous) => {
  const next = { ...defaults, ...deviceStyle(root.value, props.device) }
  return sameStyle(previous, next) ? previous! : next
})
const contentLabels: Partial<Record<DesignNode['kind'], string>> = {
  heading: '标题',
  text: '正文',
  button: '按钮文字',
  image: '替代文本',
  form: '表单标题',
  widget: '组件标题',
}
const contentLabel = computed(() => contentLabels[props.node.kind])
const supportsVariables = computed(() => ['heading', 'text', 'button'].includes(props.node.kind))
type ButtonField = 'buttonMode' | `${'hover' | 'selected' | 'disabled'}${'Background' | 'Color'}`
type Field = Exclude<keyof NodeStyle, Spacing | SpacingPart | ButtonField | AppearanceField | keyof TransformStyle | keyof ShapeStyle>
const labels = {
  columns: '列数',
  direction: '方向',
  align: '对齐',
  justify: '分布',
  wrap: '自动换行',
  width: '宽度',
  maxWidth: '最大宽度',
  grow: '伸展占比',
  self: '自身对齐',
  zIndex: '叠放层级',
  minHeight: '最小高度',
  radius: '圆角',
  fontSize: '字号',
  weight: '字重',
  textAlign: '对齐',
  color: '文字色',
  background: '背景色',
  backgroundImage: '背景图',
  borderWidth: '边框宽度',
  borderColor: '边框色',
  shadow: '阴影',
  position: '定位',
  x: '水平位置',
  y: '垂直位置',
  fontFamily: '字体',
  lineHeight: '行高',
  gradientEnd: '渐变终色',
  gradientAngle: '渐变角度',
  opacity: '不透明度',
  blur: '背景模糊',
  hover: '悬停效果',
} satisfies Record<Field, string>
const compact = new Set<Field>(['maxWidth', 'zIndex', 'grow', 'self'])
const hasCorners = computed(() => corners.some((field) => style.value[field] !== undefined))
function fieldTitle(field: Field) {
  if (field === 'radius' && hasCorners.value) return '基础圆角'
  if (field === 'shadow' && style.value.shadows?.length) return '预设阴影'
  return labels[field]
}
const collapsed = reactive(new Set<string>(['图片裁剪与蒙版', '矢量形状']))
function toggleGroup(title: string) {
  if (!collapsed.delete(title)) collapsed.add(title)
}
interface FieldGroup {
  shape?: boolean
  title: string
  icon: Component
  fields: Field[]
  spacing?: Spacing[]
  placement?: 'container' | 'item'
  panels?: AppearancePanel[]
  shared?: 'content' | 'interaction'
  buttonStates?: boolean
}
const sections = computed(() => {
  const { kind } = props.node
  const result: FieldGroup[] = []
  if (contentLabel.value) {
    result.push({ title: '内容', icon: IconEdit, fields: [], shared: 'content' })
  }
  if (kind === 'button' || kind === 'form') {
    result.push({ title: '交互', icon: IconInteraction, fields: [], shared: 'interaction' })
  }
  // 内容和交互只属于原节点，实例按展开后的根类型开放样式。
  const rootKind = root.value.kind
  if (rootKind === 'button')
    result.push({ title: '按钮状态', icon: IconInteraction, fields: [], buttonStates: true })
  const container = rootKind === 'section'
  if (container) {
    result.push({
      title: '布局',
      icon: IconLayout,
      placement: 'container',
      fields: style.value.columns ? ['columns', 'align'] : ['columns', 'direction', 'align', 'justify', 'wrap'],
      spacing: ['gap', 'padding'],
    })
  } else if (['heading', 'text', 'button', 'form', 'widget'].includes(rootKind)) {
    result.push({
      title: '文字',
      icon: IconFontColors,
      fields: ['fontFamily', 'fontSize', 'weight', 'lineHeight', 'textAlign', 'color'],
      panels: ['type'],
    })
  }
  if (rootKind === 'image' || (container && !root.value.children.length)) {
    result.push({ title: container ? '矢量形状' : '图片裁剪与蒙版', icon: IconPen, fields: [], shape: true })
  }
  const geometry: Field[] = ['position']
  if (style.value.position === 'absolute') geometry.push('x', 'y')
  if (!style.value.widthMode || style.value.widthMode === 'percent') geometry.push('width')
  if (!style.value.heightMode || style.value.heightMode === 'auto' || style.value.heightMode === 'fill')
    geometry.push('minHeight')
  geometry.push('maxWidth', 'zIndex')
  if (style.value.position !== 'absolute') geometry.push('grow', 'self')
  const appearance: Field[] = ['radius', 'background', 'gradientEnd']
  if (activeAppearance('gradientAngle', style.value)) appearance.push('gradientAngle')
  if (container) appearance.push('backgroundImage')
  result.push(
    {
      title: '定位与尺寸',
      icon: IconExpand,
      placement: 'item',
      fields: geometry,
      spacing: container ? [] : rootKind === 'form' ? ['gap', 'padding'] : ['padding'],
    },
    {
      title: '外观',
      icon: IconPalette,
      fields: [...appearance, 'borderWidth', 'borderColor'],
      panels: style.value.gradientEnd ? ['borders', 'corners', 'gradient', 'overlay'] : ['borders', 'corners', 'overlay'],
    },
    {
      title: '效果', icon: IconThunderbolt, fields: ['opacity', 'blur', 'shadow', 'hover'],
      panels: ['shadows', 'blend', 'filters'],
    },
  )
  return result
})
const quickTitle = '快捷编辑'
// 纯样式分组只依赖样式值。内容、布局、令牌和打开的样式库必须跟随真实节点。
// 用户操作过控件后换层时，由 controlsRevision 使旧草稿和弹层失效。
function styleGroupKey(group: FieldGroup) {
  if (props.node.kind !== 'text' && props.node.kind !== 'heading') return {}
  if (props.node.tokenRefs?.length || typeShelfOpen.value || group.shared || group.placement) return {}
  return props.node.kind
}
// 提前展示原有控件，不复制第二份输入草稿、断点重置按钮或滑块标签。
const groups = computed<FieldGroup[]>(() => {
  const kind = root.value.kind
  let preferred: Field[]
  if (kind === 'section') {
    preferred = style.value.freeLayout ? ['background', 'radius'] : ['columns', 'background']
  } else if (kind === 'button') preferred = ['background', 'color', 'radius', 'fontSize']
  else if (kind === 'image') preferred = ['width', 'radius', 'opacity']
  else if (kind === 'heading' || kind === 'text') preferred = ['fontSize', 'weight', 'color', 'textAlign']
  else if (kind === 'form' || kind === 'widget') preferred = ['fontSize', 'color', 'background']
  else preferred = ['background', 'opacity']
  const fields = preferred.filter((key) => sections.value.some((section) => section.fields.includes(key)))
  const result = sections.value.map((section) => ({
    ...section,
    fields: section.fields.filter((field) => !fields.includes(field)),
    spacing: section.placement === 'container' ? section.spacing?.filter((key) => key !== 'padding') : section.spacing,
  }))
  // 短文案优先，保留按钮文字和变量插入的输入顺序；复杂配置放在快捷样式之后。
  const contentFirst = !instance.value && ['button', 'heading', 'text', 'image'].includes(kind)
  result.splice(contentFirst ? 1 : 0, 0, {
    title: quickTitle, icon: IconStar, fields, spacing: kind === 'section' ? ['padding'] : [],
  })
  return result
})
// 按需从实际分组生成索引，正常切换画布选区时不遍历属性和父链。
function searchItems() {
  const items: InspectorItem[] = []
  const values = style.value
  if (props.node.kind === 'section') items.push({ key: 'hidden', label: '初始隐藏', group: '可见性' })
  if (!instance.value) items.push({ key: 'motion', label: '动效与时间轴', group: '动效' })
  for (const group of groups.value) {
    const add = (key: string, label: string, control?: string) => {
      const category = group.title === quickTitle
        ? sections.value.find((section) => section.fields.some((field) => field === key)
          || section.spacing?.some((field) => field === key))?.title
        : undefined
      items.push({ key, label, group: group.title, category, control })
    }
    if (group.shared === 'content' && contentLabel.value) {
      add('text', contentLabel.value)
      if (props.node.kind === 'image') add('asset', '图片', (props.node.asset ? '替换' : '选择') + '图片')
    }
    if (group.shared === 'interaction') {
      if (props.node.kind === 'button' && !props.node.steps?.length) add('href', '按钮动作')
      add('steps', '交互编排')
    }
    if (group.buttonStates) add('buttonMode', '按钮模式')
    for (const field of group.fields) {
      const control = field === 'backgroundImage' ? (values.backgroundImage ? '替换' : '选择') + '背景图' : labels[field]
      add(field, fieldTitle(field), control)
    }
    if (group.placement === 'container') {
      add('freeLayout', '自由布局')
      if (!values.freeLayout && (values.columns ?? 0) >= 2) {
        gridTrackKeys.slice(0, values.columns).forEach((key, i) => add(key, '第' + (i + 1) + '列比例'))
      }
    }
    if (group.placement === 'item') {
      for (const axis of sizeAxes) {
        if (values[axis.mode] === 'fixed') add(axis.pixels, '固定' + axis.label)
        add(axis.mode, axis.label + '模式')
      }
      add('rotation', '旋转角度')
      add('originX', '旋转中心 X')
      add('originY', '旋转中心 Y')
      add('lockAspect', '锁定宽高比')
      if (!values.heightMode || values.heightMode === 'auto') add('aspectRatio', '宽高比')
      const parent = locate(props.page.nodes, props.node.id)?.parent?.node
      const layout = parent && deviceStyle(parent, props.device)
      if (layout?.freeLayout || values.position === 'absolute') add('resizeAnchor', '缩放锚点')
      if (layout?.freeLayout) {
        add('freeX', '自由位置 X')
        add('freeY', '自由位置 Y')
      } else if (values.position !== 'absolute') {
        for (const edge of marginEdges) add(edge.key, edge.short + '外边距')
        if (values.position === 'sticky') add('stickyTop', '吸顶偏移')
        if (layout?.columns) {
          add('columnSpan', '跨列')
          add('rowSpan', '跨行')
        }
      }
    }
    if (group.shape) {
      if (root.value.kind === 'image') {
        add('imageFit', '图片适配')
        add('imageZoom', '图片缩放')
        add('imageFocusX', '图片焦点 X')
        add('imageFocusY', '图片焦点 Y')
      }
      add('shapeMask', '形状蒙版')
      if (values.shapeMask === 'rounded') add('shapeRadius', '蒙版圆角')
      if (values.shapeMask === 'polygon') add('shapePoints', '选中顶点')
    }
    for (const field of group.spacing ?? []) {
      if (field === 'padding') add(field, '内边距')
      else if (!values.freeLayout) add(field, '间距')
    }
    for (const panel of group.panels ?? []) items.push(...detailItems(group.title, panel, values))
  }
  for (const item of items) {
    const bound = root.value.tokenRefs?.some((ref) => ref.field === item.key)
    const custom = inherited.value && Object.hasOwn(local.value ?? {}, item.key)
    item.state = [bound ? '令牌绑定' : '', custom ? '本端覆盖' : ''].filter(Boolean).join(' ')
  }
  return items
}

let pendingFocus: InspectorItem | undefined
function focusResult() {
  const item = pendingFocus
  if (!item || !panelRoot.value) return
  const index = groups.value.findIndex((group) => group.title === item.group)
  const scope = index < 0 ? panelRoot.value : document.getElementById(id + '-group-' + index)
  if (scope && focusProperty(scope, item)) pendingFocus = undefined
}
watch([() => props.node.id, () => props.device], () => { pendingFocus = undefined })
async function locateProperty(item: InspectorItem) {
  pendingFocus = item
  collapsed.delete(item.group)
  await nextTick()
  if (item.panel) {
    const toggle = panelRoot.value?.querySelector<HTMLButtonElement>(
      'button[aria-label="' + item.panel + '"][aria-expanded="false"]',
    )
    toggle?.click()
    await nextTick()
  }
  // 首次打开异步的形状或变换组件时，由其挂载事件补齐聚焦。
  focusResult()
}
const directions = [
  { value: 'row', label: '横向', icon: IconArrowRight },
  { value: 'column', label: '纵向', icon: IconArrowDown },
] as const
const alignments = [
  { value: 'left', label: '左对齐', icon: IconAlignLeft },
  { value: 'center', label: '居中对齐', icon: IconAlignCenter },
  { value: 'right', label: '右对齐', icon: IconAlignRight },
] as const
function selectOptions(
  field: 'align' | 'justify' | 'weight' | 'columns' | 'shadow' | 'fontFamily' | 'position' | 'hover' | 'self',
) {
  if (field === 'columns') {
    return columnOptions.map((option) => option.value > 1 && option.value === style.value.columns &&
      gridTrackKeys.slice(0, option.value).some((key) => (style.value[key] ?? 1) !== (style.value.track1 ?? 1))
      ? { ...option, label: option.value + ' 列比例' }
      : option)
  }
  if (field === 'shadow') {
    return style.value.shadows?.length ? [{ value: 'none', label: '无预设' }, ...shadowOptions.slice(1)] : shadowOptions
  }
  if (field === 'weight') return weights
  if (field === 'fontFamily') return fontOptions
  if (field === 'position') return positionOptions
  if (field === 'self') return selfOptions
  if (field === 'hover') return hoverOptions
  // 等分网格的 align 固定沿纵轴，与保存的弹性方向无关。
  const horizontal = !style.value.columns && (style.value.direction === 'row') === (field === 'justify')
  return [
    { value: 'start', label: horizontal ? '靠左' : '顶部' },
    { value: 'center', label: '居中' },
    { value: 'end', label: horizontal ? '靠右' : '底部' },
    field === 'justify' ? { value: 'space-between', label: '两端分布' } : { value: 'stretch', label: '拉伸' },
  ]
}
function shared(field: 'text' | 'href' | 'asset', value: string) {
  if (value === props.node[field]) return
  emit('patch', { [field]: value }, field === 'asset' ? undefined : props.node.id + ':' + field)
}
function applyStyle(next: NodeStyle, continuous?: keyof NodeStyle | LayerMergeKey) {
  const mergeKey = continuous ? [props.node.id, target.value, continuous].join(':') : undefined
  emit('patch', { [target.value]: next }, mergeKey)
}
function setStyle<K extends keyof NodeStyle>(field: K, value: NodeStyle[K], continuous = false) {
  if (local.value?.[field] === value) return
  applyStyle(replaceField(local.value, field, value), continuous ? field : undefined)
}
function setNumber(field: NumericField, value: number | null) {
  if (value === null) return setStyle(field, undefined)
  if (Number.isFinite(value)) setStyle(field, clampNumber(field, value), true)
}
function resetLabel(field: Field) {
  if (local.value?.[field] === undefined) return ''
  if (inherited.value) return '恢复继承：' + labels[field]
  if (['backgroundImage', 'background', 'color', 'borderColor', 'gradientEnd', 'fontFamily'].includes(field)) {
    return '清除' + labels[field]
  }
  return ''
}
// 恢复按钮随覆盖项消失，先将焦点交给不会卸载的属性行或设备状态。
function resetField<K extends keyof NodeStyle>(field: K, value?: NodeStyle[K]) {
  document.getElementById(id + '-row-' + field)?.focus()
  setStyle(field, value)
}
function resetAll() {
  if (props.device === 'desktop') return
  document.getElementById(id + '-device')?.focus()
  emit('patch', { [props.device]: {} })
}
function resetInstance() {
  document.getElementById(id + '-device')?.focus()
  emit('patch', { style: {}, tablet: {}, mobile: {} })
}
</script>

<template>
  <div
    ref="panelRoot"
    class="inspector-panel"
    @focusin.capture="rememberInteraction"
    @input.capture="rememberInteraction"
    @pointerdown.capture="rememberInteraction"
    @keydown.delete.stop
  >
    <InspectorSearch :key="controlsRevision + ':' + device" class="inspector-search-bar"
      :items="searchItems" @locate="locateProperty" />
    <div v-if="node.kind === 'section'" class="inspector-visibility">
      <IconEyeInvisible class="inspector-icon" aria-hidden="true" />
      初始隐藏
      <span class="inspector-note">多端共享</span>
      <NSwitch
        size="small"
        aria-label="初始隐藏"
        :value="node.hidden ?? false"
        @update:value="emit('patch', { hidden: $event })"
      />
    </div>

    <div v-if="responsive || instance" class="inspector-device">
      <IconLayers v-if="instance" class="inspector-icon" aria-hidden="true" />
      <IconMobile v-else class="inspector-icon" aria-hidden="true" />
      <span :id="id + '-device'" role="status" tabindex="-1">
        {{ deviceStatus }}
      </span>
      <NButton
        v-if="responsive && overrides"
        size="tiny"
        text
        type="primary"
        class="inspector-reset-all"
        @click="resetAll"
      >
        <template #icon><IconUndo /></template>{{ instance ? '恢复本端' : '全部恢复' }}
      </NButton>
      <NTooltip v-if="instance && hasInstanceStyle" :delay="250">
        <template #trigger>
          <NButton size="tiny" text type="primary" class="inspector-reset-all" @click="resetInstance">
            <template #icon><IconUndo /></template>清除局部覆盖
          </NButton>
        </template>
        清除三端的局部样式，保留当前变体和文案
      </NTooltip>
    </div>

    <MotionPanel
      v-if="!instance"
      :key="'motion:' + controlsRevision"
      :node="node"
      :device="device"
      @patch="(change, key) => emit('patch', change, key)"
    />
    <section v-for="(group, index) in groups" :key="group.title" class="inspector-group"
      v-memo="[styleGroupKey(group), style, local, inherited, device, controlsRevision, collapsed.has(group.title), index]"
      :class="{ 'inspector-quick': group.title === quickTitle }">
      <h3 class="inspector-heading">
        <NButton
          text
          native-focus-behavior
          class="inspector-toggle"
          :aria-label="group.title"
          :aria-expanded="!collapsed.has(group.title)"
          :aria-controls="id + '-group-' + index"
          @click="toggleGroup(group.title)"
        >
          <component :is="group.icon" class="inspector-icon" aria-hidden="true" />
          {{ group.title }}
          <span v-if="group.title === quickTitle" class="inspector-note">{{ deviceLabel }}</span>
          <span v-if="group.shared" class="inspector-note">多端共享</span>
          <component
            :is="collapsed.has(group.title) ? IconRight : IconDown"
            class="inspector-icon inspector-chevron"
            aria-hidden="true"
          />
        </NButton>
      </h3>
      <div v-show="!collapsed.has(group.title)" :id="id + '-group-' + index" class="inspector-fields">
        <template v-if="group.title === '文字' && !instance">
          <NButton class="inspector-row" size="small" secondary @click="typeShelfOpen = true">
            <template #icon><IconFontColors /></template>文字样式库
          </NButton>
          <TypeShelf v-if="typeShelfOpen" :current="style" :local="local" :node="node"
            @apply="applyStyle" @close="typeShelfOpen = false" />
        </template>
        <template v-if="group.shared === 'content' && contentLabel">
          <InspectorAsset
            v-if="node.kind === 'image'"
            :key="node.id"
            label="图片"
            :assets="assets"
            :value="node.asset"
            @change="shared('asset', $event)"
          />
          <InspectorText
            :key="'text:' + controlsRevision"
            :label="contentLabel"
            :multiline="node.kind === 'text' || node.kind === 'heading'"
            :variables="supportsVariables ? variables : undefined"
            :value="node.text"
            :rich="supportsRichText(node.kind) ? node : undefined"
            @format="(patch, key) => emit('patch', patch, key)"
            @change="shared('text', $event)"
          />
          <FormEditor
            :key="node.id"
            v-if="node.kind === 'form' && node.form"
            :config="node.form"
            @change="emit('patch', { form: $event })"
          />
          <WidgetEditor
            :key="node.id"
            v-if="node.kind === 'widget' && node.widget"
            :config="node.widget"
            :assets="assets"
            @change="emit('patch', { widget: $event })"
            @dataset="emit('dataset')"
          />
        </template>
        <template v-if="group.shared === 'interaction'">
          <InspectorLink
            :key="node.id"
            v-if="node.kind === 'button' && !node.steps?.length"
            :href="node.href"
            :toggle-target="node.toggleTarget"
            :page="page"
            :pages="pages"
            @change="shared('href', $event)"
            @toggle="emit('patch', { toggleTarget: $event })"
          />
          <FlowEditor
            :variables="variables"
            :key="'flow:' + node.id"
            :node="node"
            :page="page"
            :pages="pages"
            @patch="emit('patch', $event)"
          />
        </template>
        <ButtonStates
          v-if="group.buttonStates"
          :key="'state:' + node.id"
          :node="node"
          :source="source"
          :device="device"
          @patch="(change, key) => emit('patch', change, key)"
        />
        <LayoutPlacement
          v-if="group.placement"
          :key="'placement:' + controlsRevision + ':' + device"
          :node="node"
          :device="device"
          :page="page"
          :container="group.placement === 'container'"
          :values="style"
          :local="local"
          :inherited="inherited"
          @change="applyStyle"
        />
        <TransformControls
          v-if="group.placement === 'item' && !collapsed.has(group.title)"
          @vue:mounted="focusResult"
          :key="'transform:' + controlsRevision + ':' + device"
          :node="node"
          :page="page"
          :device="device"
          :values="style"
          :local="local"
          @change="applyStyle"
        />
        <div
          v-for="field in group.fields"
          :id="id + '-row-' + field"
          :key="field"
          class="inspector-row inspector-field-row"
          :class="{ 'inspector-compact': compact.has(field) }"
          role="group"
          tabindex="-1"
          :aria-labelledby="id + '-label-' + field"
        >
          <div class="inspector-label" :class="{ 'inspector-override': inherited && resetLabel(field) }">
            <span :id="id + '-label-' + field">{{ fieldTitle(field) }}</span>
            <NTooltip v-if="resetLabel(field)" :delay="250">
              <template #trigger>
                <NButton size="tiny" circle quaternary :aria-label="resetLabel(field)" @click="resetField(field)">
                  <template #icon>
                    <IconUndo v-if="inherited" class="inspector-reset-icon" />
                    <IconClose v-else class="inspector-reset-icon" />
                  </template>
                </NButton>
              </template>
              {{ resetLabel(field) }}
            </NTooltip>
          </div>
          <InspectorNumber
            v-if="isNumericField(field)"
            :key="controlsRevision + ':' + device + ':' + field"
            :id="id"
            :field="field"
            :compact="compact.has(field)"
            :label="labels[field]"
            :value="style[field]"
            @change="setNumber"
          />
          <NSwitch
            v-else-if="field === 'wrap'"
            class="inspector-wrap"
            size="small"
            :aria-label="labels.wrap"
            :value="style.wrap"
            @update:value="setStyle('wrap', $event)"
          />
          <NRadioGroup
            v-else-if="field === 'textAlign' || field === 'direction'"
            :name="id + field"
            class="inspector-segments"
            size="small"
            role="radiogroup"
            :aria-label="labels[field]"
            :value="style[field] ?? null"
            :theme-overrides="radioTheme"
            @update:value="setStyle(field, $event)"
          >
            <NRadioButton
              v-for="item in field === 'direction' ? directions : alignments"
              :key="item.value"
              :value="item.value"
              class="inspector-segment"
              :title="item.label"
            >
              <component :is="item.icon" class="inspector-icon" aria-hidden="true" />
              <span :class="field === 'textAlign' ? 'inspector-hidden' : 'inspector-caption'">{{
                item.label
              }}</span>
            </NRadioButton>
          </NRadioGroup>
          <InspectorAsset
            v-else-if="field === 'backgroundImage'"
            :key="node.id"
            label="背景图"
            :value="style.backgroundImage"
            :assets="assets"
            @change="setStyle('backgroundImage', $event)"
          />
          <div v-else-if="field === 'gradientEnd'" class="inspector-gradient">
            <InspectorColor
              :context="controlsRevision + ':' + device"
              :label="labels.gradientEnd"
              :value="style.gradientEnd"
              placeholder="无渐变"
              @change="setStyle('gradientEnd', $event, true)"
            />
            <NTooltip v-if="inherited?.gradientEnd && style.gradientEnd" :delay="250">
              <template #trigger>
                <NButton
                  size="tiny"
                  circle
                  quaternary
                  aria-label="关闭渐变"
                  @click="resetField('gradientEnd', '')"
                >
                  <template #icon><IconClose class="inspector-reset-icon" /></template>
                </NButton>
              </template>
              关闭{{ deviceLabel }}渐变
            </NTooltip>
          </div>
          <InspectorColor
            v-else-if="field === 'color' || field === 'background' || field === 'borderColor'"
            :context="controlsRevision + ':' + device"
            :label="labels[field]"
            :value="style[field]"
            :placeholder="field === 'background' ? '透明' : '默认'"
            @change="setStyle(field, $event, true)"
          />
          <NSelect
            v-else
            size="small"
            :aria-label="labels[field]"
            :value="style[field] ?? null"
            :options="selectOptions(field)"
            placeholder="默认"
            @update:value="setStyle(field, $event)"
          />
          <span v-if="node.tokenRefs?.some((ref) => ref.field === field)" class="inspector-token">
            {{ !responsive ? '令牌生效 · 显示基础值' : local?.[field] === undefined ? '令牌生效 · 本端未覆盖' : '本端已覆盖令牌' }}
          </span>
        </div>
        <ShapeControls
          v-if="group.shape && !collapsed.has(group.title)"
          @vue:mounted="focusResult"
          :key="node.id + ':' + device"
          :image="root.kind === 'image'"
          :asset="root.asset"
          :assets="assets"
          :values="style"
          :local="local"
          :inherited="inherited"
          @change="applyStyle"
        />
        <LayoutControls
          v-for="field in group.spacing"
          :key="controlsRevision + ':' + device + ':' + field"
          :context="node.id"
          :field="field"
          :values="style"
          :local="local"
          :inherited="inherited"
          @change="applyStyle"
        />
        <AppearanceControls
          v-for="panel in group.panels"
          :key="panel"
          :panel="panel"
          :context="controlsRevision + ':' + device"
          :values="style"
          :local="local"
          :inherited="inherited"
          :button="root.kind === 'button'"
          @change="applyStyle"
        />
      </div>
    </section>
  </div>
</template>

<style scoped>
.inspector-panel {
  container-type: inline-size;
  min-width: 0;
  color: var(--body);
  font: 13px/1.5 var(--font);
  font-variant-numeric: tabular-nums;
}
.inspector-search-bar {
  padding: 10px 14px;
  border-bottom: 1px solid var(--line);
}
.inspector-group {
  padding: 5px 14px;
}
.inspector-quick {
  background: var(--wash);
  border-top: 1px solid var(--line);
}
.inspector-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  padding: 5px 0 10px;
}
.inspector-group + .inspector-group,
.inspector-visibility + .inspector-group {
  border-top: 1px solid var(--line);
}
.inspector-visibility,
.inspector-device,
.inspector-label {
  display: flex;
  align-items: center;
}
.inspector-visibility {
  gap: 8px;
  padding: 12px 14px;
  flex-wrap: wrap;
}
.inspector-visibility .inspector-icon {
  color: var(--muted);
}
.inspector-heading {
  margin: 0;
}
.inspector-toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  min-height: 34px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  line-height: 20px;
}
.inspector-toggle:focus-visible,
.inspector-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 4px;
}
.inspector-icon {
  flex: none;
  width: 16px;
  height: 16px;
  vertical-align: middle;
}
.inspector-toggle .inspector-icon {
  margin-right: 7px;
  color: var(--accent);
}
.inspector-toggle .inspector-chevron {
  margin: 0 0 0 auto;
  color: var(--muted);
}
.inspector-toggle:hover .inspector-chevron,
.inspector-override {
  color: var(--accent);
}
.inspector-note {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}
.inspector-heading .inspector-note {
  margin-left: 8px;
}
.inspector-visibility .inspector-note,
.inspector-reset-all {
  margin-left: auto;
}
.inspector-device {
  gap: 6px;
  overflow-wrap: anywhere;
  flex-wrap: wrap;
  padding: 9px 14px;
  color: var(--accent);
  background: var(--wash);
  font-size: 12px;
}
.inspector-field-row {
  display: grid;
  grid-template-columns: 80px minmax(0, 1fr);
  gap: 6px;
  align-items: center;
}
.inspector-wrap {
  justify-self: end;
}
.inspector-token {
  grid-column: 1 / -1;
  color: var(--muted);
  font-size: 12px;
}
.inspector-fields:has(.inspector-compact) {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.inspector-fields > .inspector-row {
  grid-column: 1 / -1;
}
.inspector-fields > .inspector-compact {
  grid-column: auto;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.inspector-compact .inspector-label {
  min-height: 22px;
}
.inspector-label {
  gap: 2px;
  white-space: nowrap;
}
.inspector-reset-icon {
  width: 14px;
  height: 14px;
  color: currentColor;
}
.inspector-gradient {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
}
.inspector-segments {
  display: flex;
  min-width: 0;
}
.inspector-segments .inspector-segment {
  flex: 1 1 0;
  padding-inline: 0;
  text-align: center;
}
.inspector-caption {
  margin-left: 4px;
  vertical-align: middle;
}
.inspector-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@container (max-width: 271px) {
  .inspector-field-row:not(:has(.inspector-wrap)) {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
@container (max-width: 255px) {
  .inspector-fields > .inspector-compact {
    grid-column: 1 / -1;
  }
}
</style>
