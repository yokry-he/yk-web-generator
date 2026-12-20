<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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
  IconSelectAll,
  IconLock,
  IconUnlock,
  IconDown,
  IconEye,
  IconLaunch,
  IconStorage,
  IconLayers,
  IconMobile,
  IconRedo,
  IconSave,
  IconSettings,
  IconUndo,
} from '@arco-design/web-vue/es/icon'
import { projectLink, saveError, saving } from '../studio'
import { accountMode, uploadBudget } from '../repository'
import Tool from '../Tool.vue'
import { labels } from './canvasStyle'
import { makeInstance } from './instances'
import { reusableCatalog } from './reusableCatalog'
import InstancePanel from './InstancePanel.vue'
import CanvasSettings from './CanvasSettings.vue'
import CanvasRulers from './CanvasRulers.vue'
import CanvasMeasure from './CanvasMeasure.vue'
import { DesignSources } from './designSystem'
import type { Guide } from './transformRulers'
import type { DesignNode, Device, InstanceText, NodeKind, Variable, WidgetKind } from './model'
import { cloneForPaste, makeNode } from './engine'
import { makeWidget, widgetLabels } from './widgets'
import LayerActions from './LayerActions.vue'
import TransformOverlay from './TransformOverlay.vue'
import type { BlockKind } from './presets'
import { mergeMedia, useAssets } from './assets'
import { useDocument } from './useDocument'
import { useCanvasView } from './useCanvasView'
import { useLayerDistance } from './useLayerDistance'
import { provideWidgetFocus } from './useWidgetFocus'
import { useNudge } from './useNudge'
import InspectorPanel from './InspectorPanel.vue'
import LayerPanel from './LayerPanel.vue'
import CanvasSurface from './CanvasSurface.vue'
import './designer.css'

