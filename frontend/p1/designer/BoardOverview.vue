<script setup lang="ts">
import { computed, provide, ref, shallowRef, watch, type Component } from 'vue'
import { useElementSize, useManualRefHistory } from '@vueuse/core'
import { NButton, NDropdown, NModal, NSelect, NInput, NPagination, useMessage } from 'naive-ui'
import { IconDragDotVertical, IconSelectAll, IconAlignLeft } from '@arco-design/web-vue/es/icon'
import { indexLayers } from './layerMove'
import { boardCopy } from './boardCopy'
import { copyEntries } from './presentation'
import { IconClose, IconExpand, IconMinus, IconPlus, IconRefresh, IconUndo, IconRedo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import LayerPageMenu from './LayerPageMenu.vue'
import PresentedPage from './PresentedPage.vue'
import { flowHostKey } from './interaction'
import { liveSite } from './visitor'
import { previewPresets, type PreviewInput } from './breakpointPreview'
import type { Command } from './model'
import {
  alignBoards, arrange, boardAlignments, boardRect, boardSize, frame, intersectsBoard, maxZoom,
  minZoom, moveBoards, readPositions, visibleBoards, zoomAt, type Camera, type Point,
} from './boardCamera'

const props = defineProps<PreviewInput & {
  projectId: string
  readOnly: boolean; canUndo: boolean; canRedo: boolean
  apply: (id: string, command: Command) => boolean
}>()
const emit = defineEmits<{ close: []; edit: [id: string]; rewind: [dir: 'undo' | 'redo'] }>()
// 缩略画板不执行访客流程或访问业务数据。
provide<Component | null>(liveSite, null)
provide(flowHostKey, { active: () => false, focus() {}, announce() {} })
const show = ref(true)
const stage = ref<HTMLElement>()
const { width, height } = useElementSize(stage)
const selected = shallowRef([props.pageId])
const active = computed(() => selected.value.at(-1) ?? props.pageId)
const pages = computed(() => props.doc.pages)
// 总览是页面首屏，不为屏幕外的上千个根区块创建组件。
const covers = computed(() => pages.value.map(p => p.nodes.length > 48
  ? { ...p, nodes: p.nodes.slice(0, 48) } : p))
const options = computed(() => pages.value.map(p => ({ value: p.id, label: p.name })))
const index = computed(() => Math.max(0, pages.value.findIndex(p => p.id === active.value)))
const current = computed(() => pages.value[index.value])
const message = useMessage()
const transferring = ref<'移动' | '复制'>()
const layerId = ref<string>()
const destination = ref<string>()
const edge = ref<'start' | 'end'>('end')
const hover = ref<string>()
const layers = computed(() => indexLayers(current.value.nodes))
const layerOptions = computed(() => [...layers.value.values()]
  .filter(layer => transferring.value === '复制' || !layer.parent)
  .map(({ number, node, movable }) => ({
    label: number + ' · ' + (node.name || node.text || '图层').slice(0, 48),
    value: node.id, disabled: transferring.value === '移动' && !movable,
  })))
const others = computed(() => options.value.filter(p => p.value !== current.value.id))
watch([current, transferring], () => {
  layerId.value = transferring.value ? layerOptions.value.find(r => !r.disabled)?.value : undefined
  destination.value = undefined
  hover.value = undefined
})
function transfer(to?: string) {
  const target = pages.value.find(p => p.id === to)
  const layer = layerId.value && layers.value.get(layerId.value)
  const action = transferring.value
  if (!target || target.id === current.value.id || !layer || !action || props.readOnly) return
  try {
    const ok = action === '复制'
      ? props.apply(target.id, boardCopy(layer.node, target, pages.value, edge.value))
      : props.apply(current.value.id, { type:'transferRoot', id:layer.node.id, destination:target.id, edge:edge.value })
    if (!ok) return
    selected.value = [target.id]
    transferring.value = undefined
    message.success('已' + action + '至「' + target.name + '」' + (edge.value === 'start' ? '页首' : '页尾'))
  } catch (error) {
    message.error(error instanceof Error ? error.message : '无法' + action + '图层')
  }
}
function targetAt(e: PointerEvent) {
  const id = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-board]')?.dataset.board
  return id === active.value ? undefined : id
}
function dragRoot(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary || !layerId.value) return
  const grip = e.currentTarget as HTMLElement
  grip.setPointerCapture(e.pointerId)
}
function trackRoot(e: PointerEvent) {
  if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) {
    hover.value = targetAt(e)
    if (e.type === 'pointerup') transfer(hover.value)
  }
}
const entries = computed(() => copyEntries(current.value).slice(1))
const copyPage = ref(1)
const pageSize = 8
const startAt = computed(() => (copyPage.value - 1) * pageSize)
const copyRows = computed(() => entries.value.slice(startAt.value, startAt.value + pageSize))
const writing = ref(false)
const drafts = ref(new Map<string, string>())
const changes = computed(() => entries.value.flatMap(({ id, source }) => {
  const text = drafts.value.get(id)
  return text === undefined || text === source ? [] : [{ type: 'patch' as const, id, patch: { text } }]
}))
function submit() {
  if (!changes.value.length || props.readOnly) return
  if (props.apply(current.value.id, { type: 'batch', commands: changes.value })) writing.value = false
}
watch(current, () => { writing.value = false })
const paperWidth = computed(() => previewPresets(props.doc.breakpoints)[props.device].width)
const positions = shallowRef(new Map<string, Point>())
const storageKey = 'yk:boards:v1:' + props.projectId
try {
  positions.value = readPositions(localStorage.getItem(storageKey), pages.value.map(p => p.id))
} catch { message.warning('无法读取画板位置，已使用自动排列') }
function persist() {
  try {
    if (!positions.value.size) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, JSON.stringify([...positions.value]))
  } catch { message.warning('无法保存画板位置，仅本次生效') }
}
const points = computed(() => {
  const grid = arrange(pages.value.length, width.value, height.value)
  return pages.value.map((p, i) => positions.value.get(p.id) ?? grid[i])
})
const camera = shallowRef({ x: 0, y: 0, scale: 1 })
const visible = computed(() => visibleBoards(points.value, camera.value, width.value, height.value, index.value))
const zoom = computed(() => camera.value.scale)
function fit() {
  camera.value = frame(points.value, width.value, height.value)
}
const layout = useManualRefHistory(positions, { capacity: 50 })
const { canUndo: canUndoLayout, canRedo: canRedoLayout } = layout
const multi = computed(() => selected.value.length > 1)
function commitLayout() {
  layout.commit()
  persist()
}
function restoreLayout(action: 'undo' | 'redo') {
  layout[action]()
  persist()
  fit()
}
function reset() {
  if (positions.value.size) {
    positions.value = new Map()
    commitLayout()
  }
  fit()
}
function place(origin: Point[], transform: (group: Point[]) => Point[]) {
  const ids = new Set(selected.value)
  const group = transform(origin.filter((_, i) => ids.has(pages.value[i].id)))
  let n = 0
  const next = pages.value.map((p, i) => ids.has(p.id) ? group[n++] : origin[i])
  const changed = next.some((p, i) => p.x !== origin[i].x || p.y !== origin[i].y)
  if (changed) positions.value = new Map(pages.value.map((p, i) => [p.id, next[i]]))
  else layout.reset()
  return changed
}
function align(mode: typeof boardAlignments[number]['key']) {
  if (place(points.value, group => alignBoards(group, mode))) commitLayout()
  fit()
  stage.value?.focus()
}
function selectAll() {
  selected.value = pages.value.map(p => p.id)
  stage.value?.focus()
}
watch([width, height], () => { cancel(); fit() })
watch(() => pages.value.map(p => p.id).join('|'), () => {
  cancel()
  selected.value = [props.pageId]
  positions.value = new Map([...positions.value].filter(([id]) => pages.value.some(p => p.id === id)))
  layout.commit()
  layout.clear()
  if (pages.value.length < 2) transferring.value = undefined
  fit()
})
watch(() => props.pageId, id => { selected.value = [id] })
function focusPage(id: string) {
  selected.value = [id]
  camera.value = frame([points.value[index.value]], width.value, height.value, 1.6)
}
function magnify(factor: number, anchor = { x: width.value / 2, y: height.value / 2 }) {
  camera.value = zoomAt(camera.value, anchor, factor)
}
function wheel(e: WheelEvent) {
  if (drag.value) return
  const rect = stage.value!.getBoundingClientRect()
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height.value : 1
  if (e.ctrlKey || e.metaKey) {
    magnify(Math.exp(-e.deltaY * unit / 300), { x: e.clientX - rect.left, y: e.clientY - rect.top })
  } else {
    const c = camera.value
    camera.value = { ...c, x: c.x - e.deltaX * unit, y: c.y - e.deltaY * unit }
  }
}
const marquee = shallowRef<ReturnType<typeof boardRect>>()
const drag = shallowRef<{
  pointer: number; start: Point; origin: Point[]; camera: Camera; before: string[]
  id?: string; extend: boolean; mode: 'move' | 'pan' | 'box'; moved: boolean
}>()
function start(e: PointerEvent) {
  if (drag.value || e.button > 1 || !stage.value || !e.isPrimary) return
  // 避免 pointerdown 后浏览器默认聚焦缩略图，导致 Escape 和方向键脱离工作区。
  e.preventDefault()
  const target = e.target as HTMLElement
  const board = target.closest<HTMLElement>('[data-board]')
  const id = board?.dataset.board
  const move = id && (target.closest('.board-name') || (multi.value && selected.value.includes(id)))
  drag.value = {
    pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin: points.value,
    camera: camera.value, before: selected.value, id, extend: e.shiftKey || e.ctrlKey || e.metaKey,
    mode: e.button === 1 ? 'pan' : !id ? 'box' : move ? 'move' : 'pan', moved: false,
  }
  stage.value.focus({ preventScroll: true })
  // 捕获目标也会收到后续点击，留在画板上才能正确触发双击进入。
  const captureTarget = board ?? stage.value
  captureTarget.setPointerCapture(e.pointerId)
}
function shift(e: PointerEvent) {
  const d = drag.value
  if (!d || d.pointer !== e.pointerId) return
  const dx = e.clientX - d.start.x
  const dy = e.clientY - d.start.y
  if (!d.moved && Math.hypot(dx, dy) < 4) return
  d.moved = true
  const c = d.camera
  if (d.mode === 'move' && d.id) {
    if (!d.before.includes(d.id)) selected.value = d.extend ? [...d.before, d.id] : [d.id]
    place(d.origin, group => moveBoards(group, { x: dx / c.scale, y: dy / c.scale }))
  } else if (d.mode === 'box') {
    const rect = stage.value!.getBoundingClientRect()
    const a = { x: d.start.x - rect.left, y: d.start.y - rect.top }
    const box = boardRect(a, { x: a.x + dx, y: a.y + dy }, c)
    marquee.value = box
    const hits = pages.value.filter((_, i) => intersectsBoard(d.origin[i], box)).map(p => p.id)
    selected.value = d.extend ? [...new Set([...d.before, ...hits])] : hits
  } else camera.value = { ...c, x: c.x + dx, y: c.y + dy }
}
function cancel() {
  const d = drag.value
  if (!d) return
  selected.value = d.before
  camera.value = d.camera
  layout.reset()
  drag.value = marquee.value = undefined
}
function end(e: PointerEvent) {
  const d = drag.value
  if (!d || d.pointer !== e.pointerId) return
  if (e.type !== 'pointerup') return cancel()
  shift(e)
  drag.value = marquee.value = undefined
  if (d.moved) {
    if (d.mode === 'move' && positions.value !== layout.last.value.snapshot) commitLayout()
    if (!selected.value.length) selected.value = [d.before.at(-1)!]
  } else if (e.button === 0) {
    const id = d.id ?? current.value.id
    if (!d.extend) selected.value = [id]
    else if (d.id && !d.before.includes(id)) selected.value = [...d.before, id]
    else if (d.id && multi.value) selected.value = d.before.filter(item => item !== id)
  }
}
function keyboard(e: KeyboardEvent) {
  if (e.key === 'Escape' && (drag.value || multi.value)) {
    e.stopPropagation()
    e.preventDefault()
    if (drag.value) cancel()
    else selected.value = [current.value.id]
    return
  }
  if (drag.value || e.altKey) return
  const step = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : 0
  if (e.ctrlKey || e.metaKey) {
    if (e.key.toLowerCase() === 'a') selectAll()
    else if (e.key.toLowerCase() === 'z') restoreLayout(e.shiftKey ? 'redo' : 'undo')
    else return
  } else if (step && multi.value) {
    const offset = step * (e.shiftKey ? 10 : 1)
    const delta = ['ArrowLeft', 'ArrowRight'].includes(e.key) ? { x: offset, y: 0 } : { x: 0, y: offset }
    if (place(points.value, group => moveBoards(group, delta))) commitLayout()
  } else if (step) {
    const next = pages.value[(index.value + step + pages.value.length) % pages.value.length].id
    if (e.shiftKey && next !== active.value) selected.value = [active.value, next]
    else focusPage(next)
  } else if (e.key === 'Enter') emit('edit', current.value.id)
  else if (e.key === '0') fit()
  else if (e.key === '+' || e.key === '=') magnify(1.25)
  else if (e.key === '-') magnify(0.8)
  else return
  e.preventDefault()
}
</script>

