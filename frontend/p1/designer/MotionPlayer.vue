<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { IconPause, IconPlayArrow, IconRecordStop, IconRotateRight } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import MotionScroll from './MotionScroll.vue'
import type { NodeMotion } from './motion'
import { observePreference, pauseTimeline, playTimeline, turnTimeline } from './motionRuntime'
import { useMotionDrag } from './useMotionDrag'

const props = defineProps<{
  nodeId: string
  label: string
  opacity?: number
  motion: NodeMotion
  total: number
  span: number
  editing: boolean
}>()
const sample = ref<HTMLElement>()
const status = ref<'idle' | 'playing' | 'paused'>('idle')
const elapsed = ref(0)
const progress = computed(() => props.span ? elapsed.value * 100 / props.span : 0)
const reduced = ref(false)
const supported = ref(true)
const available = computed(() => !reduced.value && supported.value)
const blocked = computed(() => !available.value || props.editing)
// 只向轨道提供静止的播放头，播放时不让整组关键帧随时钟重绘。
const position = computed(() => {
  if (!available.value || status.value === 'playing') return
  // 初始零位不吸附，否则常规拖回零延迟会意外启动透明入场的首帧。
  if (status.value === 'paused' || elapsed.value > 0) return elapsed.value
})
const drag = useMotionDrag()
let animations: Animation[] = []
let unsubscribe: (() => void) | undefined
let frame = 0
let resumeAfterEdit = false

function clear() {
  resumeAfterEdit = false
  cancelAnimationFrame(frame)
  for (const animation of animations) {
    animation.onfinish = null
    animation.cancel()
  }
  animations = []
  status.value = 'idle'
  elapsed.value = 0
}
function stop() {
  drag.abort()
  clear()
}
defineExpose({ stop, seek, replayFrom, position, available, scrub, keySeek })

function prepare() {
  if (blocked.value || !sample.value) return false
  if (animations.length) return true
  const demo = playTimeline(sample.value, props.motion)
  if (!demo) return false
  animations.push(demo)
  // 抽屉可能传送到 body；只匹配真实选区，不把外部文档 ID 拼进 CSS 选择器。
  const layer = Array.from(document.querySelectorAll<HTMLElement>('.yk-canvas-selected')).find(
    (el) => el.dataset.nodeId === props.nodeId && !el.isContentEditable,
  )
  const actual = layer && playTimeline(layer, props.motion, props.opacity)
  if (actual) animations.push(actual)
  demo.onfinish = () => {
    // 拖到末端也可能排入 finish 事件；暂停或重新定位后不能清掉当前帧。
    if (status.value !== 'playing' || demo !== animations[0] || demo.playState !== 'finished') return
    if (demo.playbackRate < 0) seek(0)
    else {
      clear()
      elapsed.value = props.total
    }
  }
  return true
}

