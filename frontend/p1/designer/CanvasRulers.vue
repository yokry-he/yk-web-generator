<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { NButton, NInput, type InputInst } from 'naive-ui'
import { IconCheck, IconClose } from '@arco-design/web-vue/es/icon'
import { guideInput, guideLimit, guideValue, rulerTicks, type Axis, type Guide, type RulerRange } from './transformRulers'

const props = defineProps<{ sheet: HTMLElement; viewport: HTMLElement; zoom: number }>()
const guides = defineModel<Guide[]>({ required: true })
defineEmits<{ close: [] }>()
const root = shallowRef<HTMLElement>()
const axes = ['x', 'y'] as const
const names = { x: '垂直参考线', y: '水平参考线' }
const other = (axis: Axis) => axis === 'x' ? 'y' : 'x'
const px = (n: number) => n + 'px'
const position = (axis: Axis, offset: number) => axis === 'x' ? { left: px(offset) } : { top: px(offset) }
const ranges = shallowRef<Record<Axis, RulerRange>>()
const distances = computed(() => {
  const active = draft.value
  if (!active || !ranges.value) return ''
  let start = 0
  let end = ranges.value[active.axis].length
  for (const line of guides.value) {
    if (line.axis !== active.axis || line.id === active.id) continue
    if (line.at < active.at) start = Math.max(start, line.at)
    else end = Math.min(end, line.at)
  }
  const distance = (n: number) => Math.round(n * 100) / 100
  return ' · ' + distance(active.at - start) + ' / ' + distance(end - active.at) + ' px'
})
const ticks = computed(() => {
  const r = ranges.value
  return r && { x: rulerTicks(r.x), y: rulerTicks(r.y) }
})

interface Drag {
  button: HTMLElement
  pointerId: number
  guide: Guide
  offset: number
  existing: boolean
  startPixel: number
  moved: boolean
  latest: PointerEvent
}
let drag: Drag | undefined
const draft = shallowRef<Guide>()
const removing = shallowRef(false)
const editor = shallowRef<HTMLElement>()
const input = shallowRef<InputInst>()
const editing = shallowRef<Guide>()
const coordinate = shallowRef('')
const result = computed(() => {
  const guide = editing.value
  if (guide && ranges.value) return guideInput(coordinate.value, guide, guides.value, ranges.value[guide.axis].length)
})

function focusGuide(guide: Guide) {
  const tab = root.value?.querySelector<HTMLElement>('[data-guide="' + guide.id + '"]')
  const rail = root.value?.querySelector<HTMLElement>('.ruler-' + other(guide.axis))
  const target = tab ?? rail
  target?.focus({ preventScroll: true })
}

function edit(guide: Guide) {
  if (drag) return
  editing.value = guide
  coordinate.value = String(guide.at)
  nextTick(() => input.value?.select())
}

function closeEditor(save = false) {
  const original = editing.value
  const next = result.value?.value
  if (!original || (save && !next)) return
  editing.value = undefined
  if (save && next && next.at !== original.at) apply(next)
  else focusGuide(original)
}

// 只观察下一次按下，避免打开编辑框的 pointerup 随后触发外部 click。
useEventListener(window, 'pointerdown', (event) => {
  if (editor.value && !event.composedPath().includes(editor.value)) editing.value = undefined
}, { capture: true })
watch(guides, () => {
  editing.value = undefined
  cancel()
})
const visible = computed(() => {
  const r = ranges.value
  if (!r) return []
  const list = guides.value.filter((guide) => guide.id !== draft.value?.id)
  if (draft.value) list.push(draft.value)
  return list.flatMap((guide) => {
    const range = r[guide.axis]
    const offset = range.origin + guide.at * range.scale
    return guide.at <= range.length && offset >= 0 && offset <= range.view ? [{ guide, offset }] : []
  })
})

function measure() {
  const rect = props.sheet.getBoundingClientRect()
  const view = props.viewport.getBoundingClientRect()
  const scale = props.zoom / 100
  ranges.value = {
    x: { origin: rect.left - view.left, length: Math.round(rect.width / scale), view: props.viewport.clientWidth, scale },
    y: { origin: rect.top - view.top, length: Math.round(rect.height / scale), view: props.viewport.clientHeight, scale },
  }
  return view
}

function update(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  const { axis } = drag.guide
  const view = measure()
  const pixel = axis === 'x' ? event.clientX - view.left : event.clientY - view.top
  drag.latest = event
  if (drag.existing && !drag.moved && Math.abs(pixel - drag.startPixel) < 2) return
  drag.moved = true
  removing.value = pixel < 0
  draft.value = { ...drag.guide, at: guideValue(ranges.value![axis], pixel - drag.offset) }
}

function cancel(event?: PointerEvent) {
  if (!drag || (event && event.pointerId !== drag.pointerId)) return
  const { button, pointerId } = drag
  drag = undefined
  draft.value = undefined
  removing.value = false
  if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId)
}

