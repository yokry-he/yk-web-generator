<script setup lang="ts">
import { computed, inject, nextTick, provide, reactive, shallowRef, useId, watch } from 'vue'
import type { Command, DesignDoc, DesignNode, Destination, FlowStep, NodeKind } from './model'
import { deviceStyle, instancePlacement, labels, type CanvasProps } from './canvasStyle'
import { closestLayer, dropHint, kindType, type CanvasDrag, type DropHint } from './canvasDrop'
import { applyCommand, cloneManyForPaste, findNode } from './engine'
import { instanceLayout } from './instances'
import CanvasNode, { CanvasLayerList } from './CanvasNode.vue'
import FlowNotice from './FlowNotice.vue'
import { runFlow } from './flowRuntime'
import { resolveText } from './variables'
import { expansionError, projectSurface, projectSurfaceKey } from './designSystem'
import { flowHostKey, feedScopeKey, type FeedScope } from './interaction'
import { liveSite } from './visitor'
import { useSiteLocale } from './presentation'
import './canvas.css'

const props = defineProps<CanvasProps & { dropDocument?: DesignDoc }>()
// 关联实例共享外层画布的变量，不重复绘制项目底色。
const parentSurface = inject(projectSurfaceKey, null)
const surfaceStyle = computed(() => parentSurface ? undefined : projectSurface(props.sources))
if (!parentSurface) provide(projectSurfaceKey, surfaceStyle)
const pageId = computed(() => props.page.id)
const feeds: FeedScope = new Map()
const isLive = !!inject(liveSite, null)
const { t } = useSiteLocale()
if (isLive) provide(feedScopeKey, feeds)
// 独立工程也可能接收到未经过编辑器的快照，展开前统一检查整页预算。
const expansionIssue = computed(() => expansionError([props.page.nodes], props.sources, 'canvas'))
const emit = defineEmits<{
  select: [id: string | null, extend?: boolean]
  context: [id: string, event: MouseEvent]
  command: [command: Command]
  duplicate: [ids: string[], offset: undefined, to: Destination]
  insert: [kind: NodeKind, to: Destination]
  navigate: [pageId: string]
}>()

const root = shallowRef<HTMLElement>()
const prefix = useId()
const visibility = reactive(new Map<string, boolean>())
const parentHost = inject(flowHostKey, null)
const notice = shallowRef<InstanceType<typeof FlowNotice>>()
const host = parentHost ?? {
  active: () => props.preview,
  focus: () => focusCanvas(),
  announce: (messages: string[], destination?: string) => notice.value?.show(messages, destination),
}
if (!parentHost) provide(flowHostKey, host)

// 文档 ID 允许包含空格等字符，不能直接作为 DOM ID 或选择器使用。
const sections = computed(() => {
  const map = new Map<string, { domId: string; expanded: boolean; parent?: string }>()
  function collect(nodes: DesignNode[], parent?: string) {
    for (const node of nodes) {
      if (node.kind !== 'section') continue
      map.set(node.id, { domId: `${prefix}-section-${map.size}`, expanded: !node.hidden, parent })
      collect(node.children, node.id)
    }
  }
  if (props.preview && !expansionIssue.value) collect(props.page.nodes)
  return map
})

function section(id: string): { domId: string; expanded: boolean; visible: boolean } | undefined {
  const initial = sections.value.get(id)
  if (!initial) return
  const expanded = visibility.get(id) ?? initial.expanded
  const visible = expanded && (!initial.parent || !!section(initial.parent)?.visible)
  return { domId: initial.domId, expanded, visible }
}

function focusCanvas(el?: HTMLElement | null) {
  const destination = el ?? root.value
  destination?.focus({ preventScroll: true })
}

function navigate(id: string) {
  if (props.preview) emit('navigate', id)
}

