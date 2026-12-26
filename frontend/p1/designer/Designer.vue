<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, provide, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Collection } from './collections'
import { createReusableTemplate, useMediaQuery, useElementSize, useEventListener } from '@vueuse/core'
import { NAlert, NButton, NDrawer, NDrawerContent, NDropdown, NEmpty, useMessage } from 'naive-ui'
import {
  IconArrowLeft,
  IconArrowUp,
  IconArrowDown,
  IconClose,
  IconCopy,
  IconDelete,
  IconDesktop,
  IconDragArrow,
  IconApps,
  IconImage,
  IconFullscreen,
  IconFullscreenExit,
  IconExpand,
  IconSelectAll,
  IconLock,
  IconUnlock,
  IconDown,
  IconEye,
  IconPalette,
  IconLaunch,
  IconStorage,
  IconLayers,
  IconMobile,
  IconRedo,
  IconRobot,
  IconSave,
  IconSettings,
  IconUndo,
} from '@arco-design/web-vue/es/icon'
import { account, canEdit, projectLink, saveError, saving } from '../studio'
import { accountMode, uploadBudget } from '../repository'
import Tool from '../Tool.vue'
import { deviceStyle, labels } from './canvasStyle'
import { makeInstance } from './instances'
import { reusableCatalog } from './reusableCatalog'
import InstancePanel from './InstancePanel.vue'
import CanvasSettings from './CanvasSettings.vue'
import { deviceForWidth, deviceWidth } from './responsive'
import CanvasRulers from './CanvasRulers.vue'
import CanvasMeasure from './CanvasMeasure.vue'
import CanvasSelection from './CanvasSelection.vue'
import SelectionPath from './SelectionPath.vue'
import SelectionBatch from './SelectionBatch.vue'
import MotionStagger from './MotionStagger.vue'
import { DesignSources } from './designSystem'
import type { Guide } from './transformRulers'
import type { Command, DesignNode, Device, InstanceText, NodeKind, Variable, WidgetKind } from './model'
import type { CreationTask } from './creationPlan'
import type { LayoutIssue } from './layoutAudit'
import { createJournal, journalKey } from './proposalJournal'
import { quickTasks, selectionIssue, selectionLabel, type QuickSelection, type QuickTask } from './selectionQuickAi'
import { cloneForPaste, makeNode } from './engine'
import type { planProjectTheme } from './projectTheme'
import { makeWidget, widgetLabels } from './widgets'
import LayerActions from './LayerActions.vue'
import TransformOverlay from './TransformOverlay.vue'
import type { BlockKind } from './presets'
import { mergeMedia, useAssets } from './assets'
import { useDocument } from './useDocument'
import { useCanvasView } from './useCanvasView'
import { useDesignerPanels } from './useDesignerPanels'
import PanelDivider from './PanelDivider.vue'
import DesignerCommands from './DesignerCommands.vue'
import type { DesignerCommand } from './designerCommands'
import { useLayerDistance } from './useLayerDistance'
import { provideWidgetFocus } from './useWidgetFocus'
import { useNudge } from './useNudge'
import InspectorPanel from './InspectorPanel.vue'
import { layoutWorkspaceKey } from './layoutWorkspace'
import { textSelectionKey, type TextSelection } from './richText'
import LayerPanel from './LayerPanel.vue'
import CanvasSurface from './CanvasSurface.vue'
import PresentedPage from './PresentedPage.vue'
import './designer.css'