function newGuide(axis: Axis): Guide {
  const range = ranges.value![axis]
  const id = Math.max(0, ...guides.value.map((guide) => guide.id)) + 1
  return { id, axis, at: guideValue(range, range.view / 2) }
}

function start(event: PointerEvent, axis: Axis, existing?: Guide) {
  if (drag || event.button !== 0 || (!existing && guides.value.length >= guideLimit)) return
  editing.value = undefined
  const view = measure()
  const button = root.value
  if (!button) return
  const range = ranges.value![axis]
  const pixel = axis === 'x' ? event.clientX - view.left : event.clientY - view.top
  const handle = event.currentTarget as HTMLElement
  handle.focus({ preventScroll: true })
  button.setPointerCapture(event.pointerId)
  drag = {
    button, pointerId: event.pointerId, guide: existing ?? newGuide(axis), latest: event,
    offset: existing ? pixel - range.origin - existing.at * range.scale : 0,
    existing: !!existing, startPixel: pixel, moved: false,
  }
  update(event)
}

function apply(guide: Guide, remove = false) {
  const remaining = guides.value.filter((item) => item.id !== guide.id)
  if (remove || remaining.some((item) => item.axis === guide.axis && item.at === guide.at)) {
    guides.value = remaining
    root.value?.querySelector<HTMLElement>('.ruler-' + other(guide.axis))?.focus()
    return
  }
  guides.value = [...remaining, guide]
  nextTick(() => focusGuide(guide))
}

function finish(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  update(event)
  const next = draft.value
  const remove = removing.value
  const { existing, moved, guide } = drag
  cancel()
  if (existing && !moved) return edit(guide)
  if (next && (!remove || existing)) apply(next, remove)
}

function onKey(event: KeyboardEvent, guide: Guide) {
  if (drag || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) edit(guide)
    return
  }
  const range = ranges.value![guide.axis]
  const step = event.shiftKey ? 10 : 1
  const values: Record<string, number> = {
    ArrowLeft: guide.at - step, ArrowRight: guide.at + step,
    ArrowUp: guide.at - step, ArrowDown: guide.at + step,
    Home: 0, End: range.length,
  }
  const remove = event.key === 'Delete' || event.key === 'Backspace'
  if (!remove && !Object.hasOwn(values, event.key)) return
  event.preventDefault()
  event.stopPropagation()
  if (remove) {
    if (!event.repeat) apply(guide, true)
  } else {
    const at = Math.max(0, Math.min(range.length, Math.round(values[event.key] * 100) / 100))
    if (at !== guide.at) apply({ ...guide, at })
  }
}

useEventListener(window, 'keydown', (event) => {
  if (event.key !== 'Escape' || !drag) return
  event.preventDefault()
  cancel()
}, { capture: true })
useEventListener(window, 'blur', () => cancel())
useEventListener(() => props.viewport, 'scroll', () => drag ? update(drag.latest) : measure(), { passive: true })
useResizeObserver(() => [props.sheet, props.viewport], measure)
watch(() => props.zoom, () => {
  cancel()
  measure()
}, { immediate: true, flush: 'post' })
onBeforeUnmount(() => cancel())
</script>

<template>
  <div
    ref="root"
    class="canvas-rulers"
    :data-canvas-key-scope="draft || editing ? '' : undefined"
    @pointermove="update"
    @pointerup="finish"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
  >
    <template v-if="ticks && ranges">
      <NButton
        v-for="axis in axes" :key="axis"
        text native-focus-behavior
        class="canvas-rule" :class="'ruler-' + axis"
        :disabled="guides.length >= guideLimit"
        :title="'添加' + names[other(axis)]"
        :aria-label="'添加' + names[other(axis)]"
        @pointerdown.stop.prevent="start($event, other(axis))"
        @click="$event.detail === 0 && !drag && apply(newGuide(other(axis)))"
      >
        <span
          v-for="tick in ticks[axis]" :key="tick.value"
          class="ruler-tick" :class="{ 'ruler-major': tick.major }"
          aria-hidden="true" :style="position(axis, tick.offset)"
        >{{ tick.major ? tick.value : '' }}</span>
      </NButton>
      <NButton text class="ruler-origin" aria-label="隐藏标尺和参考线" title="隐藏标尺和参考线" @click="$emit('close')">
        <IconClose aria-hidden="true" />
      </NButton>
      <div
        v-for="{ guide, offset } in visible" :key="guide.id"
        class="ruler-guide" :class="['guide-' + guide.axis, { 'guide-active': draft?.id === guide.id }]"
        :style="position(guide.axis, offset)"
      >
        <NButton
          text native-focus-behavior class="guide-tab"
          :data-guide="guide.id" role="slider"
          :aria-label="names[guide.axis]"
          :aria-valuenow="guide.at" :aria-valuemin="0" :aria-valuemax="ranges[guide.axis].length"
          :aria-valuetext="guide.at + ' px'"
          :aria-orientation="guide.axis === 'x' ? 'horizontal' : 'vertical'"
          :title="names[guide.axis] + ' · ' + guide.at + ' px · 编辑位置'"
          @pointerdown.stop.prevent="start($event, guide.axis, guide)"
          @click="$event.detail === 0 && edit(guide)"
          @keydown="onKey($event, guide)"
        />
      </div>
      <form v-if="editing" ref="editor" class="guide-editor" :aria-label="names[editing.axis] + '位置'"
        @submit.prevent="closeEditor(true)" @keydown.stop @keydown.esc.prevent="closeEditor()" @pointerdown.stop>
        <NInput ref="input" v-model:value="coordinate" size="small" :status="result?.error ? 'error' : undefined"
          :input-props="{ 'aria-label': names[editing.axis] + '坐标', inputmode: 'decimal' }">
          <template #prefix>{{ editing?.axis.toUpperCase() }}</template>
          <template #suffix>px</template>
        </NInput>
        <NButton size="small" type="primary" attr-type="submit" :disabled="!result?.value"
          aria-label="确认参考线位置" title="确认参考线位置">
          <template #icon><IconCheck /></template>
        </NButton>
        <NButton size="small" aria-label="取消编辑参考线" title="取消编辑参考线" @click="closeEditor()">
          <template #icon><IconClose /></template>
        </NButton>
        <span v-if="result?.error" class="guide-error" role="alert">{{ result.error }}</span>
      </form>
      <span v-if="draft" class="ruler-readout" role="status">
        {{ removing ? '移出画布' : names[draft.axis] + ' · ' + draft.at + ' px' + distances }}
      </span>
    </template>
  </div>
