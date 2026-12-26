<script lang="ts">
import type { FunctionalComponent } from 'vue'

// 由独立的渲染作用域订阅列表和布局，父层切换选中态、拖放提示或行内编辑时不再遍历兄弟层。
// 只返回插槽，保持画布的直接子元素关系，供布局、框选和拖放测量使用。
export const CanvasLayerList: FunctionalComponent = (_, { slots }) => slots.default?.()
</script>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, provide, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconImage } from '@arco-design/web-vue/es/icon'
import type { DesignNode, NodeStyle } from './model'
import { buttonStyle, type ButtonState } from './buttonStates'
import { photoStyle } from './shape'
import { flowHostKey, interactions, feedParentsKey, feedScopeKey } from './interaction'
import { motionVisibleKey, vMotion } from './motionRuntime'
import { motionOffKey, useSiteLocale } from './presentation'
import { instanceLayout } from './instances'
import { canvasKeysBlocked } from './canvasKeys'
import { useContainerLayout } from './containerLayout'
import { resolveText } from './variables'
import { runStyle, supportsRichText, textParts, textSelectionKey } from './richText'
import { editTextRuns } from './textEditing'
import { assetUrl, boundStyle, labels, nodeStyle, deviceStyle, instancePlacement, type CanvasContext } from './canvasStyle'
import WidgetBlock from './WidgetBlock.vue'
import { widgetLabels } from './widgets'
import BookingPreview from './BookingPreview.vue'
import { liveSite } from './visitor'
import FormBlock from './FormBlock.vue'
import InstanceView from './InstanceView.vue'

const { node, canvas, parentLocked, parentFree, parentColumns, parentDirection, index } = defineProps<{
  node: DesignNode
  canvas: CanvasContext & { editPath: ReadonlySet<string>; edit(target?: HTMLElement): void }
  parentLocked?: boolean
  parentFree?: boolean
  parentColumns?: number
  parentDirection?: NodeStyle['direction']
  index?: number
}>()
const locked = computed(() => !!(parentLocked || node.locked))
const preview = computed(() => canvas.props.preview)
const selected = computed(() => !preview.value && canvas.primary.has(node.id))
const editing = computed(() => !preview.value && canvas.editPath.has(node.id) && canvas.editing === node.id)
// 在读取响应式变量表之前排除纯文本，避免变量换版时重建无绑定的富文本分段。
function resolveCopy(value: string) {
  return value.includes('{{') ? resolveText(value, canvas.props.variables) : value
}
const parts = computed(() => node.textRuns?.length
  ? textParts(node.text, node.textRuns).map((part) => ({
      start: part.start,
      text: resolveCopy(part.text),
      style: part.style && runStyle(part.style),
    }))
  : undefined)
const text = computed(() => parts.value?.map((part) => part.text).join('') ?? resolveCopy(node.text))
const label = computed(() =>
  node.widget
    ? widgetLabels[node.widget.kind]
    : node.kind === 'section' && node.hidden
      ? '容器（预览初始隐藏）'
      : labels[node.kind],
)
const layer = ref<HTMLElement>()
const baseStyle = computed<NodeStyle>((previous) => {
  if (node.kind === 'instance')
    return instanceLayout(node, canvas.props.sources?.get(node.sourceId ?? ''), canvas.props.device, previous)
  if (node.tokenRefs?.length) return boundStyle(node, canvas.props.device, canvas.props.sources, previous)
  return deviceStyle(node, canvas.props.device)
})
const style = node.kind === 'section'
  ? useContainerLayout(layer, baseStyle, () => canvas.props.stackAt)
  : baseStyle
