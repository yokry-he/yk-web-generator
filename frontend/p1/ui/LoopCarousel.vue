<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { transition, usePreferredReducedMotion } from '@vueuse/core'
import { IconLeft, IconRight } from '@arco-design/web-vue/es/icon'
import IconButton from '../Tool.vue'
import { cyclicIndex, slideOffset, slidePose } from './carousel'

const props = defineProps<{
  slides: readonly { key: string; label: string }[]
  label: string
  previousLabel: string
  nextLabel: string
  motion?: 'spring' | 'subtle' | 'reduce'
}>()
const count = computed(() => props.slides.length)
const reduced = usePreferredReducedMotion()
const instant = computed(() => props.motion === 'reduce' || reduced.value === 'reduce')
const position = ref(0)
const target = ref(0)
const current = computed(() => (count.value ? cyclicIndex(target.value, count.value) : 0))
const stage = ref<HTMLElement>()
let animation = 0
let pointer: { id: number; x: number; y: number; start: number; width: number } | undefined
let dragged = false

function moveTo(step: number) {
  if (step !== target.value && stage.value?.contains(document.activeElement)) {
    stage.value.focus({ preventScroll: true })
  }
  const token = ++animation
  target.value = step
  if (instant.value || position.value === step) {
    position.value = step
    return
  }
  // 快速连按时从当前画面继续，目标仍按累计步数前进。
  void transition(position, position.value, step, {
    duration: props.motion === 'subtle' ? 190 : 420,
    easing: [0.22, 1, 0.36, 1],
    abort: () => token !== animation,
  })
}

function advance(direction: number) {
  if (count.value < 2 || pointer) return
  moveTo(target.value + direction)
}

function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  dragged = false
  if (count.value < 2 || (event.target as Element).closest('button')) return
  pointer = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    start: position.value,
    width: stage.value!.clientWidth,
  }
}

function drag(event: PointerEvent) {
  if (!pointer || event.pointerId !== pointer.id) return
  const dx = pointer.x - event.clientX
  if (!dragged) {
    if (Math.max(Math.abs(dx), Math.abs(pointer.y - event.clientY)) < 6) return
    if (Math.abs(dx) <= Math.abs(pointer.y - event.clientY)) {
      pointer = undefined
      return
    }
    dragged = true
    animation++
    pointer.start = position.value
    stage.value!.setPointerCapture(event.pointerId)
  }
  if (!instant.value) position.value = pointer.start + Math.max(-1, Math.min(1, dx / (pointer.width * 0.42)))
}

function finish(event: PointerEvent) {
  if (event.pointerId !== pointer?.id) return
  const { start, x, width } = pointer
  pointer = undefined
  if (!dragged) return
  const dx = x - event.clientX
  const change = event.type === 'pointerup' && Math.abs(dx) >= Math.min(60, width * 0.1)
  moveTo(Math.round(start) + (change ? Math.sign(dx) : 0))
}

function activate(event: MouseEvent) {
  const slide = (event.target as Element).closest<HTMLElement>('[data-orbit-index]')
  const offset = slide && slideOffset(Number(slide.dataset.orbitIndex), target.value, count.value)
  if (dragged && event.detail) {
    dragged = false
  } else if (offset) {
    advance(count.value === 2 ? 1 : offset)
  } else return
  event.preventDefault()
  event.stopPropagation()
}

watch(
  () => props.slides.map((item) => item.key),
  (keys, before) => {
    if (keys.length === before.length && keys.every((key, i) => key === before[i])) return
    animation++
    pointer = undefined
    target.value = position.value = Math.max(
      0,
      keys.indexOf(before[cyclicIndex(target.value, before.length)]),
    )
  },
)
watch(instant, (value) => {
  if (value) moveTo(target.value)
})
onScopeDispose(() => {
  animation++
})
</script>