</template>

<style scoped>
.canvas-rulers {
  position: absolute;
  inset: 0;
  z-index: 6;
  overflow: clip;
  pointer-events: none;
  user-select: none;
  --guide: #008fa5;
}
.canvas-rule.n-button,
.ruler-origin.n-button,
.guide-tab.n-button {
  position: absolute;
  pointer-events: auto;
  padding: 0;
  touch-action: none;
  background: var(--surface);
  color: var(--body);
  border-radius: 0;
  overflow: clip;
}
.canvas-rule:focus-visible,
.ruler-origin:focus-visible,
.guide-tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.ruler-origin.n-button {
  inset: 0 auto auto 0;
  width: var(--rail);
  height: var(--rail);
  font-size: 13px;
}
.ruler-x.n-button {
  top: 0;
  left: var(--rail);
  width: calc(100% - var(--rail));
  height: var(--rail);
  border-bottom: 1px solid var(--line);
  cursor: ns-resize;
}
.ruler-y.n-button {
  left: 0;
  top: var(--rail);
  height: calc(100% - var(--rail));
  width: var(--rail);
  border-right: 1px solid var(--line);
  cursor: ew-resize;
}
.ruler-tick {
  position: absolute;
  bottom: 0;
  height: 4px;
  border-left: 1px solid var(--line);
  padding-left: 3px;
  font: 10px/14px var(--font);
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.ruler-y .ruler-tick {
  bottom: auto;
  right: 0;
  transform-origin: right top;
  transform: rotate(90deg) translateX(100%);
}
.ruler-major {
  height: calc(var(--rail) - 4px);
  border-color: var(--muted);
}
.ruler-guide {
  position: absolute;
  background: var(--guide);
  transition-property: none;
  box-shadow: 0 0 0 0.5px #fff8;
}
.guide-x {
  margin-left: var(--rail);
  top: var(--rail);
  bottom: 0;
  width: 1px;
}
.guide-y {
  margin-top: var(--rail);
  left: var(--rail);
  right: 0;
  height: 1px;
}
.guide-tab.n-button {
  background: transparent;
  width: var(--rail);
  height: var(--rail);
}
.guide-tab::before {
  content: '';
  width: 8px;
  height: 11px;
  background: var(--guide);
  clip-path: polygon(0 0, 100% 0, 100% 64%, 50% 100%, 0 64%);
  position: absolute;
}
.guide-x .guide-tab {
  top: 0;
  transform: translate(-50%, -100%);
  cursor: ew-resize;
}
.guide-y .guide-tab {
  left: 0;
  transform: translate(-100%, -50%) rotate(-90deg);
  cursor: ns-resize;
}
.guide-active,
.ruler-guide:focus-within,
.ruler-guide:hover {
  --guide: var(--accent);
  z-index: 1;
}
.guide-editor {
  position: absolute;
  inset: calc(var(--rail) + 6px) 8px auto auto;
  z-index: 2;
  box-sizing: border-box;
  width: min(240px, calc(100% - var(--rail) - 16px));
  padding: 8px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 6px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 6px;
  pointer-events: auto;
  user-select: text;
}
.guide-error {
  grid-column: 1 / -1;
  color: var(--body);
  font-size: 12px;
}
.ruler-readout {
  position: absolute;
  right: 16px;
  bottom: 16px;
  border-radius: 4px;
  background: var(--ink);
  color: var(--surface);
  padding: 4px 8px;
  font: 12px/18px var(--font);
  font-variant-numeric: tabular-nums;
}
</style>