function run(steps: FlowStep[]) {
  const surface = root.value
  if (!props.preview || !host.active() || !surface) return
  const pageId = props.page.id
  const active = document.activeElement
  const messages: string[] = []
  const refreshes = new Set<() => void>()
  let scrollId: string | undefined
  let destination: string | undefined
  let collapsed = false
  runFlow(steps, {
    section,
    setExpanded(id, expanded) {
      visibility.set(id, expanded)
      if (!expanded) collapsed = true
    },
    scroll(id) {
      scrollId = id
    },
    refresh(id) {
      if (!isLive) {
        messages.push(t('模拟刷新数据', '模擬重新整理資料', 'Simulated data refresh'))
        return
      }
      for (const update of feeds.get(id) ?? []) refreshes.add(update)
    },
    navigate(id) {
      scrollId = undefined
      destination = id
    },
    notice(text) {
      messages.push(Array.from(resolveText(text, props.variables)).slice(0, 120).join(''))
    },
  })
  if (!destination) refreshes.forEach(update => update())
  if (messages.length) host.announce(messages, destination)
  if (destination) navigate(destination)

  // 在 v-show 使焦点丢失前找到最外层被收起的祖先，忽略同一流程中已重新展开的容器。
  let hidden: Element | undefined
  if (collapsed && active && surface.contains(active)) {
    for (let el: Element | null = active; el && el !== surface; el = el.parentElement) {
      const id = el.getAttribute('data-node-id')
      const state = id && section(id)
      if (state && state.domId === el.id && !state.expanded) hidden = el
    }
  }
  if (!hidden && !scrollId) return
  // 等本轮显隐一起落到 DOM 后只定位一次。旧页面的回调不得抢走新页面焦点。
  nextTick(() => {
    if (!props.preview || surface !== root.value || pageId !== props.page.id) return
    const target = scrollId && section(scrollId)
    if (target && target.visible) {
      const el = surface.querySelector<HTMLElement>('#' + CSS.escape(target.domId))
      if (el) {
        focusCanvas(el)
        const reduced =
          window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
          document.documentElement.dataset.motion === 'reduce'
        el.scrollIntoView({ block: 'start', inline: 'nearest', behavior: reduced ? 'instant' : 'smooth' })
        return
      }
    }
    if (!hidden || (document.activeElement !== active && document.activeElement !== document.body)) return
    const buttons = surface.querySelectorAll<HTMLElement>('.yk-canvas-link[data-opens]')
    const next = Array.from(buttons).find(
      (el) =>
        el.dataset.opens?.split(' ').includes(hidden.id) && !hidden.contains(el) && el.getClientRects().length,
    )
    // 外部开关可能需要滚回视口；实例根为 display: contents，无法接收焦点。
    if (next) next.focus()
    else host.focus()
  })
}

// Vue 的 Set.has 依赖单个键；增删差集只会更新选区发生变化的图层。
const primary = reactive(new Set<string>())
watch(
  () => props.selectedId,
  (id, last) => {
    if (last) primary.delete(last)
    if (id) primary.add(id)
  },
  { immediate: true },
)
const additional = reactive(new Set<string>())
watch(
  () => props.multiple,
  (ids) => {
    const next = new Set(ids)
    for (const id of additional) if (!next.has(id)) additional.delete(id)
    for (const id of next) additional.add(id)
  },
  { immediate: true },
)
// 文字选取要求输入层及其祖先都不可原生拖动。其他分支由画布统一拦截拖放，
// 不随每次 F2 / Escape 改写整页的 draggable。
const editPath = reactive(new Set<string>())
const canvas = reactive({
  props,
  additional,
  primary,
  section,
  run,
  toggle(id: string) {
    run([{ action: 'toggle', target: id }])
  },
  editing: null as string | null,
  editPath,
  edit(target?: HTMLElement) {
    // Set.clear 会唤醒所有 has 订阅者，逐键删除只通知上一次的路径。
    for (const id of editPath) editPath.delete(id)
    canvas.editing = target?.dataset.nodeId ?? null
    for (let el = target; el && el !== root.value; el = el.parentElement ?? undefined) {
      if (el.dataset.nodeId) editPath.add(el.dataset.nodeId)
    }
  },
  select(id: string | null, extend = false) {
    if (props.preview) return
    if (extend) emit('select', id, true)
    else emit('select', id)
  },
  context(id: string, event: MouseEvent) {
    if (!props.preview) emit('context', id, event)
  },
  change(id: string, text: string, textRuns?: DesignNode['textRuns']) {
    if (!props.preview) emit('command', { type: 'patch', id, patch: textRuns ? { text, textRuns } : { text } })
  },
  navigate,
})

