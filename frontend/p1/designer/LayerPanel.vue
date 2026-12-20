<script setup lang="ts">
import { computed, h, nextTick, ref, shallowReactive, useId, watch, type Component } from 'vue'
import { useElementSize } from '@vueuse/core'
import {
  NButton,
  NEmpty,
  NModal,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NTree,
  type SelectInst,
  type TreeDragInfo,
  type TreeInst,
  type TreeOption,
  type TreeProps,
} from 'naive-ui'
import {
  IconAlignLeft,
  IconApps,
  IconBarChart,
  IconCalendar,
  IconCalendarClock,
  IconDesktop,
  IconDragArrow,
  IconEmail,
  IconEyeInvisible,
  IconFile,
  IconFileImage,
  IconFullscreen,
  IconH1,
  IconImage,
  IconInteraction,
  IconLayers,
  IconLayout,
  IconLink,
  IconLock,
  IconMinus,
  IconPen,
  IconNav,
  IconPlus,
  IconQuestionCircle,
  IconSchedule,
} from '@arco-design/web-vue/es/icon'
import type { Command, DesignNode, DesignPage, NodeKind, Variable, WidgetKind } from './model'
import { radioTheme } from './controls'
import { indexLayers, layerMoves, type LayerMove, type LayerPosition } from './layerMove'
import { useLayerDrag } from './layerMoveDrag'
import { useLayerIsolation } from './layerIsolation'
import { resolveText } from './variables'
import { widgetLabels } from './widgets'
import LayerPageMenu from './LayerPageMenu.vue'
import LayerIsolation from './LayerIsolation.vue'
import LayerSearch from './LayerSearch.vue'

const props = defineProps<{
  pages: DesignPage[]
  page: DesignPage
  layerIndex?: ReturnType<typeof indexLayers>
  selectedId: string | null
  multiple?: string[]
  variables?: Variable[]
  sources?: ReadonlyMap<string, DesignNode>
}>()
const emit = defineEmits<{
  select: [id: string, extend?: boolean, origin?: 'search']
  navigate: [id: string]
  pageCommand: [command: Command]
  insert: [kind: NodeKind]
  widget: [kind: WidgetKind]
  shape: []
  block: [kind: 'hero' | 'features' | 'contact']
}>()

const components: Record<NodeKind, { label: string; icon: Component }> = {
  section: { label: '区块', icon: IconLayout },
  heading: { label: '标题', icon: IconH1 },
  text: { label: '正文', icon: IconAlignLeft },
  image: { label: '图片', icon: IconImage },
  button: { label: '按钮', icon: IconInteraction },
  form: { label: '表单', icon: IconSchedule },
  booking: { label: '预约', icon: IconCalendarClock },
  divider: { label: '分隔线', icon: IconMinus },
  widget: { label: '组件', icon: IconApps },
  instance: { label: '关联实例', icon: IconLink },
}
const widgetIcons: Record<WidgetKind, Component> = {
  tabs: IconNav,
  accordion: IconQuestionCircle,
  carousel: IconFileImage,
  table: IconCalendar,
  chart: IconBarChart,
}
const groups = [
  { label: '基础组件', kinds: ['section', 'divider', 'heading', 'text', 'image', 'button'] },
  { label: '业务组件', kinds: ['form', 'booking'] },
] as const
const widgetGroups = [
  { label: '交互组件', kinds: ['tabs', 'accordion', 'carousel'] },
  { label: '数据组件', kinds: ['table', 'chart'] },
] as const
const blocks = [
  { kind: 'hero', label: '封面', icon: IconDesktop },
  { kind: 'features', label: '三栏优势', icon: IconApps },
  { kind: 'contact', label: '联系表单', icon: IconEmail },
] as const
const pageOptions = computed<{ value: string; label: string }[]>((previous) => {
  if (
    previous?.length === props.pages.length &&
    props.pages.every(({ id, name }, i) => id === previous[i].value && name === previous[i].label)
  )
    return previous
  return props.pages.map(({ id, name }) => ({ value: id, label: name }))
})
const pageLabel = ({ label }: { label: string }) => [
  h(IconFile, {
    'aria-hidden': true,
    style: { flex: 'none', width: '16px', height: '16px', marginRight: '7px', color: 'var(--muted)' },
  }),
  label,
]
const groupName = useId()
const tabTheme = { ...radioTheme, buttonHeightSmall: '32px' }
const tab = ref<'layers' | 'add'>('layers')
const empty = computed(() => props.page.nodes.length === 0)
const tree = ref<TreeInst | null>(null)
const search = ref<InstanceType<typeof LayerSearch>>()
const index = computed(() => props.layerIndex ?? indexLayers(props.page.nodes))
const selection = computed(() => {
  const ids = new Set(props.multiple)
  if (props.selectedId) ids.add(props.selectedId)
  return ids
})
const selectedKeys = computed(() => [...selection.value])
const isolation = useLayerIsolation(index, selection, () => props.selectedId)
const { root, previous: previousRoot, visible, outside, collapsed, query } = isolation
const outline = computed(() => {
  const branch = root.value && index.value.get(root.value)
  return branch ? [branch.node] : props.page.nodes
})
// NTree 仍接收完整且有序的受控选区；行属性按键订阅，改选不再刷新全部可见行的按钮和图标。
const selected = shallowReactive(new Set<string>())
watch(
  selection,
  (ids) => {
    for (const id of selected) if (!ids.has(id)) selected.delete(id)
    for (const id of ids) selected.add(id)
  },
  { immediate: true },
)

