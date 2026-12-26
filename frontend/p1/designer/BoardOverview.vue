<script setup lang="ts">
import { computed, provide, ref, shallowRef, watch, type Component } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NButton, NModal, NSelect, NInput, NPagination, useMessage } from 'naive-ui'
import { IconDragDotVertical } from '@arco-design/web-vue/es/icon'
import { copyEntries } from './presentation'
import { IconClose, IconExpand, IconMinus, IconPlus, IconRefresh, IconUndo, IconRedo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import LayerPageMenu from './LayerPageMenu.vue'
import PresentedPage from './PresentedPage.vue'
import { flowHostKey } from './interaction'
import { liveSite } from './visitor'
import { previewPresets, type PreviewInput } from './breakpointPreview'
import type { Command } from './model'
import { arrange, boardSize, frame, maxZoom, minZoom, readPositions, visibleBoards, zoomAt, type Point } from './boardCamera'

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
const active = ref(props.pageId)
const pages = computed(() => props.doc.pages)
// 总览是页面首屏，不为屏幕外的上千个根区块创建组件。
const covers = computed(() => pages.value.map(p => p.nodes.length > 48
  ? { ...p, nodes: p.nodes.slice(0, 48) } : p))
const options = computed(() => pages.value.map(p => ({ value: p.id, label: p.name })))
const index = computed(() => Math.max(0, pages.value.findIndex(p => p.id === active.value)))
const current = computed(() => pages.value[index.value])
const message = useMessage()
const transferring = ref(false)
const rootId = ref<string>()
const destination = ref<string>()
const edge = ref<'start' | 'end'>('end')
const hover = ref<string>()
const roots = computed(() => current.value.nodes.map((n,i) => ({
  label: (i+1) + ' · ' + (n.name || n.text || '图层').slice(0,48), value: n.id, disabled: !!n.locked,
})))
const others = computed(() => options.value.filter(p => p.value !== current.value.id))
watch([current, transferring], () => {
  rootId.value = roots.value.find(r => !r.disabled)?.value
  destination.value = undefined
  hover.value = undefined
})
function transfer(to?: string) {
  if (!to || !rootId.value || props.readOnly || !others.value.some(o => o.value === to)) return
  if (props.apply(current.value.id, { type:'transferRoot', id:rootId.value, destination:to, edge:edge.value })) {
    active.value = to
    transferring.value = false
    message.success('已移至「' + current.value.name + '」' + (edge.value === 'start' ? '页首' : '页尾'))
  }
}
function targetAt(e: PointerEvent) {
  const id = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-board]')?.dataset.board
  return id === active.value ? undefined : id
}
function dragRoot(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary || !rootId.value) return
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
function reset() {
  positions.value = new Map()
  persist()
  fit()
}
watch([width, height], fit)
watch(() => pages.value.map(p => p.id).join('|'), () => {
  active.value = props.pageId
  positions.value = new Map([...positions.value].filter(([id]) => pages.value.some(p => p.id === id)))
  fit()
})
watch(() => props.pageId, id => { active.value = id })
function focusPage(id: string) {
  active.value = id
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
const drag = shallowRef<{ pointer: number; start: Point; origin: Point; id?: string; move: boolean }>()
function start(e: PointerEvent) {
  if (drag.value || e.button > 1 || !stage.value) return
  const target = e.target as HTMLElement
  const board = target.closest<HTMLElement>('[data-board]')
  const id = board?.dataset.board
  const move = !!id && e.button === 0 && !!target.closest('.board-name')
  const origin = move ? points.value[pages.value.findIndex(p => p.id === id)] : camera.value
  drag.value = { pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin, id, move }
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
  if (d.move && d.id) {
    active.value = d.id
    positions.value = new Map(positions.value).set(d.id, { x: d.origin.x + dx / zoom.value, y: d.origin.y + dy / zoom.value })
  } else camera.value = { scale: zoom.value, x: d.origin.x + dx, y: d.origin.y + dy }
}
function end(e: PointerEvent) {
  const d = drag.value
  if (!d || d.pointer !== e.pointerId) return
  drag.value = undefined
  if (d.move && d.id) {
    if (e.type === 'pointerup') {
      positions.value = new Map(pages.value.map((p, i) => [p.id, points.value[i]]))
      persist()
    }
    else positions.value = new Map(positions.value).set(d.id, d.origin)
  }
  if (e.type === 'pointerup' && d.id && Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < 4)
    active.value = d.id
}
function keyboard(e: KeyboardEvent) {
  if (e.ctrlKey || e.metaKey || e.altKey) return
  const step = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : 0
  if (step) focusPage(pages.value[(index.value + step + pages.value.length) % pages.value.length].id)
  else if (e.key === 'Enter') emit('edit', current.value.id)
  else if (e.key === '0') fit()
  else if (e.key === '+' || e.key === '=') magnify(1.25)
  else if (e.key === '-') magnify(0.8)
  else return
  e.preventDefault()
}
</script>

<template>
  <NModal v-model:show="show" transform-origin="center" @after-leave="emit('close')">
    <section role="dialog" aria-modal="true" aria-label="多画板" class="board-modal" data-canvas-key-scope>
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
        @pointerdown="start" @pointermove="shift" @pointerup="end" @lostpointercapture="end" @wheel.prevent="wheel"
        @keydown="keyboard"
        :style="{ backgroundPosition: camera.x + 'px ' + camera.y + 'px' }">
        <div class="board-world" :style="{ transform: 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + zoom + ')' }">
          <div v-for="(page, i) in pages" :key="page.id" class="board-frame" :data-board="page.id"
            @dblclick="emit('edit', page.id)"
            :class="{ 'board-active': page.id === current.id, 'board-target': page.id === hover }"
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
        </div>
      </div>
      <div v-if="transferring && !readOnly" class="board-transfer">
        <NSelect v-model:value="rootId" size="small" aria-label="要移动的顶层图层" filterable
          :options="roots" placeholder="选择顶层图层" />
        <NSelect v-model:value="edge" size="small" aria-label="插入位置"
          :options="[{label:'页首',value:'start'}, {label:'页尾',value:'end'}]" />
        <NSelect v-model:value="destination" size="small" aria-label="目标画板" :options="others" placeholder="目标画板" />
        <NButton type="primary" size="small" :disabled="!rootId || !destination" @click="transfer(destination)">移动</NButton>
        <NButton class="board-grip" size="small" :disabled="!rootId" aria-label="拖至目标画板" title="拖至目标画板"
          @pointerdown="dragRoot" @pointermove="trackRoot" @pointerup="trackRoot" @lostpointercapture="hover = undefined">
          <template #icon><IconDragDotVertical /></template>拖放
        </NButton>
      </div>
      <footer class="board-controls">
        <div v-if="!readOnly" class="board-actions">
          <NButton v-if="pages.length > 1" size="small" :aria-pressed="transferring" :type="transferring ? 'primary' : 'default'" @click="transferring = !transferring">跨页移动</NButton>
          <NButton size="small" :disabled="!entries.length" @click="drafts.clear(); copyPage = 1; writing = true">改文案</NButton>
        </div>
        <Tool label="缩小画板" :disabled="zoom <= minZoom" @click="magnify(0.8)"><IconMinus /></Tool>
        <output>{{ Math.round(zoom * 100) }}%</output>
        <Tool label="放大画板" :disabled="zoom >= maxZoom" @click="magnify(1.25)"><IconPlus /></Tool>
        <Tool label="适合全部画板" @click="fit"><IconExpand /></Tool>
        <Tool label="重新排列画板" @click="reset"><IconRefresh /></Tool>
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
    </section>
  </NModal>
</template>

<style scoped>
.board-modal { width:100%; height:100dvh; display:grid; grid-template-rows:auto minmax(0,1fr) auto; background:var(--subtle); color:var(--ink) }
.board-bar,.board-controls,.board-history { display:flex; align-items:center; gap:6px }
.board-bar,.board-controls { padding:10px 16px; background:var(--surface) }
.board-controls { justify-content:center; flex-wrap:wrap; font-variant-numeric:tabular-nums; border-top:1px solid var(--line); padding-bottom:max(8px,env(safe-area-inset-bottom)) }
.board-transfer { display:grid; grid-template-columns:minmax(0,280px) 88px minmax(0,200px) auto auto; justify-content:center; gap:8px; padding:10px; background:var(--surface); border-top:1px solid var(--line) }
.board-grip { touch-action:none; cursor:grab }
@media(max-width:600px){.board-transfer {grid-template-columns:minmax(0,1fr) 82px auto}.board-transfer :first-child {grid-column:span 2}}
.board-bar { border-bottom:1px solid var(--line) }
.board-title { margin-right:12px; white-space:nowrap }
.board-history { margin-right:auto }
.board-pages { width:min(200px,35%); min-width:0; flex:1; max-width:230px }
.board-stage { overflow:clip; position:relative; touch-action:none; cursor:grab; user-select:none; background-image:radial-gradient(var(--line) 1px,transparent 1px); background-size:20px 20px }
.board-stage:focus-visible { outline:2px solid var(--accent); outline-offset:-2px }
.board-stage:active { cursor:grabbing }
.board-world,.board-frame { position:absolute; transform-origin:0 0 }
.board-world { top:0; left:0 }
.board-frame { border-radius:6px; overflow:hidden; background:white; box-shadow:0 4px 18px #17203718; outline:1px solid var(--line); contain:strict }
.board-active { outline:3px solid var(--accent); z-index:1 }
.board-target { outline:5px dashed var(--accent); z-index:2 }
.board-name { font-size:16px; font-weight:600; padding:0 14px; line-height:42px; background:var(--surface); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:move }
.board-active .board-name { background:var(--accent); color:var(--on-accent,#fff) }
.board-paper { pointer-events:none; color-scheme:light }
.board-copy { display:grid; gap:14px; max-height:55dvh; overflow:auto; padding:2px 6px }
.board-entry { display:grid; min-width:0; gap:4px; font-size:13px; color:var(--muted) }
.board-summary { padding:24px; color:#374151; overflow-wrap:anywhere }
.board-block { margin-top:12px; background:#f4f6fa; border-radius:4px; padding:12px }
@media(max-width:660px){.board-title { display:none }.board-bar{ padding:8px; gap:3px }.board-history{ gap:0 }}
@media(max-width:460px){.board-history{ display:none }.board-controls{ padding-inline:4px; gap:2px }}
.board-actions {display:flex; justify-content:center; gap:4px}
@media(max-width:370px){.board-actions {flex-basis:100%}}
</style>