const route = useRoute()
const DataPanel = defineAsyncComponent(() => import('./DataPanel.vue'))
const BlockPicker = defineAsyncComponent(() => import('./BlockPicker.vue'))
const MediaPanel = defineAsyncComponent(() => import('./MediaPanel.vue'))
const ReusablePanel = defineAsyncComponent(() => import('./ReusablePanel.vue'))
const VariantPanel = defineAsyncComponent(() => import('./VariantPanel.vue'))
const ArrangePanel = defineAsyncComponent(() => import('./ArrangePanel.vue'))
const LayoutAudit = defineAsyncComponent(() => import('./LayoutAudit.vue'))
const message = useMessage()
const router = useRouter()
const device = ref<Device>(window.innerWidth < 700 ? 'mobile' : 'desktop')
const {
  project,
  doc,
  page,
  selectedId,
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
const builtin = useAssets()
const selectedSource = computed(() => (node.value?.sourceId ? sources.value.get(node.value.sourceId) : undefined))
const media = computed(() => doc.value?.media)
const assets = computed(() => mergeMedia(builtin.value, media.value))
const small = useMediaQuery('(max-width: 1199px)')
const compact = useMediaQuery('(max-width: 500px)')
const sheet = ref<HTMLElement>()
const snap = ref(true)
const direct = ref(false)
const rulers = ref(false)
const measuring = ref(false)
const guideSets = ref(new Map<string, Guide[]>())
const scope = computed(() => page.value?.id + ':' + device.value)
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
  if (width !== null) device.value = width <= 700 ? 'mobile' : width <= 1024 ? 'tablet' : 'desktop'
}
const { width: available } = useElementSize(viewport)
const paperWidth = computed(
  () =>
    manualWidth.value ??
    (device.value === 'mobile'
      ? Math.min(390, available.value)
      : device.value === 'tablet'
        ? 768
        : Math.max(600, available.value)),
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
const comparison = useLayerDistance(sheet, zoom, () =>
  !preview.value && !inline.value && !measuring.value && !panning.value && count.value === 1,
)
const activeName = computed(() => {
  const current = node.value
  if (count.value > 1) return '已选 ' + count.value + ' 层'
  if (!current) return ''
  if (current.kind === 'instance') return current.name || selectedSource.value?.name || labels.instance
  return current.name || (current.widget ? widgetLabels[current.widget.kind] : labels[current.kind])
})
const editable = computed(() => !locked.value && count.value <= 1)
provideWidgetFocus(
  () => page.value?.id,
  () => (!preview.value && editable.value ? node.value : undefined),
)
function context(id: string, event: MouseEvent) {
  if (!multiple.value.includes(id)) select(id)
  actions.value?.open(event)
}
function mark(value: boolean) {
  if (node.value && editable.value && execute({ type: 'patch', id: node.value.id, patch: { reusable: value } }))
    message.success(value ? '已加入项目组件库' : '已取消复用')
}
function action(key: string) {
  switch (key) {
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
        :sources="sources"
        :variables="doc.variables"
        :selected-id="selectedId"
        :multiple="multiple"
        @widget="addWidget"
        @select="choose"
        @navigate="switchPage"
        @insert="add"
        @block="addBlock"
        @page-command="execute"
      />
    </LeftTemplate>
    <RightTemplate>
      <div v-if="node && position && doc && page" class="design-properties">
        <div class="design-properties-title">
          <strong class="truncate">{{ activeName }}</strong>
          <div class="design-tools">
            <Tool
              v-if="count === 1"
              :label="node.locked ? '解锁图层' : '锁定图层'"
              :disabled="!!parentLock"
              @click="operate('lock')"
              ><IconUnlock v-if="node.locked" /><IconLock v-else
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
            <ArrangePanel
              :nodes="selected"
              :viewport="viewport"
              :device="device"
              :zoom="zoom"
              :locked="locked"
              :sources="sources"
              @command="execute"
            />
            <NButton type="primary" :disabled="locked" @click="action('group')">组合图层</NButton>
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
          :variables="doc.variables ?? []"
          :assets="assets"
          @patch="patch"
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
      <div class="design-tools design-devices">
        <template v-if="!preview">
          <Tool label="撤销" :disabled="!canUndo" @click="rewind('undo')"><IconUndo /></Tool>
          <Tool label="重做" :disabled="!canRedo" @click="rewind('redo')"><IconRedo /></Tool>
          <i class="design-rule" />
        </template>
        <NDropdown v-else trigger="click" :options="pageOptions" @select="navigate">
          <NButton quaternary aria-label="预览页面" class="design-page-picker"
            ><span class="design-page-name truncate">{{ page.name }}</span
            ><IconDown
          /></NButton>
        </NDropdown>
        <div class="design-tools segment">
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
      <div class="design-tools design-actions">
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
    <NAlert v-if="saveError" type="error" :show-icon="false" role="alert">
      {{
        !accountMode && saveError === 'writeFailed'
          ? '本机写入失败，请检查浏览器存储空间和权限后重试。'
          : $t(saveError)
      }}
      <NButton size="small" @click="backup">下载副本</NButton>
      <NButton v-if="saveError !== 'conflict'" size="small" :loading="saving" @click="flush">重试保存</NButton>
    </NAlert>
    <div class="design-body">
      <aside v-if="!preview && !small && !focus && left" class="design-left" aria-label="页面与图层">
        <LeftPanel />
      </aside>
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
          <span class="design-path truncate"
            ><template v-if="multiMode || multiple.length">已选 {{ count }} 层</template
            ><template v-else
              >{{ page.name }}<template v-if="node"> / {{ activeName }}</template></template
            ></span
          >
          <Tool v-if="!compact" label="平移画布" :aria-pressed="hand" @click="hand = !hand"
            ><IconDragArrow
          /></Tool>
          <Tool label="多选图层" :aria-pressed="multiMode" @click="toggleMultiple"><IconSelectAll /></Tool>
          <CanvasSettings
            v-model:direct="direct"
            v-model:rulers="rulers"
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
            @audit="audit = true"
          />
          <LayerActions
            ref="actions"
            :node="node"
            :count="count"
            :parent-lock="parentLock"
            :locked="locked"
            :can-paste="canPaste"
            :can-paste-style="canPasteStyle"
            :first="position?.index === 0"
            :last="position?.index === siblings.length - 1"
            @action="action"
            @rename="patch({ name: $event })"
          />
          <Tool
            v-if="!small"
            :label="focus ? '退出专注模式' : '专注模式'"
            :aria-pressed="focus"
            @click="focus = !focus"
            ><IconFullscreenExit v-if="focus" /><IconFullscreen v-else
          /></Tool>
          <Tool
            label="属性面板"
            :aria-expanded="small ? drawer === 'right' : right && !focus"
            @click="toggle('right')"
            ><IconSettings
          /></Tool>
        </div>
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
              'sheet-custom': manualWidth !== null,
            }"
            :style="{ zoom: zoom / 100, width: available ? paperWidth + 'px' : undefined }"
          >
            <CanvasSurface
              :page="page"
              :sources="sources"
              :variables="doc.variables"
              :selected-id="selectedId"
              :multiple="multiple"
              :preview="preview"
              :device="device"
              :assets="assets"
              @select="selectLayer"
              @context="context"
              @command="execute"
              @insert="insert"
              @navigate="navigate"
            >
              <BlockPicker :image="assets.hero" @block="addBlock" @blank="add('section')" />
            </CanvasSurface>
            <TransformOverlay
              v-if="!preview && editable && node && !inline && !measuring"
              :key="node.id + device"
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
      <aside v-if="!preview && !small && !focus && right" class="design-right" aria-label="属性">
        <RightPanel />
      </aside>
    </div>
    <!-- 桌面侧栏和移动抽屉会互相替换，保留同一编辑组件及其未应用的弹窗草稿。 -->
    <div v-if="!preview && count === 1 && node && (node.kind === 'instance' || node.reusable)" hidden>
      <Teleport :to="variantTarget" :disabled="!variantTarget">
        <VariantPanel :key="node.id" :node="node" :doc="doc" :locked="locked" @patch="patch" />
      </Teleport>
    </div>
    <DataPanel v-if="editingData" :doc="doc" @close="editingData = false" @apply="applyData" />
    <LayoutAudit
      v-if="audit"
      :page="page"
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
    />
    <ReusablePanel
      v-if="library === 'components'"
      :doc="doc"
      :assets="assets"
      :node="node"
      :locked="!editable"
      @close="library = null"
      @apply="reuse"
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