const route = useRoute()
const DataPanel = defineAsyncComponent(() => import('./DataPanel.vue'))
const DatasetEditor = defineAsyncComponent(() => import('./DatasetEditor.vue'))
const WritingReview = defineAsyncComponent(() => import('./WritingReview.vue'))
const journal = createJournal()
provide(journalKey, journal)
const assistant = ref<HTMLElement>()
const pinned = ref(false)
const dockEpoch = ref(0)
const creation = shallowRef<{ task: CreationTask | 'theme' | 'reference'; quick?: QuickSelection; repair?: LayoutIssue['kind'] } | null>(null)
function openCreation() {
  if (pinned.value) return closeCreation()
  const task = !count.value ? 'pages' : node.value?.kind === 'button' || node.value?.kind === 'form' ? 'flow' : 'redesign'
  creation.value = { task }
}
const BlockPicker = defineAsyncComponent(() => import('./BlockPicker.vue'))
const MediaPanel = defineAsyncComponent(() => import('./MediaPanel.vue'))
const ReusablePanel = defineAsyncComponent(() => import('./ReusablePanel.vue'))
const VariantPanel = defineAsyncComponent(() => import('./VariantPanel.vue'))
const ArrangePanel = defineAsyncComponent(() => import('./ArrangePanel.vue'))
const LayoutAudit = defineAsyncComponent(() => import('./LayoutAudit.vue'))
const CanvasMinimap = defineAsyncComponent(() => import('./CanvasMinimap.vue'))
const CanvasCopyDrag = defineAsyncComponent(() => import('./CanvasCopyDrag.vue'))
const BreakpointPreview = defineAsyncComponent(() => import('./BreakpointPreview.vue'))
const ResponsiveSettings = defineAsyncComponent(() => import('./ResponsiveSettings.vue'))
const responsiveOpen = ref(false)
const compareOpen = ref(false)
const BoardOverview = defineAsyncComponent(() => import('./BoardOverview.vue'))
const boardsOpen = ref(false)
const ThemeWorkbench = defineAsyncComponent(() => import('./ThemeWorkbench.vue'))
const themeOpen = ref(route.query.panel === 'theme')
const themeTrigger = ref<InstanceType<typeof NButton>>()
function closeTheme() {
  themeOpen.value = false
  if (route.query.panel === 'theme') void router.replace({ query: { ...route.query, panel: undefined } })
  nextTick(() => themeTrigger.value?.$el.focus())
}
async function submitTheme({ edit }: ReturnType<typeof planProjectTheme>) {
  if (!execute(edit)) return false
  if (await flush()) message.success('项目主题已保存')
  else message.warning('主题已应用到画布，项目尚未保存')
  return true
}
const message = useMessage()
const router = useRouter()
const device = ref<Device>('desktop')
const {
  project,
  doc,
  page,
  layerIndex,
  selectedId,
  mixed,
  selectMany,
  select,
  locked,
  parentLock,
  multiple,
  selected,
  canPaste,
  sources,
  copyStyle,
  pasteStyle,
  canPasteStyle,
  duplicateLayers,
  copyOrigin,
  copy,
  paste,
  operate,
  node,
  position,
  siblings,
  canUndo,
  canRedo,
  preview,
  viewport,
  inline,
  dirty,
  flush,
  backup,
  navigate,
  reveal,
  rewind,
  execute,
  insert,
  insertNode,
  insertBlock,
  move,
  patch,
} = useDocument(String(route.params.id), device)
const limits = computed(() => doc.value?.breakpoints)
device.value = deviceForWidth(window.innerWidth, limits.value)
const builtin = useAssets()
const noVariables: Variable[] = []
const selectedSource = computed(() => (node.value?.sourceId ? sources.value.get(node.value.sourceId) : undefined))
const media = computed(() => doc.value?.media)
const assets = computed(() => mergeMedia(builtin.value, media.value))
const small = useMediaQuery('(max-width: 1199px)')
const compact = useMediaQuery('(max-width: 500px)')
const sheet = ref<HTMLElement>()
const snap = ref(true)
const direct = ref(false)
const rulers = ref(false)
const minimap = ref(false)
const measuring = ref(false)
const guideSets = ref(new Map<string, Guide[]>())
const scope = computed(() => page.value?.id + ':' + device.value)
const textSelection = ref<TextSelection>()
provide(textSelectionKey, textSelection)
watch([selectedId, scope, preview, () => node.value?.text], () => { textSelection.value = undefined })
const guides = computed({
  get: () => guideSets.value.get(scope.value) ?? [],
  set: (next: Guide[]) => guideSets.value.set(scope.value, next),
})
const tokens = computed(() => sources.value instanceof DesignSources ? sources.value.tokens : undefined)
const audit = ref(false)
const manualWidth = ref<number | null>(null)
function chooseDevice(next: Device) {
  device.value = next
  manualWidth.value = null
}
function resizeCanvas(width: number | null) {
  manualWidth.value = width
  if (width !== null) device.value = deviceForWidth(width, limits.value)
}
watch(limits, () => resizeCanvas(manualWidth.value))
const { width: available } = useElementSize(viewport)
const paperWidth = computed(
  () =>
    manualWidth.value ??
    (device.value === 'mobile'
      ? deviceWidth('mobile', Math.min(390, available.value), limits.value)
      : device.value === 'tablet'
        ? deviceWidth('tablet', 768, limits.value)
        : Math.max(limits.value ? limits.value.tablet + 1 : 600, available.value)),
)
const { zoom, zooms, fitting, changeZoom, hand, panning, dragging } = useCanvasView({
  viewport,
  sheet,
  available,
  paperWidth,
  preview,
  selected: computed(() => !!node.value),
})
const drawer = ref<'left' | 'right' | null>(null)
const left = ref(true)
const right = ref(true)
const editingData = ref(false)
const library = ref<'media' | 'components' | null>(null)
const budget = computed(() => {
  if (library.value !== 'media' || !accountMode || !project.value || !doc.value) return
  return uploadBudget({ ...project.value, design: doc.value, pages: doc.value.pages.map((p) => p.name) })
})
const focus = ref(false)
const multiMode = ref(false)
watch(compact, () => (hand.value = false))
watch([preview, scope, manualWidth, inline], () => {
  measuring.value = false
})
watch(hand, (active) => {
  if (active) measuring.value = false
})
function toggleMeasure() {
  if (hand.value) hand.value = false
  multiMode.value = false
  measuring.value = !measuring.value
}
function endMeasure() {
  measuring.value = false
  focusSelection()
}
function focusSelection() {
  const target = sheet.value?.querySelector<HTMLElement>('.yk-canvas-selected')
    ?? sheet.value?.querySelector<HTMLElement>('.yk-canvas-design')
  target?.focus({ preventScroll: true })
}
useNudge({
  viewport,
  selected,
  multiple,
  locked,
  preview,
  inline,
  device,
  zoom,
  sources,
  execute,
  blocked: () => measuring.value || panning.value || audit.value || !!library.value || editingData.value || !!drawer.value,
})
watch([preview, () => page.value?.id], () => {
  multiMode.value = false
})
function toggleMultiple() {
  hand.value = false
  measuring.value = false
  multiMode.value = !multiMode.value
}
function clearSelection() {
  select(null)
  multiMode.value = false
}
function selectLayer(id: string | null, extend = false) {
  select(id, multiMode.value || extend)
}
const actions = ref<InstanceType<typeof LayerActions>>()
const count = computed(() => multiple.value.length || (node.value ? 1 : 0))
const freeParent = computed(() => {
  const parent = position.value?.parent?.node
  return !!parent && !!deviceStyle(parent, device.value).freeLayout
})
const comparison = useLayerDistance(sheet, zoom, () =>
  !preview.value && !inline.value && !measuring.value && !panning.value && count.value ? selected.value : undefined,
)
const activeName = computed(() => {
  const current = node.value
  if (count.value > 1) return '已选 ' + count.value + ' 层'
  if (!current) return ''
  if (current.kind === 'instance') return current.name || selectedSource.value?.name || labels.instance
  if (current.kind === 'section' && current.text) return current.name || current.text
  return current.name || (current.widget ? widgetLabels[current.widget.kind] : labels[current.kind])
})
const editable = computed(() => !locked.value && count.value <= 1)
provide(layoutWorkspaceKey, {
  section: () => editable.value && !preview.value && node.value?.kind === 'section' ? node.value : undefined,
  selected: () => sheet.value?.querySelector<HTMLElement>('.yk-canvas-selected') ?? undefined,
  stackAt: () => limits.value?.stackAt,
  device, direct, execute,
})
// 弹窗独立于会随断点重建的属性栏；切换对象或外部更新时丢弃旧草稿。
const editingDataset = ref(false)
watch([() => node.value?.widget, selectedId, editable, preview], () => {
  editingDataset.value = false
})
provideWidgetFocus(
  () => page.value?.id,
  () => (!preview.value && editable.value ? node.value : undefined),
)
function context(id: string, event: MouseEvent) {
  if (!multiple.value.includes(id)) select(id)
  actions.value?.open(event)
}
const readOnly = computed(() => preview.value || !canEdit.value || !!project.value?.archived)
watch([() => account.value?.user.id, () => project.value?.id, canEdit], () => {
  creation.value = null
  pinned.value = false
  journal.clear()
})
function repairLayout(issue: LayoutIssue) {
  if (readOnly.value || !page.value || (creation.value && !pinned.value) || !layerIndex.value.has(issue.id)) return
  locate(page.value.id, issue.id)
  openQuick('redesign', issue.kind)
}
function openQuick(task: QuickTask, repair?: LayoutIssue['kind']) {
  if ((creation.value && !pinned.value) || !doc.value || !page.value) return
  if (readOnly.value) return message.info('当前为只读状态，无法修改选区')
  const items = selected.value
  const issue = selectionIssue(items, layerIndex.value)
  if (issue) return message.info(issue)
  if (pinned.value) {
    pinned.value = false
    dockEpoch.value++
  }
  creation.value = {
    task,
    repair,
    quick: {
      doc: doc.value,
      page: page.value,
      device: device.value,
      selection: items.map((item) => item.id),
      label: selectionLabel(items),
    },
  }
}
function pinAssistant() {
  if (small.value || !creation.value || creation.value.quick) return
  pinned.value = true
}
function openTask(task: CreationTask) {
  if (pinned.value) {
    if (creation.value?.task === task) return
    dockEpoch.value++
  }
  creation.value = { task }
}
// 文档是不可变快照。只在固定时订阅选区，退出旧会话以中止在途请求。
watch(() => pinned.value ? [doc.value, scope.value, selectedId.value, multiple.value] : null,
  (current, previous) => {
    if (current && previous && current.some((part, i) => part !== previous[i])) dockEpoch.value++
  })