// 仅播放器读原生时钟。轨道插槽不依赖 elapsed，暂停与停止后不再请求帧。
function tick() {
  elapsed.value = Math.max(0, Math.min(props.total, Math.round(Number(animations[0].currentTime))))
  frame = requestAnimationFrame(tick)
}
function turn(entering: boolean) {
  if (blocked.value) return
  const fresh = !animations.length
  if (!prepare()) return
  cancelAnimationFrame(frame)
  for (const animation of animations) {
    if (fresh) animation.currentTime = entering ? 0 : props.total
    turnTimeline(animation, entering, props.total)
  }
  if (animations[0].playState === 'paused') return seek(entering ? props.total : 0)
  status.value = 'playing'
  tick()
}
function replay() {
  replayFrom(0)
}
function replayFrom(ms: number) {
  if (blocked.value) return
  stop()
  if (!prepare()) return
  // 复用完整序列，后续片段不误用首段的透明入场效果。
  if (ms > 0) {
    for (const animation of animations) animation.currentTime = Math.min(ms, props.total)
  }
  status.value = 'playing'
  tick()
}
function seek(ms?: number) {
  if (!prepare()) return
  cancelAnimationFrame(frame)
  status.value = 'paused'
  elapsed.value = pauseTimeline(animations, props.total, ms)
}
function resume() {
  if (blocked.value) return
  if (animations[0]?.playbackRate < 0) {
    if (elapsed.value === 0) return replay()
  } else if (elapsed.value === props.total) return replay()
  for (const animation of animations) animation.play()
  status.value = 'playing'
  tick()
}
function scrub(event: PointerEvent, start = 0, end = props.total) {
  if (blocked.value) return
  const ruler = event.currentTarget as HTMLElement
  const { left, width } = ruler.getBoundingClientRect()
  if (!width) return
  const before = status.value
  const time = before === 'playing' ? Number(animations[0].currentTime) : elapsed.value
  const update = (x: number) => seek(start + Math.min(1, Math.max(0, (x - left) / width)) * (end - start))
  if (!drag.start(event, update, (commit) => {
    if (commit) return
    if (before === 'idle') {
      clear()
      elapsed.value = time
    } else {
      seek(time)
      if (before === 'playing' && !blocked.value) resume()
    }
  })) return
  ruler.focus({ preventScroll: true })
  update(event.clientX)
}
function keySeek(event: KeyboardEvent, start = 0, end = props.total) {
  if (blocked.value || event.metaKey || event.ctrlKey || event.altKey) return
  const step = event.shiftKey ? 10 : 1
  const now = Math.min(end, Math.max(start, elapsed.value))
  const positions: Record<string, number> = {
    ArrowLeft: now - step, ArrowDown: now - step, ArrowRight: now + step, ArrowUp: now + step,
    PageDown: now - 100, PageUp: now + 100, Home: start, End: end,
  }
  if (!Object.hasOwn(positions, event.key)) return
  event.preventDefault()
  event.stopPropagation()
  seek(Math.min(end, Math.max(start, positions[event.key])))
}
function hide() {
  if (document.hidden) stop()
}
onMounted(() => {
  supported.value = typeof sample.value?.animate === 'function'
  unsubscribe = observePreference((value) => {
    reduced.value = value
    if (value) stop()
  })
  document.addEventListener('visibilitychange', hide)
})
watch([() => props.motion, () => props.nodeId, () => props.opacity], stop)
watch(() => props.editing, (editing) => {
  if (editing) {
    drag.abort()
    if (status.value !== 'playing') return
    cancelAnimationFrame(frame)
    elapsed.value = pauseTimeline(animations, props.total)
    status.value = 'paused'
    resumeAfterEdit = true
  } else if (resumeAfterEdit) {
    // 提交新动效会先清除旧动画；仅取消或原位松手时继续原来的试播。
    resumeAfterEdit = false
    resume()
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', hide)
  unsubscribe?.()
  stop()
})
</script>

<template>
  <div class="motion-preview" :style="{ '--motion-progress': progress + '%' }">
    <div class="motion-player">
      <div class="motion-stage" aria-hidden="true">
        <span ref="sample" class="motion-sample">{{ label }}</span>
      </div>
      <Tool label="重播动效" :disabled="blocked" @click="replay">
        <IconPlayArrow v-if="status === 'idle'" />
        <IconRotateRight v-else />
      </Tool>
      <Tool
        :label="status === 'paused' ? '继续播放' : '暂停播放'"
        :disabled="blocked || status === 'idle'"
        @click="status === 'playing' ? seek() : resume()"
      >
        <IconPlayArrow v-if="status === 'paused'" />
        <IconPause v-else />
      </Tool>
      <Tool label="停止播放" :disabled="blocked || (status === 'idle' && !elapsed)" @click="stop"><IconRecordStop /></Tool>
    </div>
    <span v-if="reduced || !supported" class="motion-message" role="status">
      {{ reduced ? '已启用减少动态效果' : '当前浏览器不支持试播' }}
    </span>
    <MotionScroll
      v-if="motion.trigger === 'scroll' || motion.trigger === 'reenter' || motion.trigger === 'scroll-pair'"
      :motion="motion" :disabled="!available" :editing="editing" :playing="status === 'playing'"
      @play="replay" @turn="turn" @reset="stop"
    />
    <div class="motion-readout" aria-hidden="true">
      <span><strong class="motion-elapsed">{{ elapsed }}</strong> / {{ span }} ms</span>
      <span>{{ progress.toFixed(1) }}%</span>
    </div>
    <div class="motion-scale" aria-hidden="true">
      <span>毫秒</span>
      <div class="motion-marks">
        <span>0</span>
        <span class="motion-middle">{{ span / 2 }}</span>
        <span>{{ span }}</span>
      </div>
    </div>
    <div class="motion-scale">
      <span aria-hidden="true">播放头</span>
      <div
        class="motion-ruler"
        role="slider"
        :tabindex="blocked ? -1 : 0"
        aria-label="动效预览进度"
        :aria-disabled="blocked"
        aria-valuemin="0"
        :aria-valuemax="span"
        :aria-valuenow="elapsed"
        :aria-valuetext="`${elapsed} 毫秒，共 ${span} 毫秒`"
        @pointerdown="scrub"
        @keydown="keySeek"
      >
        <span class="motion-thumb" />
      </div>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.motion-preview {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.motion-player,
.motion-marks,
.motion-readout {
  display: flex;
  align-items: center;
}
.motion-stage {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 0 10px;
  min-width: 0;
  height: 44px;
  background: var(--wash);
  color: var(--ink);
  border-radius: 6px;
  overflow: clip;
}
.motion-sample {
  max-width: 100%;
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  font-weight: 600;
}
.motion-readout {
  justify-content: space-between;
  flex-wrap: wrap;
  color: var(--muted);
  margin-top: 4px;
}
.motion-elapsed {
  color: var(--ink);
}
.motion-message,
.motion-scale {
  color: var(--muted);
}
.motion-scale {
  display: grid;
  align-items: center;
  grid-template-columns: var(--track-label) minmax(0, 1fr);
  margin-right: var(--track-end);
}
.motion-marks {
  position: relative;
  justify-content: space-between;
  container-type: inline-size;
}
.motion-middle {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
}
@container (max-width: 130px) {
  .motion-middle {
    display: none;
  }
}
.motion-ruler {
  position: relative;
  height: 28px;
  cursor: ew-resize;
  touch-action: pan-y;
  user-select: none;
}
.motion-ruler::before {
  content: '';
  position: absolute;
  inset: 12px 0;
  border-radius: 2px;
  background: linear-gradient(to right, var(--accent) var(--motion-progress), var(--line) 0);
}
.motion-ruler:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.motion-ruler[aria-disabled='true'] {
  cursor: default;
  opacity: 0.5;
}
.motion-thumb {
  position: absolute;
  left: var(--motion-progress);
  top: 8px;
  width: 12px;
  height: 12px;
  transform: translateX(-50%);
  background: var(--accent);
  border-radius: 50% 50% 2px 2px;
}
</style>