const flow = computed(() => {
  if (node.kind === 'section' && style.value.freeLayout) return 'free'
  if (node.kind === 'section') return style.value.columns ? 'grid' : (style.value.direction ?? 'column')
})
const src = computed(() => {
  if (node.kind === 'section') return assetUrl(canvas.props.assets, style.value.backgroundImage)
  if (node.kind === 'image') return assetUrl(canvas.props.assets, node.asset)
  return undefined
})
const section = computed(() => (node.kind === 'section' ? canvas.section(node.id) : undefined))
const host = inject(flowHostKey, null)
const liveBooking = inject(liveSite, null)
if (liveBooking && node.kind === 'section') {
  const scope = inject(feedScopeKey, null)
  if (scope) provide(feedParentsKey, [...inject(feedParentsKey, []), { scope, id: node.id }])
}
const runtime = computed(() => preview.value && host?.active() !== false)
const mode = computed(() => (node.kind === 'button' ? style.value.buttonMode : undefined))
const disabled = computed(() => mode.value === 'disabled')
// v-show 隐藏的祖先仍保留子树；实例内层画布也要等外层真正展开后才播放。
const parentVisible = inject(motionVisibleKey, null)
const motionOff = inject(motionOffKey, null)
const { t } = useSiteLocale()
const visible = () => section.value?.expanded !== false && parentVisible?.() !== false
if (node.kind === 'section') provide(motionVisibleKey, visible)
function playback() {
  const motion = node.motion
  if (!motion?.clips.length || !runtime.value || !visible() || motionOff?.value) return
  if (disabled.value && (motion.trigger === 'hover' || motion.trigger === 'click')) return
  return { motion, page: canvas.props.page.id, opacity: style.value.opacity }
}
const transition = computed(() => runtime.value && !disabled.value && !motionOff?.value ? node.motion?.transition : undefined)
// 切页可能复用同键节点；点按结果只属于当前预览，不复用图层选中态。
const selection = ref<boolean>()
if (node.kind === 'button') {
  watch([runtime, mode, () => canvas.props.page.id], () => {
    selection.value = undefined
  })
}
const pressed = computed(() => {
  if (mode.value === 'toggle' || mode.value === 'selected') return selection.value ?? mode.value === 'selected'
})
const buttonState = computed<ButtonState | undefined>(() => {
  if (node.kind !== 'button') return
  if (disabled.value) return 'disabled'
  if (pressed.value) return 'selected'
  if (runtime.value && (style.value.hoverColor || style.value.hoverBackground)) return 'hover'
})
const item = computed(() =>
  node.kind === 'instance' && (parentFree || parentColumns)
    ? instancePlacement(style.value, node, canvas.props.sources?.get(node.sourceId ?? ''), canvas.props.device)
    : style.value,
)
const css = computed(() => {
  const base = nodeStyle(node, item.value, src.value, {
    freeLayout: parentFree, columns: parentColumns, direction: parentDirection, index,
  })
  if (node.kind === 'image' && editing.value) delete base.clipPath
  if (transition.value) {
    base['--yk-state-time'] = transition.value.duration + 'ms'
    base['--yk-state-easing'] = transition.value.easing
  }
  return buttonState.value ? buttonStyle(base, style.value, buttonState.value) : base
})
const actions = computed(() => (runtime.value && !disabled.value ? interactions(node, style.value) : []))
const hover = computed(() => {
  const effect = transition.value?.effect
  if (effect && effect !== 'inherit') return effect
  return actions.value.find((a) => a.trigger === 'hover')?.effect
})
const click = computed(() => actions.value.find((a) => a.trigger === 'click'))
const controls = computed(() => {
  const action = click.value
  if (action?.action !== 'flow' && action?.action !== 'toggle') return
  const steps = action.action === 'flow' ? action.steps : [{ action: 'toggle', target: action.sectionId }]
  const ids = new Set<string>()
  const opens = new Set<string>()
  let expanded: boolean | undefined
  for (const step of steps) {
    if (step?.action !== 'show' && step?.action !== 'hide' && step?.action !== 'toggle') continue
    const target = canvas.section(step.target)
    if (!target) continue
    ids.add(target.domId)
    if (step.action !== 'hide') opens.add(target.domId)
    expanded = target.expanded
  }
  return {
    ids: [...ids].join(' ') || undefined,
    opens: [...opens].join(' ') || undefined,
    expanded: ids.size === 1 ? expanded : undefined,
  }
})
const href = computed(() => (click.value?.action === 'open' ? click.value.href : undefined))
const interactive = computed(() => {
  if (!runtime.value || href.value) return false
  if (disabled.value || pressed.value !== undefined) return true
  if (!motionOff?.value && node.kind === 'button' && node.motion?.trigger === 'click') return true
  return click.value?.action === 'flow' || click.value?.action === 'navigate' || !!controls.value?.ids
})
const buttonLabel = computed(() => {
  if (text.value.trim()) return text.value
  if (disabled.value) return t('禁用按钮', '停用按鈕', 'Disabled button')
  if (pressed.value !== undefined) return t('切换选中状态', '切換選取狀態', 'Toggle selection')
  if (!click.value && node.motion?.trigger === 'click') return t('播放动效', '播放動效', 'Play animation')
  if (click.value?.action === 'flow') return t('执行操作', '執行操作', 'Run action')
  return controls.value?.ids ? t('切换容器', '切換容器', 'Toggle section') : t('跳转页面', '跳轉頁面', 'Go to page')
})
const layerLabel = computed(() => {
  if (!preview.value) return label.value + (text.value ? '：' + text.value.slice(0, 60) : '')
  if (section.value) return node.name || t('容器', '容器', 'Section')
})