<template>
  <div
    v-if="count"
    class="yk-orbit"
    role="group"
    :aria-label="label"
    :data-pair="count === 2"
    @keydown.left.prevent="advance(-1)"
    @keydown.right.prevent="advance(1)"
  >
    <div
      ref="stage"
      class="yk-orbit-stage"
      tabindex="-1"
      @pointerdown="start"
      @pointermove="drag"
      @pointerup="finish"
      @pointercancel="finish"
      @lostpointercapture.self="finish"
      @pointerleave="!dragged && finish($event)"
      @dragstart.prevent
      @click.capture="activate"
    >
      <div
        v-for="(slide, index) in slides"
        :key="slide.key"
        class="yk-orbit-slide"
        :data-orbit-index="index"
        :data-current="index === current"
        :style="slidePose(index, position, count)"
      >
        <div :inert="index !== current">
          <slot :index="index" :active="index === current" />
        </div>
      </div>
    </div>
    <div v-if="count > 1" class="yk-orbit-controls">
      <IconButton :label="previousLabel" @click="advance(-1)"><IconLeft /></IconButton>
      <span role="status" class="yk-orbit-status"
        >{{ current + 1 }} / {{ count }} · {{ slides[current].label }}</span
      >
      <div class="yk-orbit-dots" aria-hidden="true">
        <span
          v-for="(slide, i) in slides"
          :key="slide.key"
          class="yk-orbit-dot"
          :class="{ 'is-current': i === current }"
        />
      </div>
      <IconButton :label="nextLabel" @click="advance(1)"><IconRight /></IconButton>
    </div>
  </div>
</template>

<style scoped>
.yk-orbit {
  container-type: inline-size;
  --orbit-width: 45%;
  --orbit-spread: 70%;
}
.yk-orbit-stage {
  isolation: isolate;
  position: relative;
  display: grid;
  grid-template-columns: var(--orbit-width);
  justify-content: center;
  overflow: clip;
  padding: 12px 0 0;
  touch-action: pan-y pinch-zoom;
  cursor: grab;
  user-select: none;
  -webkit-user-select: none;
}
.yk-orbit-stage:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: var(--radius);
}
.yk-orbit-slide {
  grid-area: 1 / 1;
  min-width: 0;
  /* 封面保持正对用户，沿深度轴后退时以封面中心为基准缩小，避免底部文字拉偏对齐。 */
  transform-origin: 50% var(--orbit-axis, 50%);
  transform: translateX(calc(var(--orbit-x) * var(--orbit-spread) + var(--orbit-shift, 0%)))
    perspective(95cqw) translateZ(calc(-30cqw * var(--orbit-depth)));
}
.yk-orbit[data-pair='true'] .yk-orbit-stage {
  --orbit-width: min(57%, 52rem);
  --orbit-shift: 4.5%;
  mask-image: none;
}
.yk-orbit-slide[data-current='false'] {
  cursor: pointer;
}
.yk-orbit-controls,
.yk-orbit-dots {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 12px;
}
.yk-orbit-dots {
  gap: 6px;
}
.yk-orbit-dot {
  width: 6px;
  height: 6px;
  background: color-mix(in srgb, var(--muted) 32%, transparent);
  border-radius: 4px;
  transition:
    width var(--yk-duration) var(--yk-ease),
    background-color 140ms;
}
.yk-orbit-dot.is-current {
  width: 18px;
  background: var(--accent);
}
.yk-orbit-status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@container (max-width: 960px) {
  .yk-orbit-stage {
    mask-image: linear-gradient(90deg, transparent, black 5%, black 95%, transparent);
    --orbit-width: 52%;
  }
}
@container (max-width: 720px) {
  .yk-orbit[data-pair='true'] .yk-orbit-stage {
    --orbit-width: min(74%, 365px);
    --orbit-shift: 23%;
    mask-image: linear-gradient(90deg, black 95%, transparent);
  }
  .yk-orbit-stage {
    --orbit-width: min(69%, 365px);
  }
}
@container (max-width: 450px) {
  .yk-orbit-stage {
    --orbit-width: 74%;
  }
}
</style>