// 只在切页或空白状态改变时设置默认页签，保留用户随后的手动选择。
watch(
  [() => props.page.id, empty],
  () => {
    isolation.reset()
    tab.value = empty.value ? 'add' : 'layers'
  },
  { immediate: true },
)

watch(
  () => props.selectedId,
  (id) => {
    if (id && !empty.value) tab.value = 'layers'
  },
)

function layerLabel(id: string) {
  const node = index.value.get(id)?.node
  if (!node) return ''
  const source = node.sourceId ? props.sources?.get(node.sourceId) : undefined
  const caption = source
    ? node.customText || source.name || source.text || components[source.kind].label
    : node.text
  const label = node.widget ? widgetLabels[node.widget.kind] : components[node.kind].label
  return node.name?.trim() || resolveText(caption, props.variables).trim() || label
}

// NTree 会在 data 引用变化时重建整棵树。文案、变量和样式修改只更新可见行的标题。
function sameOutline(rows: TreeOption[], nodes: DesignNode[]): boolean {
  return (
    rows.length === nodes.length &&
    nodes.every((node, i) => {
      const row = rows[i]
      return (
        row.key === node.id &&
        row.kind === node.kind &&
        row.widgetKind === node.widget?.kind &&
        row.hidden === node.hidden &&
        row.locked === node.locked &&
        row.reusable === node.reusable &&
        row.hasSteps === !!node.steps?.length &&
        (row.children ? sameOutline(row.children, node.children) : !node.children.length)
      )
    })
  )
}
const layers = computed<{ data: TreeOption[]; branches: string[] }>((previous) => {
  const base = root.value ? index.value.get(root.value) : undefined
  if (previous && sameOutline(previous.data, outline.value) &&
      (!base || previous.data[0]?.ancestorLocked === !!base.parent?.locked)) return previous
  const branches: string[] = []

  function options(nodes: DesignNode[]): TreeOption[] {
    return nodes.map((node) => {
      const { id, kind, children, hidden, widget, reusable, locked } = node
      const hasSteps = !!node.steps?.length
      const label = widget ? widgetLabels[widget.kind] : components[kind].label
      const icon = widget ? widgetIcons[widget.kind] : components[kind].icon
      const { parent, depth, movable } = index.value.get(id)!
      const lock = parent?.locked ? '祖先已锁定' : locked ? '已锁定' : ''
      const name = computed(() => layerLabel(id))
      if (children.length) branches.push(id)
      return {
        key: id,
        get label() {
          return name.value
        },
        kind,
        widgetKind: widget?.kind,
        reusable,
        locked,
        hasSteps,
        depth: depth - (base?.depth ?? 1) + 1,
        ancestorLocked: !!parent?.locked,
        typeLabel: label,
        lock,
        hidden,
        isLeaf: !children.length,
        children: children.length ? options(children) : undefined,
        suffix: () => [
          reusable && h(IconApps, { role: 'img', 'aria-label': '源组件', class: 'layer-source-icon' }),
          hasSteps && h(IconInteraction, { role: 'img', 'aria-label': '已编排交互', class: 'layer-source-icon' }),
          hidden && h(IconEyeInvisible, { 'aria-hidden': true, class: 'layer-hidden-icon' }),
          lock && h(IconLock, { 'aria-hidden': true, class: 'layer-lock-icon' }),
          kind === 'section' && id !== root.value && isolateButton(id, name.value),
          hint.value?.id === id
            ? h('span', { class: 'layer-drop-label' }, dropLabels[hint.value.position])
            : movable && id !== root.value && moveButton(id, name.value),
        ],
        prefix: () =>
          h(icon, {
            'aria-hidden': true,
            style: {
              width: '16px',
              height: '16px',
              color: selected.has(id) ? 'var(--accent)' : 'var(--muted)',
            },
          }),
      }
    })
  }

  const data = options(outline.value)
  return { data, branches }
})
const insertionLocked = computed(() => {
  const item = props.selectedId && index.value.get(props.selectedId)
  // 与 insertNode 一致：选中区块时插入其内部，选中叶子时插入其后。
  return !!item && (item.node.kind === 'section' ? item.locked : !!item.parent?.locked)
})