function activate() {
  if (!runtime.value || disabled.value) return
  if (pressed.value !== undefined) selection.value = !pressed.value
  const action = click.value
  if (action?.action === 'flow') canvas.run(action.steps)
  else if (action?.action === 'toggle') canvas.toggle(action.sectionId)
  else if (action?.action === 'navigate') canvas.navigate(action.pageId)
}

// 外链保留原生打开方式和 Enter；仅切换按钮需要补齐空格键的按下、释放行为。
function linkSpace(event: KeyboardEvent) {
  if (pressed.value === undefined || event.isComposing || !runtime.value || !href.value) return
  event.preventDefault()
  if (event.type === 'keyup') (event.currentTarget as HTMLAnchorElement).click()
}

function onSuccess() {
  const action = actions.value.find((item) => item.trigger === 'success')
  if (action?.action === 'flow') canvas.run(action.steps)
}

const broken = ref(false)
watch(src, () => {
  broken.value = false
})

const editor = ref<HTMLElement>()
const textSelection = inject(textSelectionKey, null)
function rememberRange() {
  const el = editor.value
  if (!textSelection || !el || !editing.value || !supportsRichText(node.kind)) return
  const selection = window.getSelection()
  if (!selection?.rangeCount || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) return
  // 行内编辑尚未提交时不可把草稿偏移用于旧原文。
  if (selection.isCollapsed || el.textContent !== node.text) {
    textSelection.value = undefined
    return
  }
  const range = selection.getRangeAt(0)
  const prefix = range.cloneRange()
  prefix.selectNodeContents(el)
  prefix.setEnd(range.startContainer, range.startOffset)
  const start = prefix.toString().length
  textSelection.value = { id: node.id, text: node.text, start, end: start + range.toString().length }
}
const canEdit = computed(() => ['text', 'heading', 'button', 'image', 'form', 'widget'].includes(node.kind))

function focusLayer(target: HTMLElement) {
  const id = target.dataset.nodeId
  if (!id) return
  canvas.select(id)
  target.focus({ preventScroll: true })
}

// 重叠图层按实际绘制顺序循环。只在显式穿透时命中测试，不遍历整棵设计树。
function through(event: MouseEvent | KeyboardEvent) {
  const el = layer.value
  const surface = el?.closest('.yk-canvas-design')
  if (!el || !surface) return
  const box = el.getBoundingClientRect()
  const x = event instanceof MouseEvent ? event.clientX : box.left + box.width / 2
  const y = event instanceof MouseEvent ? event.clientY : box.top + box.height / 2
  const stack = document.elementsFromPoint(x, y).filter((item): item is HTMLElement =>
    item instanceof HTMLElement && item.matches('.yk-canvas-node') &&
    surface.contains(item) && !item.closest('.yk-instance-scope'),
  )
  const current = stack.findIndex((item) => item.classList.contains('yk-canvas-selected'))
  if (stack.length) focusLayer(stack[(current < 0 ? 1 : current + 1) % stack.length])
}
function select(event?: MouseEvent | KeyboardEvent) {
  if (preview.value || editing.value) return
  const extend = event?.shiftKey || event?.ctrlKey || event?.metaKey
  if (event?.altKey && !extend) return through(event)
  canvas.select(node.id, extend)
}
function context(event: MouseEvent) {
  if (preview.value || editing.value) return
  event.preventDefault()
  canvas.context(node.id, event)
}

async function begin(event?: MouseEvent) {
  if (preview.value || event?.altKey) return
  if (node.kind === 'section') {
    const first = layer.value?.querySelector<HTMLElement>(':scope > .yk-canvas-node')
    if (first) focusLayer(first)
    return
  }
  if (preview.value || !canEdit.value || editing.value || locked.value) return
  if (!selected.value || canvas.props.multiple?.length) select()
  canvas.edit(layer.value)
  await nextTick()
  if (!editor.value) return
  editor.value.focus({ preventScroll: true })
  window.getSelection()?.selectAllChildren(editor.value)
  rememberRange()
}