<template>
  <NModal v-model:show="show" transform-origin="center" :close-on-esc="!drag" @after-leave="emit('close')">
    <!-- Naive UI 的焦点约束以 div 根节点定位弹窗内容，否则键盘焦点会被重置。 -->
    <div role="dialog" aria-modal="true" aria-label="多画板" class="board-modal" data-canvas-key-scope>
      <header class="board-bar">
        <strong class="board-title">多画板 · {{ pages.length }}</strong>
        <NSelect class="board-pages" size="small" :value="current.id" :options="options" aria-label="定位画板" @update:value="focusPage" />
        <LayerPageMenu v-if="!readOnly" :page="current" :pages="pages" @page-command="apply(current.id, $event)" />
        <div v-if="!readOnly" class="board-history">
          <Tool label="撤销" :disabled="!canUndo" @click="emit('rewind', 'undo')"><IconUndo /></Tool>
          <Tool label="重做" :disabled="!canRedo" @click="emit('rewind', 'redo')"><IconRedo /></Tool>
        </div>
        <NButton type="primary" size="small" @click="emit('edit', current.id)">进入画布</NButton>
        <Tool label="关闭多画板" @click="show = false"><IconClose /></Tool>
      </header>
      <div ref="stage" class="board-stage" tabindex="0" role="group" aria-label="画板工作区"
        @pointerdown="start" @pointermove="shift" @pointerup="end" @pointercancel="end" @lostpointercapture="end" @wheel.prevent="wheel"
        @keydown="keyboard"
        :style="{ backgroundPosition: camera.x + 'px ' + camera.y + 'px' }">
        <div class="board-world" :style="{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + zoom + ')' }">
          <div v-for="(page, i) in pages" :key="page.id" class="board-frame" :data-board="page.id"
            @dblclick.exact="emit('edit', page.id)"
            :class="{ 'board-active': page.id === current.id, 'board-selected': selected.includes(page.id), 'board-target': page.id === hover }"
            :style="{ left: points[i].x + 'px', top: points[i].y + 'px', width: boardSize.width + 'px', height: boardSize.height + 'px' }">
            <div class="board-name">{{ String(i+1).padStart(2, '0') }}　{{ page.name }}</div>
            <div v-if="visible.has(i) && page.nodes.length" inert class="board-paper"
              :style="{ width: paperWidth + 'px', zoom: boardSize.width / paperWidth }">
              <PresentedPage :doc="doc" :page="covers[i]" :assets="assets" :sources="sources" :device="device" />
            </div>
            <div v-else class="board-summary">
              <strong>{{ page.name }}</strong>
              <div v-for="block in page.nodes.slice(0, 6)" :key="block.id" class="board-block">{{ block.name }}</div>
            </div>
          </div>
          <div v-if="marquee" class="board-marquee" :style="{
            left: marquee.x + 'px', top: marquee.y + 'px', width: marquee.width + 'px',
            height: marquee.height + 'px', borderWidth: 1 / zoom + 'px',
          }" />
        </div>
      </div>
      <div v-if="transferring && !readOnly" class="board-transfer">
        <NSelect v-model:value="layerId" class="board-layer" size="small" filterable
          :aria-label="transferring === '复制' ? '要复制的图层' : '要移动的顶层图层'"
          :options="layerOptions" :placeholder="transferring === '复制' ? '选择图层' : '选择顶层图层'" />
        <NSelect v-model:value="edge" size="small" aria-label="插入位置"
          :options="[{label:'页首',value:'start'}, {label:'页尾',value:'end'}]" />
        <NSelect v-model:value="destination" size="small" aria-label="目标画板" :options="others" placeholder="目标画板" />
        <NButton type="primary" size="small" :disabled="!layerId || !destination" @click="transfer(destination)">{{ transferring }}</NButton>
        <NButton class="board-grip" size="small" :disabled="!layerId" aria-label="拖至目标画板" title="拖至目标画板"
          @pointerdown="dragRoot" @pointermove="trackRoot" @pointerup="trackRoot" @lostpointercapture="hover = undefined">
          <template #icon><IconDragDotVertical /></template>拖放
        </NButton>
      </div>
      <footer class="board-controls">
        <div v-if="!readOnly" class="board-actions">
          <template v-if="pages.length > 1">
            <NButton v-for="action in (['移动', '复制'] as const)" :key="action" size="small"
              :aria-pressed="transferring === action" :type="transferring === action ? 'primary' : 'default'"
              @click="transferring = transferring === action ? undefined : action">跨页{{ action }}</NButton>
          </template>
          <NButton size="small" :disabled="!entries.length" @click="drafts.clear(); copyPage = 1; writing = true">改文案</NButton>
        </div>
        <div class="board-actions" role="group" aria-label="画板布局">
          <Tool label="全选画板" @click="selectAll"><IconSelectAll /></Tool>
          <output class="board-count">已选 {{ selected.length }}</output>
          <NDropdown trigger="click" placement="top" :options="[...boardAlignments]" :disabled="!multi" @select="align">
            <NButton size="small" aria-label="对齐画板" aria-haspopup="menu" :disabled="!multi">
              <template #icon><IconAlignLeft /></template>对齐
            </NButton>
          </NDropdown>
          <Tool label="撤销画板布局" :disabled="!canUndoLayout" @click="restoreLayout('undo')"><IconUndo /></Tool>
          <Tool label="重做画板布局" :disabled="!canRedoLayout" @click="restoreLayout('redo')"><IconRedo /></Tool>
          <Tool label="重新排列画板" @click="reset"><IconRefresh /></Tool>
        </div>
        <div class="board-actions">
          <Tool label="缩小画板" :disabled="zoom <= minZoom" @click="magnify(0.8)"><IconMinus /></Tool>
          <output class="board-zoom">{{ Math.round(zoom * 100) }}%</output>
          <Tool label="放大画板" :disabled="zoom >= maxZoom" @click="magnify(1.25)"><IconPlus /></Tool>
          <Tool label="适合全部画板" @click="fit"><IconExpand /></Tool>
        </div>
      </footer>
      <NModal v-model:show="writing" preset="card" :title="current.name + ' · 改文案'"
        :style="{ width: 'min(520px, calc(100% - 24px))' }" :mask-closable="false">
        <div :key="copyPage" class="board-copy">
          <label v-for="(item, i) in copyRows" :key="item.id" class="board-entry">
            {{ item.kind }} {{ startAt + i + 1 }}
            <NInput type="textarea" :autosize="{ minRows: 1, maxRows: 4 }" :maxlength="4000"
              :input-props="{ 'aria-label': item.kind + ' ' + (startAt + i + 1) }"
              :value="drafts.get(item.id) ?? item.source" @update:value="drafts.set(item.id, $event)" />
          </label>
        </div>
        <template #footer>
          <NPagination v-if="entries.length > pageSize" v-model:page="copyPage" :page-size="pageSize"
            :item-count="entries.length" :page-slot="5" size="small" />
          <div class="board-controls">
            <NButton @click="writing = false">取消</NButton>
            <NButton type="primary" :disabled="!changes.length || changes.some(c => !c.patch.text.trim())" @click="submit">
              应用 {{ changes.length }} 处修改
            </NButton>
          </div>
        </template>
      </NModal>
    </div>
  </NModal>
