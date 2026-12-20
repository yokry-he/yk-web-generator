<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconPause, IconPlayArrow, IconRecordStop, IconRotateRight } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { timeline, type MotionClip, type NodeMotion } from './motion'
import { observePreference, playTimeline } from './motionRuntime'

const props = defineProps<{
  nodeId: string
  label: string
  opacity?: number
  motion: NodeMotion
  effects: Record<MotionClip['effect'], string>
  index: number
}>()
const emit = defineEmits<{ select: [index: number] }>()
const sequence = computed(() => timeline(props.motion.clips))
const sample = ref<HTMLElement>()
const cursor = ref<HTMLElement>()
const status = ref<'idle' | 'playing' | 'paused'>('idle')
const reduced = ref(false)
let animations: Animation[] = []
let unsubscribe: (() => void) | undefined

function stop() {
  for (const animation of animations) {
    animation.onfinish = null
    animation.cancel()
  }
  animations = []
  status.value = 'idle'
}

function replay() {
  stop()
  if (reduced.value || !sample.value || !cursor.value) return
  const demo = playTimeline(sample.value, props.motion)
  if (!demo) return
  animations.push(demo)
  // 抽屉可能传送到 body；只匹配真实选区，不把外部文档 ID 拼进 CSS 选择器。
  const layer = Array.from(document.querySelectorAll<HTMLElement>('.yk-canvas-selected')).find(
    (el) => el.dataset.nodeId === props.nodeId && !el.isContentEditable,
  )
  const actual = layer && playTimeline(layer, props.motion, props.opacity)
  if (actual) animations.push(actual)
  // 播放头和作品使用相同总时长，不用逐帧更新面板或写入项目。
  animations.push(cursor.value.animate(
    [{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }],
    { duration: sequence.value.total },
  ))
  status.value = 'playing'
  demo.onfinish = stop
}

function toggle() {
  if (!animations.length) return
  const pause = status.value === 'playing'
  for (const animation of animations) pause ? animation.pause() : animation.play()
  status.value = pause ? 'paused' : 'playing'
}

onMounted(() => {
  unsubscribe = observePreference((value) => {
    reduced.value = value
    if (value) stop()
  })
})
watch(() => props.motion, stop)
onBeforeUnmount(() => {
  unsubscribe?.()
  stop()
})
</script>

<template>
  <div class="motion-timeline">
    <div class="motion-player">
      <div class="motion-stage" aria-hidden="true">
        <span ref="sample" class="motion-sample">{{ label }}</span>
      </div>
      <Tool label="重播动效" :disabled="reduced" @click="replay">
        <IconPlayArrow v-if="status === 'idle'" />
        <IconRotateRight v-else />
      </Tool>
      <Tool
        :label="status === 'paused' ? '继续播放' : '暂停播放'"
        :disabled="status === 'idle'"
        @click="toggle"
      >
        <IconPlayArrow v-if="status === 'paused'" />
        <IconPause v-else />
      </Tool>
      <Tool label="停止播放" :disabled="status === 'idle'" @click="stop"><IconRecordStop /></Tool>
    </div>
    <span v-if="reduced" class="motion-reduced" role="status">已启用减少动态效果</span>
    <div class="motion-scale" aria-hidden="true">
      <span>0</span><span>{{ sequence.total / 2 }}</span><span>{{ sequence.total }} ms</span>
    </div>
    <div class="motion-tracks" role="group" aria-label="动效片段">
      <NButton
        v-for="({ clip, start, end }, i) in sequence.tracks"
        :key="i"
        text
        native-focus-behavior
        class="motion-track"
        :aria-pressed="index === i"
        :aria-label="`第 ${i + 1} 段：${effects[clip.effect]}，${start} 至 ${end} 毫秒`"
        :title="`${start} – ${end} ms`"
        @click="emit('select', i)"
      >
        <span class="motion-track-name">{{ i + 1 }} · {{ effects[clip.effect] }}</span>
        <span class="motion-lane">
          <span
            class="motion-bar"
            :style="{ left: (100 * start) / sequence.total + '%', width: (100 * clip.duration) / sequence.total + '%' }"
          />
        </span>
      </NButton>
      <div class="motion-clock" aria-hidden="true">
        <span v-show="status !== 'idle'" ref="cursor" class="motion-cursor" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.motion-timeline {
  --track-label: 72px;
  display: grid;
  gap: 5px;
  grid-template-columns: minmax(0, 1fr);
  font-size: 12px;
}
.motion-player,
.motion-scale {
  display: flex;
  align-items: center;
}
.motion-stage {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 0 12px;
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
.motion-scale {
  justify-content: space-between;
  margin: 3px 6px 0 var(--track-label);
  color: var(--muted);
}
.motion-reduced {
  color: var(--muted);
}
.motion-tracks {
  position: relative;
}
.motion-track {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  min-height: 34px;
  border-radius: 5px;
  font-size: 12px;
  color: var(--body);
}
.motion-track:focus-visible {
  outline: 2px solid var(--accent);
}
.motion-track[aria-pressed='true'] {
  background: var(--wash);
  color: var(--accent);
  font-weight: 600;
}
.motion-track-name {
  box-sizing: border-box;
  width: var(--track-label);
  padding-left: 6px;
  text-align: left;
}
.motion-lane {
  flex: 1;
  position: relative;
  height: 16px;
  margin-right: 6px;
  background: repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 25%);
  box-shadow: inset -1px 0 var(--line);
}
.motion-bar {
  position: absolute;
  top: 2px;
  height: 12px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 52%, var(--surface));
}
.motion-track[aria-pressed='true'] .motion-bar {
  background: var(--accent);
}
.motion-clock {
  pointer-events: none;
  position: absolute;
  inset: 0 6px 0 var(--track-label);
}
.motion-cursor {
  display: block;
  height: 100%;
  box-shadow: inset 2px 0 var(--ink);
}
</style>