const source = shallowRef<CanvasDrag | null>(null)
let blockedOrigin = false
const hint = shallowRef<DropHint | null>(null)
const moveType = 'application/x-yk-canvas-move'

// 从锁定子层按下时，浏览器可能把 dragstart 发给可拖动的祖先，不能误移整个容器。
function rememberOrigin(event: PointerEvent) {
  blockedOrigin = canvas.editing !== null || closestLayer(event.target)?.getAttribute('draggable') === 'false'
}

function resetDrag() {
  blockedOrigin = false
  source.value = null
  hint.value = null
}

// 文档换版、切端或进入行内编辑后，当前拖动基于的源和槽位都可能已经失效。
watch([() => props.page, () => props.dropDocument, () => props.device, () => canvas.editing], resetDrag)
watch(() => !!(source.value || hint.value), (active, _, cleanup) => {
  if (!active) return
  const controller = new AbortController()
  const options = { signal: controller.signal }
  window.addEventListener('blur', resetDrag, options)
  window.addEventListener('dragend', resetDrag, options)
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      resetDrag()
    }
  }, { ...options, capture: true })
  cleanup(() => controller.abort())
})

watch([pageId, () => props.preview], async () => {
  const within = root.value?.contains(document.activeElement) || notice.value?.hasFocus()
  canvas.edit()
  visibility.clear()
  resetDrag()
  if (within) {
    await nextTick()
    focusCanvas(root.value?.querySelector<HTMLElement>('.yk-canvas-selected'))
  }
})

function startDrag(event: DragEvent) {
  const layer = closestLayer(event.target)
  const node = layer && findNode(props.page.nodes, layer.dataset.nodeId ?? '')
  const copy = event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey
  if (event.defaultPrevented || blockedOrigin || props.preview || canvas.editing !== null || !event.dataTransfer ||
      !layer || !node || layer.dataset.locked || layer.closest('.yk-canvas-surface') !== root.value) {
    event.preventDefault()
    resetDrag()
    return
  }
  const original = node.sourceId ? props.sources?.get(node.sourceId) : undefined
  const style = node.kind === 'instance'
    ? instancePlacement(instanceLayout(node, original, props.device), node, original, props.device)
    : deviceStyle(node, props.device)
  const doc = props.dropDocument
  const page = props.page
  let previous: Destination | undefined
  let accepted = false
  let duplicate: DesignNode | undefined
  source.value = {
    element: layer, style, copy,
    accepts(to) {
      if (!doc) return true
      if (doc !== props.dropDocument || page !== props.page) return false
      // 只在换槽时试算不可变命令，不写文档、历史或选区。跨页引用和深度沿用引擎校验。
      if (previous?.parentId === to.parentId && previous.index === to.index) return accepted
      previous = to
      try {
        if (copy) duplicate ??= cloneManyForPaste([node], page, doc.pages)[0]
        accepted = applyCommand(doc, page.id, duplicate
          ? { type: 'insert', node: duplicate, to }
          : { type: 'move', id: node.id, to }) !== doc
      } catch (error) {
        // 引擎以异常拒绝越深、循环和受保护引用。无效落点与原位一致，均为禁止光标。
        if (!(error instanceof Error) || error.constructor !== Error) throw error
        accepted = false
      }
      return accepted
    },
  }
  event.dataTransfer.effectAllowed = copy ? 'copy' : 'move'
  event.dataTransfer.setData(moveType, node.id)
}

function resolveDrop(event: DragEvent) {
  const transfer = event.dataTransfer
  if (!root.value || !transfer || props.preview || canvas.editing !== null) return null
  if (source.value) {
    if (!root.value.contains(source.value.element) || !transfer.types.includes(moveType)) return null
  } else if (!transfer.types.includes(kindType)) return null
  return dropHint(root.value, event, source.value?.copy ? null : source.value?.element ?? null, source.value ?? undefined)
}

function dragOver(event: DragEvent) {
  hint.value = resolveDrop(event)
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = hint.value ? (source.value && !source.value.copy ? 'move' : 'copy') : 'none'
  }
}