</template>

<style scoped>
.board-modal { width:100%; height:100dvh; display:grid; grid-template-rows:auto minmax(0,1fr) auto; background:var(--subtle); color:var(--ink) }
.board-bar,.board-controls,.board-history { display:flex; align-items:center; gap:6px }
.board-bar,.board-controls { padding:10px 16px; background:var(--surface) }
.board-controls { justify-content:center; flex-wrap:wrap; font-variant-numeric:tabular-nums; border-top:1px solid var(--line); padding-bottom:max(8px,env(safe-area-inset-bottom)) }
.board-transfer { display:grid; grid-template-columns:minmax(0,280px) 88px minmax(0,200px) auto auto; justify-content:center; gap:8px; padding:10px; background:var(--surface); border-top:1px solid var(--line) }
.board-grip { touch-action:none; cursor:grab }
@media(max-width:600px){.board-transfer {grid-template-columns:minmax(0,1fr) 82px auto}.board-layer {grid-column:span 2}}
.board-bar { border-bottom:1px solid var(--line) }
.board-title { margin-right:12px; white-space:nowrap }
.board-history { margin-right:auto }
.board-pages { width:min(200px,35%); min-width:0; flex:1; max-width:230px }
.board-stage { overflow:clip; position:relative; touch-action:none; cursor:crosshair; user-select:none; background-image:radial-gradient(var(--line) 1px,transparent 1px); background-size:20px 20px }
.board-stage:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
.board-frame { cursor:grab }
.board-frame:active { cursor:grabbing }
.board-marquee { position:absolute; z-index:3; pointer-events:none; border:solid var(--accent); background:color-mix(in srgb,var(--accent) 12%, transparent) }
.board-world,.board-frame { position:absolute; transform-origin:0 0 }
.board-world { top:0; left:0 }
.board-frame { border-radius:6px; overflow:hidden; background:white; box-shadow:0 4px 18px #17203718; outline:1px solid var(--line); contain:strict }
.board-selected { outline:3px solid var(--accent); z-index:1 }
.board-active { z-index:2 }
.board-selected .board-name { background:color-mix(in srgb,var(--accent) 18%,var(--surface)) }
.board-target { outline:5px dashed var(--accent); z-index:2 }
.board-name { font-size:16px; font-weight:600; padding:0 14px; line-height:42px; background:var(--surface); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:move }
.board-active .board-name { background:var(--accent); color:var(--on-accent,#fff) }
.board-paper { pointer-events:none; color-scheme:light }
.board-copy { display:grid; gap:14px; max-height:55dvh; overflow:auto; padding:2px 6px }
.board-entry { display:grid; min-width:0; gap:4px; font-size:13px; color:var(--muted) }
.board-summary { padding:24px; color:#374151; overflow-wrap:anywhere }
.board-block { margin-top:12px; background:#f4f6fa; border-radius:4px; padding:12px }
@media(max-width:660px){.board-title { display:none }.board-bar{ padding:8px; gap:3px }.board-history{ gap:0 }}
@media(max-width:460px){.board-pages{ max-width:none }.board-controls{ padding-inline:4px; gap:2px }}
.board-actions {display:flex; justify-content:center; align-items:center; gap:4px}
.board-count,.board-zoom {font-size:13px; min-width:48px; text-align:center}
.board-count {color:var(--muted)}
@media(max-width:460px){.board-actions {flex-basis:100%}}
</style>