function finish(save: boolean, restoreFocus = false) {
  if (!editing.value || !editor.value) return
  // 清空可编辑区域后浏览器可能留下一个用于放置光标的 br。
  const text = save && editor.value.textContent ? editor.value.innerText.replace(/\r\n?/g, '\n') : ''
  if (!save && textSelection) textSelection.value = undefined
  canvas.edit()
  if (save && text !== node.text) {
    if (node.textRuns?.length) canvas.change(node.id, text, editTextRuns(node.text, text, node.textRuns))
    else canvas.change(node.id, text)
  }
  // 编辑期间外层没有 tabindex，须等图层恢复可聚焦后再交回焦点。
  if (restoreFocus) nextTick(() => layer.value?.focus({ preventScroll: true }))
}

function onKey(event: KeyboardEvent) {
  if (preview.value || event.isComposing) return
  const key = event.key
  if (editing.value) {
    if (key === 'Escape' || (key === 'Enter' && !event.shiftKey)) {
      event.preventDefault()
      finish(key !== 'Escape', true)
    }
    return
  }
  if (event.target !== layer.value || event.defaultPrevented) return
  if (!['Enter', ' ', 'F2', 'Escape'].includes(key) || canvasKeysBlocked(document)) return
  if (key === 'Enter' && node.kind === 'section' && selected.value && !canvas.props.multiple?.length &&
      !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) begin()
  else if (key === 'Enter' || key === ' ') select(event)
  else if (key === 'F2' && canEdit.value) begin()
  else if (key === 'Escape') canvas.select(null)
  else return
  event.preventDefault()
  event.stopPropagation()
}

onBeforeUnmount(() => {
  if (editing.value) canvas.edit()
})
</script>

<template>
  <div
    v-show="section?.expanded !== false"
    v-motion="playback()"
    :id="section?.domId"
    ref="layer"
    class="yk-canvas-node"
    :class="[
      'yk-canvas-' + node.kind,
      {
        'yk-canvas-selected': selected,
        'yk-canvas-additional': !preview && !selected && canvas.additional.has(node.id),
        'yk-canvas-editing': editing,
      },
    ]"
    :data-locked="(!preview && locked) || undefined"
    :data-hover="motionOff ? undefined : hover"
    :data-transition="transition ? '' : undefined"
    :data-button-state="buttonState"
    :data-node-id="node.id"
    :data-flow="flow"
    :data-columns="flow === 'grid' ? style.columns : undefined"
    :data-width-mode="item.widthMode"
    :data-height-mode="item.heightMode"
    :data-column-span="parentColumns && css.gridColumn ? item.columnSpan : undefined"
    :data-label="(node.name || label) + (locked ? ' · 已锁定' : '')"
    :style="css"
    :draggable="!preview && !locked && !canvas.editPath.has(node.id) && !(parentFree && selected)"
    :tabindex="section ? -1 : preview || editing ? undefined : 0"
    :role="!preview || section ? 'group' : node.kind === 'heading' ? 'heading' : undefined"
    :aria-level="preview && node.kind === 'heading' ? 2 : undefined"
    :aria-label="layerLabel"
    :aria-current="selected || undefined"
    @click.stop="select"
    @contextmenu.stop="context"
    @dblclick.stop="begin"
    @keydown="onKey"
  >
    <CanvasLayerList v-if="node.kind === 'section'">
      <!-- 子项沿用不可变快照；父级锁定、布局或列数变化时仍须重算子项位置。 -->
      <CanvasNode
        v-for="(child, childIndex) of node.children"
        :key="child.id"
        v-memo="[child, locked, flow, style.columns]"
        :node="child"
        :canvas="canvas"
        :parent-locked="locked"
        :parent-free="flow === 'free'"
        :parent-columns="flow === 'grid' ? style.columns : undefined"
        :parent-direction="flow === 'row' ? 'row' : undefined"
        :index="flow === 'free' ? childIndex : undefined"
      />
    </CanvasLayerList>
    <InstanceView v-else-if="node.kind === 'instance'" :key="canvas.props.page.id" :node="node" :canvas="canvas" />
    <hr v-else-if="node.kind === 'divider'" class="yk-canvas-rule" />
    <template v-else-if="node.kind === 'image' && !editing">
      <img
        v-if="src && !broken"
        :key="src"
        class="yk-canvas-photo"
        :style="photoStyle(style)"
        :src="src"
        :alt="text"
        :draggable="false"
        decoding="async"
        @error="broken = true"
      />
      <div v-else class="yk-canvas-missing" role="img" :aria-label="text || t('暂无图片', '暫無圖片', 'No image')">
        <IconImage class="yk-canvas-symbol" aria-hidden="true" />
      </div>
    </template>
    <template v-else-if="canEdit">
      <span
        v-if="editing"
        ref="editor"
        class="yk-canvas-copy yk-canvas-input"
        contenteditable="plaintext-only"
        role="textbox"
        aria-multiline="true"
        :aria-label="node.kind === 'image' ? '图片替代文本' : label"
        @blur="finish(true)"
        @pointerup="rememberRange"
        @keyup="rememberRange"
        @input="rememberRange"
        @dragstart.prevent.stop
        >{{ node.text }}</span
      >
      <span
        v-else-if="node.kind !== 'form' || text || !preview"
        class="yk-canvas-copy"
        :role="preview && node.kind === 'form' ? 'heading' : undefined"
        :aria-level="preview && node.kind === 'form' ? 2 : undefined"
        :aria-hidden="interactive || href ? true : undefined"
      >
        <template v-if="parts">
          <span v-for="part in parts" :key="part.start" class="yk-canvas-run" :style="part.style">{{ part.text }}</span>
        </template>
        <template v-else>{{ text }}</template>
      </span>
      <!-- 由作品决定文字排版和外观，预览仅增加覆盖整个按钮的原生交互区域。 -->
      <NButton
        v-if="interactive"
        text
        native-focus-behavior
        class="yk-canvas-link"
        :disabled="disabled"
        :aria-label="buttonLabel"
        :aria-pressed="pressed"
        :aria-controls="controls?.ids"
        :aria-expanded="controls?.expanded"
        :data-opens="controls?.opens"
        @click.stop="activate"
      />
      <a
        v-else-if="href"
        class="yk-canvas-link"
        :href="href"
        :role="pressed !== undefined ? 'button' : undefined"
        :aria-pressed="pressed"
        :aria-label="text.trim() ? text : t('打开链接', '開啟連結', 'Open link')"
        target="_blank"
        rel="noopener noreferrer"
        @click="activate"
        @keydown.space="linkSpace"
        @keyup.space="linkSpace"
      ></a>
    </template>
    <!-- 切换模式时销毁试填数据；编辑态只让外层图层接收选择和拖动。 -->
    <div
      v-if="node.kind === 'booking' || node.kind === 'form' || node.kind === 'widget'"
      :key="preview ? 'preview' : 'design'"
      class="yk-canvas-embed"
      :inert="!preview"
    >
      <component :is="liveBooking ?? BookingPreview" v-if="node.kind === 'booking'" :device="canvas.props.device" />
      <FormBlock v-else-if="node.form" :form-id="node.id" :config="node.form" :preview="preview" @success="onSuccess" />
      <WidgetBlock
        v-else-if="node.widget"
        :config="node.widget"
        :assets="canvas.props.assets"
        :preview="preview"
      />
    </div>
  </div>