watch([small, preview, focus], () => {
  if (!pinned.value) return
  if (preview.value || focus.value) closeCreation()
  else if (small.value) pinned.value = false
})
function closeCreation() {
  if (pinned.value) {
    pinned.value = false
    nextTick(() => designBody.value?.querySelector<HTMLButtonElement>('[aria-label="AI 创作"]')?.focus({ preventScroll: true }))
  }
  const quick = creation.value?.quick
  creation.value = null
  if (quick && !preview.value) nextTick(focusSelection)
}
function mark(value: boolean) {
  if (node.value && editable.value && execute({ type: 'patch', id: node.value.id, patch: { reusable: value } }))
    message.success(value ? '已加入项目组件库' : '已取消复用')
}
function action(key: string) {
  switch (key) {
    case 'quickBold':
    case 'quickAlign': {
      const layer = node.value
      if (!layer || !editable.value || readOnly.value || !['heading', 'text', 'button'].includes(layer.kind)) return
      const field = device.value === 'desktop' ? 'style' : device.value
      const current = deviceStyle(layer, device.value)
      const next = { ...layer[field] }
      if (key === 'quickBold') {
        if (layer.tokenRefs?.some((ref) => ref.field === 'weight')) return
        next.weight = (current.weight ?? (layer.kind === 'heading' ? 700 : 400)) >= 600 ? 400 : 700
      } else {
        next.textAlign = current.textAlign === 'center' ? 'right' : current.textAlign === 'right' ? 'left' : 'center'
      }
      return patch({ [field]: next })
    }
    case 'enter':
      if (node.value?.children.length) reveal(node.value.children[0].id)
      return
    case 'ancestor':
      if (position.value?.parent) reveal(position.value.parent.node.id)
      return
    case 'fitSelection':
      return changeZoom('selection')
    case 'writing':
      return openTask('writing')
    case 'copy':
      return copy()
    case 'paste':
      return paste()
    case 'copyStyle':
      return copyStyle()
    case 'pasteStyle':
      return pasteStyle()
    case 'up':
      return move(-1)
    case 'down':
      return move(2)
    case 'parent':
      return parentLock.value && reveal(parentLock.value.id)
    case 'mark':
      return mark(!node.value?.reusable)
    case 'link':
      if (node.value?.reusable) linkInstance(node.value)
      return
    case 'source': {
      const source = doc.value && reusableCatalog(doc.value).sources.get(node.value?.sourceId ?? '')
      if (source) locate(source.page.id, source.node.id)
      return
    }
    case 'detach':
      if (editable.value && node.value?.kind === 'instance' && execute({ type: 'detach', id: node.value.id })) {
        message.success('已解除关联，当前图层可独立编辑')
      }
      return
    case 'lock':
    case 'duplicate':
    case 'remove':
    case 'group':
    case 'ungroup':
      multiMode.value = false
      return operate(key)
  }
}
function addWidget(kind: WidgetKind) {
  if (insertNode(makeWidget(kind))) drawer.value = null
}
function addShape() {
  const shape = makeNode('section')
  shape.text = '矢量形状'
  shape.style = {
    shapeMask: 'polygon', background: '#147d72', widthMode: 'fixed', widthPx: 160, heightMode: 'fixed', heightPx: 160,
  }
  if (insertNode(shape)) drawer.value = null
}
function reuse(source: DesignNode) {
  if (page.value && editable.value && insertNode(cloneForPaste(source, page.value))) library.value = null
}
function linkInstance(source: DesignNode) {
  if (!editable.value || !sources.value.has(source.id)) return
  // 选中源或其内部图层时，把实例放在最外层源之后，避免递归引用。
  let anchor = position.value
  let to
  while (anchor) {
    if (anchor.node.reusable) to = { parentId: anchor.parent?.node.id ?? null, index: anchor.index + 1 }
    anchor = anchor.parent
  }
  if (insertNode(makeInstance(source), to)) library.value = null
}
function editTexts(textOverrides: InstanceText[], id: string) {
  if (node.value?.kind === 'instance') patch({ textOverrides }, node.value.id + ':text:' + id)
}
function locate(pageId: string, id: string) {
  multiMode.value = false
  if (page.value?.id !== pageId) navigate(pageId)
  reveal(id)
  drawer.value = null
}
function editBoard(pageId: string, command: Command) {
  if (readOnly.value || !doc.value?.pages.some(p => p.id === pageId)) return false
  if (page.value?.id !== pageId) navigate(pageId)
  return execute(command)
}
function applyImage(asset: string) {
  if (!editable.value) return
  const current = node.value
  let applied = false
  if (current?.kind === 'image') applied = execute({ type: 'patch', id: current.id, patch: { asset } })
  else if (current?.kind === 'section') {
    const key = device.value === 'desktop' ? 'style' : device.value
    applied = execute({
      type: 'patch',
      id: current.id,
      patch: { [key]: { ...current[key], backgroundImage: asset } },
    })
  } else
    applied = insertNode({
      ...makeNode('image'),
      asset,
      text: media.value?.find((item) => item.id === asset)?.name ?? '图片',
    })
  if (applied) library.value = null
}
useEventListener(window, 'keydown', (event) => {
  if (
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !measuring.value &&
    !preview.value &&
    !library.value &&
    !drawer.value &&
    !editingData.value &&
    !document.querySelector('[role="dialog"],[role="menu"]')
  )
    focus.value = false
})
const pageOptions = computed(() => doc.value?.pages.map((p) => ({ key: p.id, label: p.name })) ?? [])
const previewUrl = computed(
  () =>
    router.resolve({
      name: 'preview',
      params: { id: project.value?.id ?? route.params.id, pageId: page.value?.id },
    }).href,
)
function addBlock(kind: BlockKind) {
  if (insertBlock(kind)) drawer.value = null
}
function applyData(variables: Variable[]) {
  if (execute({ type: 'variables', variables })) editingData.value = false
}
function applyModels(collections: Collection[]) {
  if (!readOnly.value) execute({ type: 'collections', collections })
}
const [LeftTemplate, LeftPanel] = createReusableTemplate()
const [RightTemplate, RightPanel] = createReusableTemplate()
const variantTarget = ref<HTMLElement>()
const status = computed(() =>
  saveError.value
    ? '保存失败'
    : inline.value
      ? '编辑中'
      : saving.value
        ? '保存中…'
        : dirty.value
          ? '未保存'
          : accountMode
            ? '已保存 · r' + project.value?.revision
            : '已保存至本机',
)
function choose(id: string, extend = false, origin?: 'search') {
  if (origin === 'search') {
    multiMode.value = false
    reveal(id)
    return
  }
  reveal(id, extend || multiMode.value)
  if (!extend && !multiMode.value) drawer.value = null
}
function switchPage(id: string) {
  navigate(id)
  drawer.value = null
}
function add(kind: NodeKind) {
  insert(kind)
  drawer.value = null
}
function toggle(side: 'left' | 'right') {
  if (pinned.value && side === 'right') {
    closeCreation()
    right.value = true
    focus.value = false
    return
  }
  if (focus.value) {
    focus.value = false
    if (side === 'left') left.value = true
    else right.value = true
    return
  }
  if (small.value) drawer.value = side
  else if (side === 'left') left.value = !left.value
  else right.value = !right.value
}
watch(small, () => {
  drawer.value = null
  focus.value = false
})
const { body: designBody, panels, resize: resizePanel, reset: resetPanels } = useDesignerPanels(
  left,
  computed(() => right.value || pinned.value),
  accountMode ? 'account:' + account.value?.user.id : 'demo',
)
const commands = computed<DesignerCommand[]>(() => [
  { group: '面板', label: '页面与图层', keywords: '左侧栏', run: () => toggle('left') },
  { group: '面板', label: '属性面板', keywords: '右侧栏', run: () => toggle('right') },
  { group: '面板', label: '素材库', keywords: '图片', run: () => (library.value = 'media') },
  { group: '面板', label: '项目组件库', keywords: '复用', run: () => (library.value = 'components') },
  { group: '面板', label: '项目数据', keywords: '变量', run: () => (editingData.value = true) },
  { group: '面板', label: 'AI 创作', keywords: '生成 页面 区块', run: openCreation },
  { group: '面板', label: 'AI 局部重设计', keywords: '改版 风格 样式', run: () => openTask('redesign') },
  { group: '面板', label: 'AI 交互编排', keywords: '动作 条件 按钮 表单', run: () => openTask('flow') },
  ...quickTasks.map(({ key, label }): DesignerCommand => ({
    group: '画布', label: 'AI 选区 · ' + label, keywords: '修改选区', run: () => openQuick(key),
  })),
  { group: '画布', label: '适合宽度', keywords: '缩放 fit', shortcut: 'Shift+1', run: () => changeZoom('fit') },
  { group: '画布', label: '聚焦选区', shortcut: 'Shift+2', disabled: !node.value, run: () => changeZoom('selection') },
  { group: '画布', label: '缩放至 100%', keywords: '原始比例', run: () => changeZoom(100) },
  { group: '画布', label: '桌面端', run: () => chooseDevice('desktop') },
  { group: '画布', label: '平板端', run: () => chooseDevice('tablet') },
  { group: '画布', label: '移动端', keywords: '手机', run: () => chooseDevice('mobile') },
  { group: '画布', label: '布局检查', run: () => (audit.value = true) },
  { group: '画布', label: '多画板', keywords: '页面总览 无限画布 多页', run: () => (boardsOpen.value = true) },
  { group: '画布', label: '响应式断点', keywords: '自定义 阈值 继承 容器', run: () => (responsiveOpen.value = true) },
  { group: '画布', label: rulers.value ? '隐藏标尺' : '显示标尺', run: () => (rulers.value = !rulers.value) },
  {
    group: '面板',
    label: focus.value ? '退出专注模式' : '专注模式',
    disabled: small.value,
    run: () => (focus.value = !focus.value),
  },
  { group: '面板', label: '重置面板宽度', disabled: small.value, run: resetPanels },
  { group: '编辑', label: '撤销', shortcut: 'Mod+Z', disabled: !canUndo.value, run: () => rewind('undo') },
  { group: '编辑', label: '重做', shortcut: 'Mod+Shift+Z', disabled: !canRedo.value, run: () => rewind('redo') },
  { group: '编辑', label: '文案提案', keywords: 'AI 改写 润色', run: () => action('writing') },
  { group: '项目', label: '项目主题', run: () => (themeOpen.value = true) },
  { group: '项目', label: '预览', run: () => (preview.value = true) },
  { group: '画布', label: '多断点对照预览', keywords: '并排 联排 响应式 比较', run: () => (compareOpen.value = true) },
  { group: '项目', label: '保存', shortcut: 'Mod+S', disabled: saving.value || !dirty.value, run: flush },
])
</script>
<template>
  <NEmpty
    v-if="!project || !doc || !page"
    class="empty"
    :description="saveError ? $t(saveError) : '项目不存在、已归档或当前账号没有编辑权限'"
  >
    <template #extra><RouterLink to="/">返回工作台</RouterLink></template>
  </NEmpty>
  <main v-else class="designer" :class="{ 'is-preview': preview }">
    <LeftTemplate>
      <LayerPanel
        v-if="doc && page"
        :pages="doc.pages"
        :page="page"
        :layer-index="layerIndex"
        :sources="sources"
        :variables="doc.variables"
        :selected-id="selectedId"
        :multiple="multiple"
        @widget="addWidget"
        @shape="addShape"
        @select="choose"
        @navigate="switchPage"
        @insert="add"
        @block="addBlock"
        @page-command="execute"
      />
    </LeftTemplate>
    <RightTemplate>
      <div v-if="node && position && doc && page" class="design-properties">
        <div
          v-memo="[activeName, count, locked, !!parentLock, node.locked, position.index === 0, position.index === siblings.length - 1]"
          class="design-properties-title"
        >
          <strong class="truncate">{{ activeName }}</strong>
          <div class="design-tools">
            <Tool
              v-if="count === 1"
              :label="node.locked ? '解锁图层' : '锁定图层'"
              :disabled="!!parentLock"
              @click="operate('lock')"
              ><IconUnlock v-if="node?.locked" /><IconLock v-else
            /></Tool>
            <Tool v-if="count === 1" label="上移" :disabled="locked || position.index === 0" @click="move(-1)"
              ><IconArrowUp
            /></Tool>
            <Tool
              v-if="count === 1"
              label="下移"
              :disabled="locked || position.index === siblings.length - 1"
              @click="move(2)"
              ><IconArrowDown
            /></Tool>
            <Tool label="复制图层" :disabled="locked" @click="operate('duplicate')"><IconCopy /></Tool>
            <Tool label="删除图层" :disabled="locked" @click="operate('remove')"><IconDelete /></Tool>
          </div>
        </div>
        <InstancePanel
          v-if="count === 1 && (node.kind === 'instance' || node.reusable)"
          :key="node.id"
          :node="node"
          :doc="doc"
          :locked="locked"
          @locate="locate"
          @detach="action('detach')"
          @override="patch({ customText: $event }, node.id + ':customText')"
          @texts="editTexts"
        />
        <div v-if="count === 1 && (node.kind === 'instance' || node.reusable)" ref="variantTarget" />
        <div v-if="locked || count > 1" class="design-bulk">
          <template v-if="parentLock">
            <span>父图层已锁定</span>
            <NButton @click="reveal(parentLock.id)">选中父图层</NButton>
          </template>
          <template v-else-if="count > 1">
            <span v-if="locked">选区中包含锁定的图层</span>
            <span v-if="mixed">跨容器选区</span>
            <ArrangePanel
              v-if="!mixed"
              :free="freeParent"
              :nodes="selected"
              :viewport="viewport"
              :device="device"
              :zoom="zoom"
              :locked="locked"
              :sources="sources"
              @command="execute"
            />
            <MotionStagger v-if="!locked" :key="'stagger:' + multiple.join(':')" :nodes="selected" :device="device" @command="execute" />
            <SelectionBatch v-if="!locked" :sources="sources" :key="multiple.join(':')" :nodes="selected" :device="device" @command="execute" />
            <NButton v-if="!mixed" type="primary" :disabled="locked" @click="action('group')">组合图层</NButton>
            <NButton @click="clearSelection">取消选择</NButton>
          </template>
          <NButton v-else @click="operate('lock')">解锁并编辑</NButton>
        </div>
        <InspectorPanel
          v-else
          :key="[node.kind, selectedSource?.kind, device].join(':')"
          :device="device"
          :node="node"
          :source="selectedSource"
          :pages="doc.pages"
          :page="page"
          :variables="doc.variables ?? noVariables"
          :assets="assets"
          @patch="patch"
          @dataset="editingDataset = true"
        />
      </div>
      <NEmpty v-else class="design-no-selection" description="未选择图层" />
    </RightTemplate>
    <header class="design-toolbar">
      <div class="design-file">
        <Tool label="返回项目" @click="router.push(projectLink(project.id))"><IconArrowLeft /></Tool>
        <div class="design-info">
          <strong class="truncate">{{ project.name }}</strong>
          <span class="design-status" role="status">{{ status }}</span>
        </div>
      </div>
      <div class="design-tools design-devices" role="group" aria-label="画布视图">
        <div v-if="!preview" class="design-tools design-history" role="group" aria-label="编辑历史">
          <Tool label="撤销" :disabled="!canUndo" @click="rewind('undo')"><IconUndo /></Tool>
          <Tool label="重做" :disabled="!canRedo" @click="rewind('redo')"><IconRedo /></Tool>
        </div>
        <NDropdown v-else trigger="click" :options="pageOptions" @select="navigate">
          <NButton quaternary aria-label="预览页面" class="design-page-picker"
            ><span class="design-page-name truncate">{{ page.name }}</span
            ><IconDown
          /></NButton>
        </NDropdown>
        <div class="design-tools segment" role="group" aria-label="设备尺寸">
          <Tool label="桌面端" :aria-pressed="device === 'desktop'" @click="chooseDevice('desktop')"
            ><IconDesktop
          /></Tool>
          <Tool label="平板端" :aria-pressed="device === 'tablet'" @click="chooseDevice('tablet')"
            ><IconMobile class="design-tablet-icon"
          /></Tool>
          <Tool label="移动端" :aria-pressed="device === 'mobile'" @click="chooseDevice('mobile')"
            ><IconMobile
          /></Tool>
        </div>
        <NDropdown
          :options="zooms"
          scrollable
          :value="fitting ? 'fit' : zoom"
          trigger="click"
          @select="changeZoom"
        >
          <NButton
            quaternary
            class="design-zoom"
            :class="{ 'is-fitting': fitting }"
            aria-label="画布缩放"
            :title="fitting ? '适合宽度' : '画布缩放'"
            >{{ zoom }}% <IconDown
          /></NButton>
        </NDropdown>
      </div>
      <div class="design-tools design-actions" role="group" aria-label="项目操作">
        <DesignerCommands
          v-if="!preview"
          :commands="commands"
          :blocked="themeOpen || inline || dragging || measuring || !!drawer || !!library || editingData || audit || (!!creation && !pinned)"
        />
        <NButton v-if="!preview" ref="themeTrigger" quaternary aria-label="项目主题" title="项目主题" aria-haspopup="dialog"
          :aria-expanded="themeOpen" @click="themeOpen = true">
          <template #icon><IconPalette /></template><span class="design-action-label">项目主题</span>
        </NButton>
        <Tool v-if="!preview" label="项目数据" @click="editingData = true"><IconStorage /></Tool>
        <Tool
          v-else-if="!dirty && !saving && !saveError"
          tag="a"
          :href="previewUrl"
          target="_blank"
          rel="noopener"
          label="独立预览"
          ><IconLaunch
        /></Tool>
        <NButton :aria-label="preview ? '退出预览' : '预览'" @click="preview = !preview">
          <template #icon><IconClose v-if="preview" /><IconEye v-else /></template
          ><span class="design-action-label">{{ preview ? '退出预览' : '预览' }}</span>
        </NButton>
        <NButton
          v-if="!preview"
          type="primary"
          aria-label="保存"
          :loading="saving"
          :disabled="!dirty && !inline"
          @click="flush"
        >
          <template #icon><IconSave /></template><span class="design-action-label">保存</span>
        </NButton>
      </div>
    </header>
    <ThemeWorkbench v-if="themeOpen" :doc="doc" :page-id="page.id" :assets="assets" :device="device"
      :submit="submitTheme" @close="closeTheme" />
    <ResponsiveSettings
      v-if="responsiveOpen"
      :limits="limits" :node="node" :source="selectedSource" :device="device"
      @apply="execute({ type: 'breakpoints', value: $event })" @close="responsiveOpen = false"
    />
    <BoardOverview v-if="boardsOpen" :project-id="project.id" :doc="doc" :page-id="page.id" :device="device" :assets="assets"
      :read-only="readOnly" :sources="sources" :can-undo="canUndo" :can-redo="canRedo"
      :apply="editBoard" @rewind="rewind" @close="boardsOpen = false"
      @edit="boardsOpen = false; navigate($event)" />
    <BreakpointPreview
      v-if="compareOpen"
      :can-undo="canUndo"
      :can-redo="canRedo"
      @rewind="rewind"
      :return-to-canvas="resizeCanvas"
      :read-only="readOnly"
      :doc="doc"
      :page-id="page.id"
      :device="device"
      :assets="assets"
      :sources="sources"
      @close="compareOpen = false"
    />
    <NAlert v-if="saveError" type="error" :show-icon="false" role="alert">
      {{
        !accountMode && saveError === 'writeFailed'
          ? '本机写入失败，请检查浏览器存储空间和权限后重试。'
          : $t(saveError)
      }}
      <NButton size="small" @click="backup">下载副本</NButton>
      <NButton v-if="saveError !== 'conflict'" size="small" :loading="saving" @click="flush">重试保存</NButton>
    </NAlert>
    <div ref="designBody" class="design-body">
      <template v-if="!preview && !small && !focus && left">
        <aside id="design-left" class="design-left" aria-label="页面与图层" :style="{ width: panels.left.width + 'px' }">
          <LeftPanel />
        </aside>
        <PanelDivider side="left" :size="panels.left" @resize="resizePanel" />
      </template>
      <section class="design-workarea" :class="{ 'with-rulers': rulers && !preview }" aria-label="设计画布">
        <div v-if="!preview" class="design-strip">
          <Tool
            label="页面与图层"
            :aria-expanded="small ? drawer === 'left' : left && !focus"
            @click="toggle('left')"
            ><IconLayers
          /></Tool>
          <Tool label="素材库" @click="library = 'media'"><IconImage /></Tool>
          <Tool label="项目组件库" @click="library = 'components'"><IconApps /></Tool>
          <Tool v-if="!small" label="多画板" @click="boardsOpen = true"><IconExpand /></Tool>
          <Tool label="AI 创作" :aria-pressed="pinned" @click="openCreation"><IconRobot /></Tool>
          <SelectionPath
            :id="selectedId"
            :index="layerIndex"
            :page="page.name"
            :active="activeName"
            :count="count"
            :multi="multiMode"
            @target="reveal"
          />
          <NDropdown
            v-if="node && !readOnly && !inline && !measuring && !panning"
            trigger="click"
            :options="quickTasks"
            :menu-props="() => ({ 'data-canvas-key-scope': '' })"
            @select="openQuick($event)"
          >
            <NButton
              class="design-quick-ai"
              size="small"
              type="primary"
              secondary
              aria-label="AI 修改选区"
              title="AI 修改选区"
              aria-haspopup="menu"
            >
              AI<span class="design-quick-action">修改<IconDown aria-hidden="true" /></span>
            </NButton>
          </NDropdown>
          <Tool class="design-pan" label="平移画布" :aria-pressed="hand" @click="hand = !hand"
            ><IconDragArrow
          /></Tool>
          <Tool label="多选图层" :aria-pressed="multiMode" @click="toggleMultiple"><IconSelectAll /></Tool>
          <CanvasSettings
            v-model:direct="direct"
            v-model:rulers="rulers"
            v-model:minimap="minimap"
            :guide-count="guides.length"
            :measuring="measuring"
            @clear="guides = []"
            @measure="toggleMeasure"
            :width="paperWidth"
            :device="device"
            :custom="manualWidth !== null"
            :snap="snap"
            @snap="snap = $event"
            @resize="resizeCanvas"
            @responsive="responsiveOpen = true"
            @audit="audit = true"
            @boards="boardsOpen = true"
          />
          <LayerActions
            ref="actions"
            :device="device"
            :viewport="!drawer ? viewport : undefined"
            :tools-hidden="inline || measuring || panning"
            :has-parent="!!position?.parent"
            :mixed="mixed"
            :node="node"
            :count="count"
            :parent-lock="parentLock"
            :locked="locked"
            :can-paste="canPaste"
            :can-paste-style="canPasteStyle"
            :first="position?.index === 0"
            :last="position?.index === siblings.length - 1"
            @action="action"
            @quick="openQuick"
            @rename="patch({ name: $event })"
          />
          <Tool
            v-if="!small"
            class="design-focus"
            :label="focus ? '退出专注模式' : '专注模式'"
            :aria-pressed="focus"
            @click="focus = !focus"
            ><IconFullscreenExit v-if="focus" /><IconFullscreen v-else
          /></Tool>
          <Tool
            label="属性面板"
            :aria-expanded="small ? drawer === 'right' : right && !focus && !pinned"
            @click="toggle('right')"
            ><IconSettings
          /></Tool>
        </div>
        <CanvasMinimap
          v-if="minimap && !preview && viewport && sheet"
          :key="'minimap:' + scope"
          :sheet="sheet"
          :viewport="viewport"
          :zoom="zoom"
          @close="minimap = false"
        />
        <div
          ref="viewport"
          class="design-viewport"
          :class="{ 'is-panning': panning, 'is-dragging': dragging }"
          @click.self="clearSelection"
          @focusin="inline = ($event.target as HTMLElement).isContentEditable"
          @focusout="inline = false"
        >
          <div
            ref="sheet"
            class="design-sheet"
            :class="{
              'sheet-mobile': device === 'mobile',
              'sheet-tablet': device === 'tablet',
              'sheet-custom': manualWidth !== null || (device === 'tablet' && paperWidth < 768),
            }"
            :style="{ zoom: zoom / 100, width: available ? paperWidth + 'px' : undefined }"
          >
            <PresentedPage v-if="preview && doc.presentation" :doc="doc" :page="page"
              :device="device" :assets="assets" :sources="sources" @navigate="navigate" />
            <CanvasSurface v-else
              :page="page"
              :drop-document="preview ? undefined : doc"
              :sources="sources"
              :variables="doc.variables"
              :stack-at="limits?.stackAt"
              :selected-id="selectedId"
              :multiple="multiple"
              :preview="preview"
              :device="device"
              :assets="assets"
              @select="selectLayer"
              @duplicate="duplicateLayers"
              @context="context"
              @command="execute"
              @insert="insert"
              @navigate="navigate"
            >
              <BlockPicker :image="assets.hero" @block="addBlock" @blank="add('section')" />
            </CanvasSurface>
            <TransformOverlay
              v-if="!preview && editable && node && !inline && !measuring"
              :key="scope"
              :node="node"
              :source="selectedSource"
              :device="device"
              :zoom="zoom"
              :snap="snap"
              :direct="direct"
              :tokens="tokens"
              :guides="rulers ? guides : undefined"
              @patch="patch"
            />
          </div>
        </div>
        <CanvasCopyDrag
          v-if="!preview && viewport && sheet && !measuring && !panning && !inline && !drawer && !audit && !library && !editingData"
          :key="'copy:' + scope"
          :origin="copyOrigin"
          :viewport="viewport"
          :sheet="sheet"
          :selected="selected"
          :mixed="mixed"
          :zoom="zoom"
          @duplicate="duplicateLayers"
        />
        <CanvasSelection
          v-if="!preview && viewport && sheet"
          :key="scope"
          :sheet="sheet"
          :viewport="viewport"
          :selected="selected"
          :sources="sources"
          :device="device"
          :zoom="zoom"
          :mixed="mixed"
          :multi="multiMode"
          :snap="snap"
          :guides="rulers ? guides : undefined"
          :locked="locked"
          :enabled="!measuring && !panning && !inline && !drawer && !audit && !library && !editingData"
          @select="selectMany"
          @command="execute"
        />
        <CanvasRulers
          v-if="rulers && !preview && sheet && viewport"
          :key="scope"
          v-model="guides"
          :sheet="sheet"
          :viewport="viewport"
          :zoom="zoom"
          @close="rulers = false"
        />
        <CanvasMeasure
          v-if="(measuring || comparison) && !preview && sheet"
          :key="String(measuring)"
          :comparison="comparison"
          :sheet="sheet"
          :zoom="zoom"
          @close="endMeasure"
        />
      </section>
      <template v-if="!preview && !small && (pinned || (!focus && right))">
        <PanelDivider side="right" :size="panels.right" @resize="resizePanel" />
        <aside v-if="pinned" id="design-right" ref="assistant" class="design-right" aria-label="AI 创作助手"
          :style="{ width: Math.max(320, panels.right.width) + 'px' }" />
        <aside v-else id="design-right" class="design-right" aria-label="属性" :style="{ width: panels.right.width + 'px' }">
          <RightPanel />
        </aside>
      </template>
    </div>
    <!-- 桌面侧栏和移动抽屉会互相替换，保留同一编辑组件及其未应用的弹窗草稿。 -->
    <div v-if="!preview && count === 1 && node && (node.kind === 'instance' || node.reusable)" hidden>
      <Teleport :to="variantTarget" :disabled="!variantTarget">
        <VariantPanel :key="node.id" :node="node" :doc="doc" :locked="locked" @patch="patch" />
      </Teleport>
    </div>
    <DataPanel v-if="editingData" :doc="doc" :read-only="readOnly" @close="editingData = false"
      @apply="applyData" @models="applyModels" />
    <WritingReview
      v-if="creation"
      :key="dockEpoch"
      :initial="creation.task"
      :dock="assistant"
      :can-pin="!small && !readOnly"
      :context="pinned ? [page.name, { desktop: '桌面', tablet: '平板', mobile: '手机' }[device], count ? selectionLabel(selected) : '未选择图层'].join(' / ') : ''"
      @pin="pinAssistant"
      @mode="creation.task = $event"
      :quick="creation.quick"
      :repair="creation.repair"
      :read-only="readOnly"
      :device="device"
      :doc="doc"
      :project="project"
      :assets="assets"
      :page="page"
      :selection="selected.map(item => item.id)"
      :execute="execute"
      @close="closeCreation"
    />
    <DatasetEditor
      v-if="editingDataset && editable && node?.widget"
      :collections="doc.collections"
      :config="node.widget"
      @close="editingDataset = false"
      @apply="patch({ widget: $event })"
    />
    <LayoutAudit
      v-if="audit"
      :page="page"
      :doc="doc"
      :execute="execute"
      :read-only="readOnly"
      :assets="assets"
      @repair="repairLayout"
      :device="device"
      :viewport="viewport"
      :zoom="zoom"
      @locate="locate(page.id, $event)"
      @close="audit = false"
    />
    <MediaPanel
      v-if="library === 'media'"
      :doc="doc"
      :assets="assets"
      :upload-budget="budget"
      :can-apply="editable"
      @close="library = null"
      @change="execute({ type: 'media', media: $event })"
      @apply="applyImage"
      @locate="locate"
    />
    <ReusablePanel
      v-if="library === 'components'"
      :page="page" :project="project"
      :doc="doc"
      :assets="assets"
      :node="node"
      :locked="!editable"
      @close="library = null"
      @apply="reuse"
      @locate="locate"
      @link="linkInstance"
      @mark="mark"
    />
    <NDrawer
      :show="!!drawer"
      :placement="drawer === 'left' ? 'left' : 'right'"
      width="min(320px, 92vw)"
      @update:show="drawer = null"
    >
      <NDrawerContent
        :title="drawer === 'left' ? '页面与图层' : '属性'"
        closable
        :body-content-style="{ padding: '0', height: '100%' }"
      >
        <LeftPanel v-if="drawer === 'left'" /><RightPanel v-else-if="drawer === 'right'" />
      </NDrawerContent>
    </NDrawer>
  </main>
</template>
<style scoped>
.design-strip .design-quick-ai {
  flex: none;
  width: 76px;
  height: 34px;
  padding: 0;
}
@media (min-width: 741px) {
  .design-strip:has(.design-quick-ai) {
    gap: 4px;
  }
}
.design-quick-action {
  display: inline-flex;
  align-items: center;
  margin-inline-start: 4px;
  gap: 4px;
}
@media (max-width: 740px) {
  .design-strip .design-quick-ai {
    width: 36px;
  }
  .design-quick-action {
    display: none;
  }
}
@media (min-width: 361px) and (max-width: 389px) {
  .design-strip:has(.design-quick-ai) {
    gap: 0;
  }
  .design-strip .design-quick-ai {
    width: 34px;
  }
  .design-strip:has(.design-quick-ai) .design-path {
    transition-property: none;
    padding-inline: 0;
  }
}
/* 最窄的工具栏保留原有触控尺寸，三项任务仍在图层操作菜单顶部。 */
@media (max-width: 359px) {
  .design-strip .design-quick-ai {
    display: none;
  }
}
</style>