// 只记录显式折叠的区块，新插入或复制的分支默认展开。
const expanded = computed(() => layers.value.branches.filter((id) => !collapsed.value.has(id)))
function expand(keys: (string | number)[]) {
  const open = new Set(keys)
  collapsed.value = new Set(layers.value.branches.filter((id) => !open.has(id)))
}

// NTree 的选择回调只有节点元数据；在捕获阶段记录本次鼠标或键盘操作的修饰键。
let extend = false
// 虚拟树的浏览器焦点停在根上；仅对刚确认的行启用图层快捷键，方向键浏览时暂停。
const confirmedLayer = ref('')
function modifiers(event: MouseEvent | KeyboardEvent) {
  extend = event.shiftKey || event.metaKey || event.ctrlKey
  if (event instanceof MouseEvent || /^(Arrow|Home|End|Page)/.test(event.key)) confirmedLayer.value = ''
}

function select(
  _keys: (string | number)[],
  _options: (TreeOption | null)[],
  { node }: { node: TreeOption | null },
) {
  if (typeof node?.key === 'string' && visible.value.has(node.key)) {
    confirmedLayer.value = node.key
    emit('select', node.key, extend)
  }
}

// 文案、样式编辑不打断滚动；画布改选、重排、跨区移动和重新打开图层时才定位。
const selectedPath = computed<string[]>((previous) => {
  const path: string[] = []
  let item = props.selectedId ? index.value.get(props.selectedId) : undefined
  while (item) {
    path.push(item.node.id)
    item = item.parent
  }
  return previous?.length === path.length && path.every((key, i) => key === previous[i]) ? previous : path
})
const selectedIndex = computed(() => props.selectedId && index.value.get(props.selectedId)?.index)

async function revealSelected() {
  const instance = tree.value
  const path = selectedPath.value
  if (!instance) return
  const top = isolation.takeScroll()
  if (top !== undefined) {
    await nextTick()
    if (tree.value === instance) instance.scrollTo({ top })
    return
  }
  if (!path.length || !visible.value.has(path[0])) return
  for (const parent of path.slice(1)) {
    if (!visible.value.has(parent)) break
    collapsed.value.delete(parent)
  }
  await nextTick()
  if (tree.value !== instance || selectedPath.value !== path) return
  // 虚拟列表的普通 key 定位会把每次改选的行顶到首行。有视口后使用最近边缘定位，
  // 尚未取得布局时仍按键定位，避免按零高度把目标滚出视口。
  const key = path[0]
  instance.scrollTo(area.value?.clientHeight ? { key, debounce: true } : { key })
}
watch([tree, selectedPath, selectedIndex], revealSelected, { flush: 'post' })

function selectMatch(id: string) {
  if (dragging.value || !visible.value.has(id)) return
  // 重访当前命中不会触发选区监听，树内单独定位，画布仍由外层响应搜索事件。
  if (id === props.selectedId) void revealSelected()
  emit('select', id, false, 'search')
}

