<script setup lang="ts">
import { computed, ref } from 'vue'
import CurveHandles from './CurveHandles.vue'
import { NButton } from 'naive-ui'
import { IconSwap, IconLayers } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { MotionClip } from './motion'
import { easings } from './motionComposer'

const props = defineProps<{
  clip: MotionClip
  start: number
  position?: number
  returning: boolean
  canSeek: boolean
  editing: boolean
  mixed: boolean
}>()
const emit = defineEmits<{
  ease: [easing: MotionClip['easing'], all: boolean, curve?: MotionClip['curve']]
  scrub: [event: PointerEvent]
  step: [event: KeyboardEvent]
}>()

// 与 CSS 标准曲线同坐标。往返段后半程仍使用同一缓动，只翻转纵轴。
const paths = {
  linear: 'M0 1 L1 0',
  'ease-in': 'M0 1 C.42 1 1 0 1 0',
  'ease-out': 'M0 1 C0 1 .58 0 1 0',
  'ease-in-out': 'M0 1 C.42 1 .58 0 1 0',
}
const opposite = computed(() => {
  if (props.clip.curve) return
  if (props.clip.easing === 'ease-in') return 'ease-out'
  if (props.clip.easing === 'ease-out') return 'ease-in'
})
const local = computed(() => Math.min(props.clip.duration, Math.max(0, (props.position ?? 0) - props.start)))
const custom = ref(false)
const pathData = computed(() => {
  const c = props.clip.curve
  return c ? 'M0 1 C' + [c[0], 1-c[1], c[2], 1-c[3]].join(' ') + ' 1 0' : paths[props.clip.easing]
})
</script>

<template>
  <div class="motion-curves" role="group" aria-label="片段缓动曲线">
    <div class="motion-curve-header">
      <span class="motion-curve-title">缓动 · {{ clip.curve ? '自定义' : easings[clip.easing] }}</span>
      <Tool label="互换加速与减速" :disabled="editing || !opposite" @click="opposite && emit('ease', opposite, false)">
        <IconSwap />
      </Tool>
      <Tool label="当前缓动应用到全部片段" :disabled="editing || !mixed" @click="emit('ease', clip.easing, true, clip.curve)">
        <IconLayers />
      </Tool>
    </div>
    <div
      class="motion-graph" role="slider" aria-label="缓动曲线预览进度"
      :tabindex="canSeek ? 0 : -1" :aria-disabled="!canSeek"
      :aria-valuemin="0" :aria-valuemax="clip.duration" :aria-valuenow="local"
      :aria-valuetext="`片段内 ${local} 毫秒，共 ${clip.duration} 毫秒`"
      @pointerdown="canSeek && emit('scrub', $event)" @keydown="canSeek && emit('step', $event)"
    >
      <svg class="motion-graph-path" viewBox="0 0 1 1" preserveAspectRatio="none" fill="none" aria-hidden="true">
        <path :d="pathData" :transform="returning ? 'scale(.5 1)' : undefined" class="motion-spline" />
        <path v-if="returning" :d="pathData" transform="translate(.5 1) scale(.5 -1)" class="motion-spline" />
      </svg>
      <span v-if="position !== undefined" class="motion-graph-head" :style="{ left: 100 * local / clip.duration + '%' }" />
    </div>
    <NButton
      v-for="(path, value) in paths" :key="value" size="small" class="motion-curve" native-focus-behavior
      :type="!clip.curve && clip.easing === value ? 'primary' : 'default'" :secondary="!clip.curve && clip.easing === value"
      :disabled="editing" :aria-pressed="!clip.curve && clip.easing === value" :aria-label="easings[value]"
      @click="(clip.curve || clip.easing !== value) && emit('ease', value, false)"
    >
      <span class="motion-curve-label">
        <svg width="32" height="16" viewBox="0 0 1 1" preserveAspectRatio="none" fill="none" aria-hidden="true">
          <path :d="path" class="motion-spline" />
        </svg>
        {{ value === 'ease-in-out' ? '缓入出' : easings[value] }}
      </span>
    </NButton>
    <NButton size="tiny" class="motion-curve-header" :aria-expanded="custom" :disabled="editing"
      @click="custom = !custom">{{ custom ? '收起控制点' : '自定义贝塞尔曲线' }}</NButton>
    <CurveHandles v-if="custom && !editing" :clip="clip" @change="emit('ease',clip.easing,false,$event)" />
  </div>
</template>

<style scoped>
.motion-curves {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-top: 1px solid var(--line);
  padding-top: 4px;
}
.motion-curve-header {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
.motion-curve-title {
  margin-right: auto;
  font-weight: 600;
}
.motion-graph {
  grid-column: 1 / -1;
  position: relative;
  cursor: ew-resize;
  touch-action: pan-y;
  height: 52px;
  border-radius: 4px;
  color: var(--accent);
  background: repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 25%), var(--wash);
}
.motion-graph[aria-disabled='true'] {
  cursor: default;
}
.motion-graph-path {
  width: 100%;
  height: 42px;
  margin-top: 5px;
  overflow: visible;
}
.motion-spline {
  vector-effect: non-scaling-stroke;
  stroke: currentColor;
  stroke-width: 2px;
}
.motion-graph-head {
  position: absolute;
  inset-block: 0;
  border-left: 2px solid var(--ink);
  transform: translateX(-1px);
}
.motion-curve {
  height: 50px;
  padding: 0;
  font-size: 12px;
}
.motion-curve-label {
  display: grid;
  justify-items: center;
  gap: 6px;
}
.motion-curve:focus-visible,
.motion-graph:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
@container (max-width: 220px) {
  .motion-curves {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
