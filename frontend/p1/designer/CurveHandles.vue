<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NInputNumber } from 'naive-ui'
import type { MotionClip } from './motion'

type Curve = NonNullable<MotionClip['curve']>
const props = defineProps<{clip:MotionClip}>()
const emit = defineEmits<{change:[curve:Curve]}>()
const base: Record<MotionClip['easing'],Curve> = {
  linear:[0,0,1,1], 'ease-in':[.42,0,1,1], 'ease-out':[0,0,.58,1], 'ease-in-out':[.42,0,.58,1],
}
const plot = ref<HTMLElement>()
const draft = ref<Curve>()
const points = computed(() => draft.value ?? props.clip.curve ?? base[props.clip.easing])
const coords = computed(() => points.value.map((n,i) => 100 * (i%2 ? 1-n : n)))
let session: {box:DOMRect; pointer:number; i:number} | undefined
function cancel() { session = undefined; draft.value = undefined }
watch(() => props.clip, cancel)
function start(e:PointerEvent, i:number) {
  if (e.button !== 0 || session || !plot.value) return
  const handle = e.currentTarget as HTMLElement
  handle.focus({preventScroll:true})
  handle.setPointerCapture(e.pointerId)
  session = {box:plot.value.getBoundingClientRect(),pointer:e.pointerId,i}
}
function clamp(n:number) { return Math.max(0,Math.min(1,Math.round(n*100)/100)) }
function move(e:PointerEvent) {
  if (!session || e.pointerId !== session.pointer) return
  const {box,i} = session
  const next:Curve = [...points.value]
  next[i] = clamp((e.clientX-box.left)/box.width)
  next[i+1] = clamp((box.bottom-e.clientY)/box.height)
  draft.value = next
}
function end(e:PointerEvent) {
  if (!session || e.pointerId !== session.pointer) return
  const curve = draft.value
  cancel()
  if (curve) emit('change',curve)
}
function edit(i:number, value:number|null) {
  if (value === null || session || !Number.isFinite(value)) return
  const next:Curve = [...points.value]
  next[i] = clamp(value)
  emit('change', next)
}
function nudge(e: KeyboardEvent, index:number) {
  if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return
  e.preventDefault()
  const i = index + Number(['ArrowUp','ArrowDown'].includes(e.key))
  edit(i, points.value[i] + (e.shiftKey ? .1 : .01) * (['ArrowUp','ArrowRight'].includes(e.key) ? 1 : -1))
}
</script>
<template>
  <div class="bezier-editor" @keydown.esc.stop="cancel">
    <div ref="plot" class="bezier-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="bezier-lines" aria-hidden="true">
        <path :d="'M0 100 L'+coords[0]+' '+coords[1]+' M100 0 L'+coords[2]+' '+coords[3]" stroke="var(--muted)" stroke-dasharray="3 2" />
        <path :d="'M0 100 C'+coords.join(' ')+' 100 0'" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>
      </svg>
      <NButton v-for="i in [0,2]" :key="i" class="bezier-handle" circle size="tiny" type="primary"
        :aria-label="'控制点 '+(i/2+1)" :style="{left:coords[i]+'%',top:coords[i+1]+'%'}"
        @pointerdown="start($event,i)" @pointermove="move" @pointerup="end" @lostpointercapture="cancel"
        @keydown.stop="nudge($event,i)" @keydown.esc="cancel">{{ i/2+1 }}</NButton>
    </div>
    <label v-for="(name,i) in ['X1','Y1','X2','Y2']" :key="name" class="bezier-value">
      {{ name }}
      <NInputNumber :value="points[i]" :show-button="false" size="small" :min="0" :max="1" :step=".01"
        :update-value-on-input="false" :input-props="{'aria-label':'缓动 '+name}" @update:value="edit(i,$event)" />
    </label>
  </div>
</template>
<style scoped>
.bezier-editor {grid-column:1/-1; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px}
.bezier-plot {position:relative; height:102px; margin:14px; grid-column:1/-1; border:1px solid var(--line); background:var(--subtle)}
.bezier-lines {width:100%;height:100%;fill:none}
.bezier-handle {position:absolute;transform:translate(-50%,-50%);touch-action:none;cursor:move}
.bezier-value {display:flex;align-items:center;gap:4px;font-size:12px;min-width:0}
</style>