function moves(id: string) {
  const resolve = layerMoves(index.value, props.pages, id)
  return (target: string, position: LayerPosition) => {
    if (!visible.value.has(target)) return null
    const command = resolve(target, position)
    return command && isolation.allows(command) ? command : null
  }
}
function submit(command: LayerMove) {
  if (isolation.allows(command)) emit('pageCommand', command)
}
const { area, dragging, tracking, hint, start, over, leave, drop, end, scrolled } = useLayerDrag(
  tree,
  visible,
  moves,
  collapsed,
  submit,
)
function startMove(info: TreeDragInfo) {
  if (info.node.key === root.value) return info.event.preventDefault()
  start(info)
}
function scrollTree(event: Event) {
  isolation.recordScroll(event)
  scrolled(event)
}
function changeScope(id?: string, all = false) {
  if (dragging.value) return
  if (id) isolation.enter(id)
  else isolation.exit(all)
  void nextTick(() => search.value?.focus())
}
function escapeScope(event: KeyboardEvent) {
  if (!root.value || event.isComposing || event.defaultPrevented || dragging.value) return
  event.preventDefault()
  event.stopPropagation()
  changeScope()
}
watch(root, () => { confirmedLayer.value = '' })
const { width: treeWidth } = useElementSize(area)
const dropLabels = { before: '前面', after: '后面', inside: '嵌套' }
const positions = [
  { value: 'before', label: '前面' },
  { value: 'after', label: '后面' },
  { value: 'inside', label: '内部末尾' },
] as const
const moveSource = ref<string>()
const target = ref<string | null>(null)
const position = ref<LayerPosition>('inside')
const targetSelect = ref<SelectInst | null>(null)
const positionName = useId()
const resolve = computed(() => (moveSource.value ? moves(moveSource.value) : undefined))
const targets = computed(() => {
  const options = []
  const move = resolve.value
  if (move) {
    for (const [id, layer] of visible.value) {
      if (positions.some(({ value }) => move(id, value))) {
        options.push({ value: id, label: layer.number + ' ' + layerLabel(id) })
      }
    }
  }
  return options
})
function choice(value: LayerPosition) {
  return target.value && resolve.value?.(target.value, value)
}
function chooseTarget(id: string) {
  target.value = id
  if (!choice(position.value)) position.value = choice('inside') ? 'inside' : choice('before') ? 'before' : 'after'
}
function closeMove() {
  moveSource.value = undefined
  target.value = null
}
watch([tree, index], closeMove)
function confirmMove() {
  const command = choice(position.value)
  if (!command) return
  closeMove()
  submit(command)
}

function isolateButton(id: string, name: string) {
  return h(NButton, {
    class: 'layer-isolate-button',
    quaternary: true,
    nativeFocusBehavior: true,
    title: '隔离此容器',
    'aria-label': '隔离容器：' + name,
    disabled: !!dragging.value,
    onKeydown: (event: KeyboardEvent) => {
      if (event.key !== 'Escape') event.stopPropagation()
    },
    onClick: (event: MouseEvent) => {
      event.stopPropagation()
      changeScope(id)
    },
  }, { icon: () => h(IconFullscreen, { 'aria-hidden': true, class: 'layer-move-icon' }) })
}

function moveButton(id: string, name: string) {
  return h(
    NButton,
    {
      class: 'layer-move-button',
      quaternary: true,
      nativeFocusBehavior: true,
      title: '移动到',
      'aria-label': '移动到：' + name,
      'aria-haspopup': 'dialog',
      onKeydown: (event: KeyboardEvent) => event.stopPropagation(),
      onClick: (event: MouseEvent) => {
        // 不能触发行选择，窄屏单选会关闭图层抽屉。
        event.stopPropagation()
        position.value = 'inside'
        moveSource.value = id
      },
    },
    { icon: () => h(IconDragArrow, { 'aria-hidden': true, class: 'layer-move-icon' }) },
  )
}

const nodeProps: TreeProps['nodeProps'] = ({ option }) => {
  const id = String(option.key)
  const mark = hint.value
  const title =
    option.label + (option.hidden ? '（初始隐藏）' : '') + (option.lock ? '（' + option.lock + '）' : '')
  return {
    class: [
      'layer-row',
      dragging.value === id && 'layer-moving',
      mark?.id === id && 'layer-drop-' + mark.position,
    ],
    'data-layer-id': id,
    'aria-level': Number(option.depth),
    title,
    'aria-label': option.typeLabel + '：' + title,
    'aria-selected': selected.has(id),
    'aria-expanded': option.isLeaf ? undefined : !collapsed.value.has(id),
    role: 'treeitem',
  }
}