</template>

<style scoped>
/* 画布的 all: unset 会覆盖 Chromium 从 draggable 属性得出的原生拖动样式。 */
.yk-canvas-node[draggable='true'] {
  -webkit-user-drag: element;
}
.yk-canvas-section[tabindex='-1']:focus-visible {
  outline: 2px solid var(--yk-guide);
  outline-offset: -2px;
}
.yk-canvas-button[data-button-state='hover'] {
  color: var(--yk-button-ink);
  background-color: var(--yk-button-bg);
  background-image: var(--yk-button-image);
}
.yk-canvas-button[data-button-state='hover']:has(> .yk-canvas-link:focus-visible) {
  color: var(--yk-button-hover-ink);
  background-color: var(--yk-button-hover-bg);
  background-image: var(--yk-button-hover-image);
}
@media (hover: hover) {
  .yk-canvas-button[data-button-state='hover']:hover {
    color: var(--yk-button-hover-ink);
    background-color: var(--yk-button-hover-bg);
    background-image: var(--yk-button-hover-image);
  }
}
/* 保留未配置按钮的原有悬停蒙层；状态色不再叠加半透明白色。 */
.yk-canvas-button[data-button-state] > .yk-canvas-link:hover {
  background-color: transparent;
}
.yk-canvas-button[data-button-state='selected'] > .yk-canvas-copy {
  text-decoration: underline;
  text-underline-offset: 0.16em;
}
.yk-canvas-button[data-button-state='disabled'] > .yk-canvas-link {
  cursor: not-allowed;
}
@media (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='reduce']) .yk-canvas-node[data-transition] {
    transition-property: transform, filter, background-color, color, border-color, box-shadow;
    transition-duration: var(--yk-state-time);
    transition-timing-function: var(--yk-state-easing);
  }
}
:root[data-motion='reduce'] .yk-canvas-node[data-hover] {
  transform: none;
  filter: none;
  transition: none;
}
</style>