function dragLeave(event: DragEvent) {
  if (!(event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget))) {
    hint.value = null
  }
}

function drop(event: DragEvent) {
  const target = resolveDrop(event)
  const id = source.value?.element.dataset.nodeId
  const copy = source.value?.copy
  resetDrag()
  if (!target || !event.dataTransfer) return
  if (id !== undefined) {
    if (copy) emit('duplicate', [id], undefined, target.to)
    else emit('command', { type: 'move', id, to: target.to })
    return
  }
  // 拖动过程中浏览器只公开类型，实际内容必须在 drop 时读取并校验。
  const kind = event.dataTransfer.getData(kindType)
  if (kind !== 'instance' && Object.hasOwn(labels, kind)) emit('insert', kind as NodeKind, target.to)
}
</script>

<template>
  <div
    ref="root"
    class="yk-canvas-surface"
    :class="{ 'yk-canvas-design': !preview, 'yk-canvas-dropping': hint || source, 'yk-canvas-themed': surfaceStyle }"
    :style="surfaceStyle"
    role="region"
    tabindex="-1"
    :aria-label="page.name || '页面画布'"
    @click.self="canvas.select(null)"
    @pointerdown.capture="rememberOrigin"
    @dragstart="startDrag"
    @dragover.prevent="dragOver"
    @dragleave="dragLeave"
    @drop.prevent.stop="drop"
    @dragend="resetDrag"
  >
    <!-- 切页只重建作品节点，保留提示播报区和实例传入 class 所在的单根。 -->
    <span v-if="expansionIssue" class="yk-canvas-missing" role="alert">{{ expansionIssue }}</span>
    <CanvasLayerList v-else-if="page.nodes.length" :key="pageId">
      <!-- 保留原始节点身份，令牌与断点由对应节点解析，改字不会连带重建其他绑定图层。 -->
      <CanvasNode v-for="node of page.nodes" :key="node.id" v-memo="[node, pageId]" :node="node" :canvas="canvas" />
    </CanvasLayerList>
    <FlowNotice v-if="preview && !parentHost" ref="notice" :page-id="pageId" @restore="focusCanvas()" />
    <slot v-if="!page.nodes.length && !preview" />
    <template v-if="hint">
      <div class="yk-canvas-target" :style="hint.container" aria-hidden="true" />
      <div class="yk-canvas-slot" :style="hint.line" aria-hidden="true" />
      <div v-if="hint.preview" class="yk-drop-overlay" aria-hidden="true">
        <div class="yk-drop-placeholder" :style="hint.preview.box" />
      </div>
      <!-- 提示不随画布缩放，也不参与落点命中。 -->
      <Teleport v-if="hint.preview" to="body">
        <div class="yk-drop-caption" :style="hint.preview.caption" role="status" aria-atomic="true">
          <span class="yk-drop-name">{{ source?.copy ? '复制到' : '移至' }} {{ hint.preview.name }}</span>
          <span class="yk-drop-position">第 {{ hint.to.index + 1 }} 位</span>
          <span class="yk-drop-size">约 {{ hint.preview.size }}</span>
        </div>
      </Teleport>
    </template>
  </div>
</template>

<style scoped>
.yk-drop-overlay {
  position: absolute;
  inset: 0;
  overflow: clip;
  pointer-events: none;
  z-index: 5;
}
.yk-drop-placeholder {
  position: absolute;
  box-sizing: border-box;
  border: 2px dashed var(--yk-guide);
  background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--yk-guide) 22%, transparent) 0 5px,
    color-mix(in srgb, var(--yk-guide) 9%, transparent) 5px 10px);
  box-shadow: inset 0 0 0 1px #ffffffbf;
  border-radius: 4px;
}
.yk-drop-caption {
  position: fixed;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: min(252px, 100% - 16px);
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ink, #171e2d);
  color: var(--surface, white);
  box-shadow: 0 3px 10px #12192926;
  font: 500 12px/18px var(--font, sans-serif);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
.yk-drop-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.yk-drop-size {
  border-left: 1px solid color-mix(in srgb, currentColor 35%, transparent);
  padding-left: 8px;
}
</style>