const treeTheme: TreeProps['themeOverrides'] = {
  fontSize: '13px',
  nodeHeight: '32px',
  nodeWrapperPadding: '0px',
  nodeBorderRadius: '6px',
  nodeTextColor: 'var(--body)',
  nodeColorHover: 'var(--subtle)',
  nodeColorActive: 'var(--wash)',
  nodeColorPressed: 'var(--wash)',
  lineColor: 'var(--line)',
  arrowColor: 'var(--muted)',
}

function drag(event: DragEvent, kind: NodeKind) {
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-yk-node-kind', kind)
  event.dataTransfer.effectAllowed = 'copy'
}
</script>

<template>
  <aside class="layer-panel" aria-label="页面与图层">
    <div class="layer-panel-controls">
      <div class="layer-page-row">
        <NSelect
          :value="page.id"
          :options="pageOptions"
          :render-label="pageLabel"
          aria-label="选择页面"
          @update:value="emit('navigate', $event)"
        />
        <LayerPageMenu :pages="pages" :page="page" @page-command="emit('pageCommand', $event)" />
      </div>
      <NRadioGroup
        v-model:value="tab"
        :name="groupName"
        aria-label="工具栏视图"
        class="layer-tabs"
        size="small"
        :theme-overrides="tabTheme"
      >
        <NRadioButton value="layers" class="layer-tab">
          <span class="layer-tab-label"><IconLayers class="layer-tab-icon" aria-hidden="true" />图层</span>
        </NRadioButton>
        <NRadioButton value="add" class="layer-tab" :disabled="!!root && (!selectedId || !!outside)">
          <span class="layer-tab-label"><IconPlus class="layer-tab-icon" aria-hidden="true" />添加</span>
        </NRadioButton>
      </NRadioGroup>
      <div v-if="tab === 'layers' && !empty" class="layer-navigation" @keydown.esc="escapeScope">
        <LayerIsolation
          v-if="root"
          :name="layerLabel(root)"
          :previous="previousRoot ? layerLabel(previousRoot) : undefined"
          :outside="outside"
          :disabled="!!dragging"
          @back="changeScope()"
          @exit="changeScope(undefined, true)"
          @locate="selectMatch(root)"
        />
        <LayerSearch
          :key="page.id"
          ref="search"
          v-model:query="query"
          :layers="visible"
          :label="layerLabel"
          :isolated="!!root"
          :selected-id="selectedId"
          :sources="sources"
          :variables="variables"
          :disabled="!!dragging"
          @select="selectMatch"
        />
      </div>
    </div>

    <!-- 虚拟滚动容器会覆盖 role。保留 NTree 的拖动源，在捕获阶段确定落点，
         避免默认将展开区块的“后面”转换为第一个子层的“前面”。 -->
    <div
      v-if="tab === 'layers'"
      ref="area"
      class="layer-tree-area"
      :class="{ 'layer-tracking': tracking }"
      :role="empty ? undefined : 'tree'"
      :aria-label="empty ? undefined : '页面图层'"
      :aria-multiselectable="empty ? undefined : true"
      @click.capture="modifiers"
      @keydown.capture="modifiers"
      @keydown.esc="escapeScope"
      @focusout="confirmedLayer = ''"
      @scroll.capture="scrollTree"
      @dragenter.capture.stop="over"
      @dragover.capture.stop="over"
      @dragleave="leave"
      @drop.capture.stop="drop"
    >
      <NEmpty v-if="empty" size="small" class="layer-empty" description="当前页面暂无图层">
        <template #icon><IconLayers aria-hidden="true" /></template>
        <template #extra>
          <NButton size="small" secondary type="primary" @click="tab = 'add'">添加组件</NButton>
        </template>
      </NEmpty>
      <NTree
        v-else
        :key="JSON.stringify([page.id, root])"
        ref="tree"
        :data-layer-target="confirmedLayer"
        aria-label="页面图层"
        multiple
        draggable
        virtual-scroll
        block-line
        show-line
        ellipsis
        :animated="false"
        :cancelable="false"
        :indent="treeWidth < 240 ? 8 : 12"
        :theme-overrides="treeTheme"
        :data="layers.data"
        :node-props="nodeProps"
        :selected-keys="selectedKeys"
        :expanded-keys="expanded"
        @dragstart="startMove"
        @dragend="end"
        @update:expanded-keys="expand"
        @update:selected-keys="select"
      />
    </div>
    <div v-else class="layer-components" role="group" aria-label="添加组件">
      <div v-if="insertionLocked" class="layer-blocked" role="status">
        <IconLock class="layer-kind-icon" aria-hidden="true" />目标区块已锁定
      </div>
      <section v-for="group in groups" :key="group.label" class="layer-group" :aria-label="group.label">
        <h3 class="layer-group-title">{{ group.label }}</h3>
        <div class="layer-component-grid">
          <NButton
            v-for="kind in group.kinds"
            :key="kind"
            size="small"
            :draggable="!insertionLocked"
            :disabled="insertionLocked"
            native-focus-behavior
            class="layer-component"
            :aria-label="'添加' + components[kind].label"
            @click="emit('insert', kind)"
            @dragstart="drag($event, kind)"
          >
            <span class="layer-component-icon">
              <component :is="components[kind].icon" class="layer-kind-icon" aria-hidden="true" />
            </span>
            {{ components[kind].label }}
          </NButton>
          <NButton v-if="group.kinds[0] === 'section'" size="small" native-focus-behavior class="layer-component"
            :disabled="insertionLocked" aria-label="添加矢量形状" @click="emit('shape')">
            <span class="layer-component-icon"><IconPen class="layer-kind-icon" aria-hidden="true" /></span>
            矢量形状
          </NButton>
        </div>
      </section>
      <section v-for="group in widgetGroups" :key="group.label" class="layer-group" :aria-label="group.label">
        <h3 class="layer-group-title">{{ group.label }}</h3>
        <div class="layer-component-grid">
          <NButton
            v-for="kind in group.kinds"
            :key="kind"
            size="small"
            class="layer-component layer-widget"
            :disabled="insertionLocked"
            :aria-label="'添加' + widgetLabels[kind]"
            @click="emit('widget', kind)"
          >
            <span class="layer-component-icon">
              <component :is="widgetIcons[kind]" class="layer-kind-icon" aria-hidden="true" />
            </span>
            {{ widgetLabels[kind] }}
          </NButton>
        </div>
      </section>
      <section class="layer-group" aria-label="预设区块">
        <h3 class="layer-group-title">预设区块</h3>
        <NButton
          v-for="block in blocks"
          :key="block.kind"
          size="small"
          secondary
          class="layer-block"
          :aria-label="'插入' + block.label"
          @click="emit('block', block.kind)"
        >
          <template #icon><component :is="block.icon" class="layer-kind-icon" aria-hidden="true" /></template>
          {{ block.label }}
          <IconPlus class="layer-block-add" aria-hidden="true" />
        </NButton>
      </section>
    </div>
  </aside>
  <NModal
    :show="!!moveSource"
    preset="card"
    class="dialog"
    title="移动到"
    aria-label="移动到"
    :closable="false"
    @update:show="closeMove"
    @after-enter="targetSelect?.focus()"
    @keydown.delete.stop
  >
    <div v-if="moveSource" class="layer-move-form">
      <div class="layer-move-name">移动图层：{{ layerLabel(moveSource) }}</div>
      <template v-if="targets.length">
        <label class="field">
          目标图层
          <NSelect
            ref="targetSelect"
            :value="target"
            :options="targets"
            filterable
            placeholder="选择目标图层"
            :input-props="{ 'aria-label': '目标图层' }"
            @update:value="chooseTarget"
          />
        </label>
        <NRadioGroup
          v-model:value="position"
          :name="positionName"
          aria-label="移动位置"
          class="layer-move-positions"
          :theme-overrides="radioTheme"
        >
          <NRadioButton
            v-for="item in positions"
            :key="item.value"
            :value="item.value"
            :disabled="!choice(item.value)"
            class="layer-move-position"
          >
            {{ item.label }}
          </NRadioButton>
        </NRadioGroup>
      </template>
      <NEmpty v-else size="small" description="当前页面没有可移动的位置" />
    </div>
    <template #footer>
      <div class="layer-move-actions">
        <NButton @click="closeMove">取消</NButton>
        <NButton type="primary" :disabled="!choice(position)" @click="confirmMove">确定移动</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.layer-panel {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 100%;
  height: 100%;
  min-height: 0;
  min-width: 0;
  color: var(--ink);
  background: var(--surface);
}
.layer-panel-controls {
  display: flex;
  flex-direction: column;
  flex: none;
  max-height: 72%;
  overflow-y: auto;
  gap: 12px;
  padding: 14px 12px 12px;
  border-bottom: 1px solid var(--line);
}
.layer-navigation {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.layer-page-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 36px;
  align-items: center;
  gap: 6px;
}
.layer-tree-area :deep(.layer-source-icon) {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--accent);
}
.layer-tab-icon,
.layer-tree-area :deep(.layer-hidden-icon),
.layer-tree-area :deep(.layer-lock-icon),
.layer-block-add {
  flex: none;
  width: 16px;
  height: 16px;
}
.layer-tree-area :deep(.layer-hidden-icon),
.layer-tree-area :deep(.layer-lock-icon) {
  color: var(--muted);
  vertical-align: middle;
}
.layer-tabs {
  display: flex;
}
.layer-tab {
  flex: 1;
  text-align: center;
}
.layer-tab-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  vertical-align: middle;
}
.layer-tree-area,
.layer-components {
  flex: 1;
  min-height: 0;
  overscroll-behavior: contain;
}
.layer-tree-area {
  position: relative;
  min-width: 0;
  padding: 8px;
}
/* 边缘由面板接收拖动，避免浏览器给虚拟列表再叠加一轮原生自动滚动。 */
.layer-tracking::before,
.layer-tracking::after {
  content: '';
  position: absolute;
  inset-inline: 0;
  height: min(40px, 25%);
  z-index: 2;
}
.layer-tracking::before {
  top: 0;
}
.layer-tracking::after {
  bottom: 0;
}
.layer-tree-area :deep(.layer-row) {
  min-width: 0;
  max-width: 100%;
}
.layer-tree-area :deep(.layer-moving) {
  opacity: 0.6;
}
.layer-tree-area :deep(.layer-drop-before) {
  box-shadow: inset 0 2px var(--accent);
}
.layer-tree-area :deep(.layer-drop-after) {
  box-shadow: inset 0 -2px var(--accent);
}
.layer-tree-area :deep(.layer-drop-inside) {
  box-shadow: inset 0 0 0 2px var(--accent);
}
.layer-tree-area :deep(.layer-drop-label) {
  flex: none;
  width: 28px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  pointer-events: none;
}
.layer-tree-area :deep(.layer-isolate-button),
.layer-tree-area :deep(.layer-move-button) {
  flex: none;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--muted);
}
.layer-tree-area :deep(.layer-isolate-button:focus-visible),
.layer-tree-area :deep(.layer-move-button:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.layer-tree-area :deep(.layer-move-icon) {
  flex: none;
  width: 16px;
  height: 16px;
}
.layer-move-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.layer-move-name {
  overflow-wrap: anywhere;
  max-height: 4.5em;
  overflow-y: auto;
  color: var(--body);
}
.layer-move-positions {
  display: flex;
  flex-wrap: wrap;
}
.layer-move-position {
  flex: 1 0 auto;
  text-align: center;
  padding-inline: 8px;
}
.layer-move-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.layer-empty {
  padding: 32px 4px 8px;
}
.layer-components {
  display: flex;
  flex-direction: column;
  gap: 18px;
  overflow-y: auto;
  padding: 12px 12px 20px;
  container-type: inline-size;
}
.layer-group,
.layer-component-grid {
  display: grid;
  gap: 8px;
}
.layer-group {
  flex: none;
}
.layer-blocked {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 8px;
  color: var(--body);
  background: var(--subtle);
  border-radius: 6px;
}
.layer-group-title {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
}
.layer-component-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.layer-widget:last-child:nth-child(odd) {
  grid-column: 1 / -1;
}
.layer-component,
.layer-block {
  justify-content: flex-start;
  height: 44px;
  padding: 0 8px;
}
.layer-component[draggable='true'] {
  cursor: grab;
}
.layer-component[draggable='true']:active {
  cursor: grabbing;
}
.layer-component-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  margin-right: 6px;
  border-radius: 6px;
  background: var(--wash);
  color: var(--accent);
}
.layer-kind-icon {
  flex: none;
  width: 17px;
  height: 17px;
}
.layer-block {
  position: relative;
  padding: 0 12px;
}
.layer-block-add {
  position: absolute;
  right: 12px;
  color: var(--accent);
}
@container (max-width: 224px) {
  .layer-component {
    padding: 0 5px;
    font-size: 13px;
  }
  .layer-component-icon {
    width: 22px;
    height: 22px;
    margin-right: 4px;
  }
}
@container (max-width: 189px) {
  .layer-component-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
