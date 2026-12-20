<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import MotionPlayer from './MotionPlayer.vue'
import { motionTime, timeline, type MotionClip, type NodeMotion } from './motion'
import { useMotionDrag } from './useMotionDrag'

const props = defineProps<{
  nodeId: string
  label: string
  opacity?: number
  motion: NodeMotion
  effects: Record<MotionClip['effect'], string>
  index: number
}>()
type Field = 'delay' | 'duration'
const emit = defineEmits<{
  select: [index: number]
  retime: [index: number, field: Field, value: number, keyboard: boolean]
}>()
const player = ref<InstanceType<typeof MotionPlayer>>()
const drag = useMotionDrag()
const draft = ref<{ index: number; field: Field; value: number }>()
const committed = computed(() => timeline(props.motion.clips))
const sequence = computed(() => {
  const clips = props.motion.clips
  if (!draft.value) return committed.value
  const { index, field, value } = draft.value
  const copy = clips.slice()
  copy[index] = { ...copy[index], [field]: value }
  return timeline(copy)
})
const active = computed(() => sequence.value.tracks[draft.value?.index ?? props.index])
// 缩短时保留原刻度，避免短片段的末端反向追赶指针。
const span = computed(() => Math.max(sequence.value.total, committed.value.total))

function begin(event: PointerEvent, i: number) {
  const lane = event.currentTarget as HTMLElement
  const width = lane.getBoundingClientRect().width
  if (!width) return
  const field = (event.target as HTMLElement).closest('.motion-grip') ? 'duration' : 'delay'
  const original = props.motion.clips[i][field]
  const msPerPixel = committed.value.total / width
  const move = (x: number) => {
    // 点击选片、触屏纵向滚动不应打断暂停帧或写入细微的时间变化。
    if (!draft.value && Math.abs(x - event.clientX) < 2) return
    const value = motionTime(field, original + (x - event.clientX) * msPerPixel)
    if (!draft.value) {
      player.value?.stop()
      draft.value = { index: i, field, value }
    } else draft.value.value = value
  }
  if (!drag.start(event, move, (commit) => {
    const value = draft.value?.value
    draft.value = undefined
    if (!commit) return
    emit('select', i)
    if (value !== undefined && value !== original) emit('retime', i, field, value, false)
  })) return
  lane.closest('button')?.focus({ preventScroll: true })
}
function nudge(event: KeyboardEvent, i: number) {
  if (draft.value || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  event.stopPropagation()
  const field = event.shiftKey ? 'duration' : 'delay'
  const original = props.motion.clips[i][field]
  const value = motionTime(field, original + (event.key === 'ArrowLeft' ? -10 : 10))
  emit('select', i)
  if (value !== original) emit('retime', i, field, value, true)
}
watch([() => props.nodeId, () => props.motion], drag.abort)
</script>

<template>
  <div class="motion-timeline">
    <MotionPlayer
      ref="player"
      :node-id="nodeId"
      :label="label"
      :opacity="opacity"
      :motion="motion"
      :total="sequence.total"
      :span="span"
      :editing="!!draft"
    >
      <div class="motion-tracks" role="group" aria-label="动效片段">
        <NButton
          v-for="({ clip, start, end }, i) in sequence.tracks"
          :key="i"
          text
          native-focus-behavior
          class="motion-track"
          :aria-pressed="(draft?.index ?? index) === i"
          :aria-label="`第 ${i + 1} 段：${effects[clip.effect]}，${start} 至 ${end} 毫秒`"
          aria-keyshortcuts="ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
          :title="`${start} – ${end} ms`"
          @click="emit('select', i)"
          @keydown="nudge($event, i)"
        >
          <span class="motion-track-name">{{ i + 1 }} · {{ effects[clip.effect] }}</span>
          <span class="motion-lane" title="调整开始延迟" @pointerdown="begin($event, i)">
            <span
              class="motion-bar"
              :style="{ left: (100 * start) / span + '%', width: (100 * clip.duration) / span + '%' }"
            >
              <span class="motion-grip" title="调整片段时长" />
            </span>
          </span>
        </NButton>
        <div class="motion-clock" aria-hidden="true">
          <span class="motion-cursor" />
        </div>
      </div>
    </MotionPlayer>
    <div v-if="active" class="motion-range">
      <span>{{ active.start }} – {{ active.end }} ms</span>
      <span v-if="draft?.field === 'delay'">延迟 {{ active.clip.delay }} ms</span>
      <span v-else>时长 {{ active.clip.duration }} ms</span>
    </div>
  </div>
</template>

<style scoped>
.motion-timeline {
  --track-label: 70px;
  --track-end: 12px;
  display: grid;
  gap: 5px;
  grid-template-columns: minmax(0, 1fr);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.motion-range {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 3px 8px;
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
  height: 32px;
  margin-right: var(--track-end);
  background: repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 25%) center / 100% 22px no-repeat;
  cursor: grab;
  touch-action: pan-y;
  user-select: none;
}
.motion-lane:active {
  cursor: grabbing;
}
.motion-bar {
  position: absolute;
  top: 8px;
  height: 16px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 52%, var(--surface));
}
.motion-grip {
  position: absolute;
  inset: -8px -12px -8px auto;
  display: grid;
  place-items: center;
  width: 22px;
  cursor: ew-resize;
}
.motion-grip::after {
  content: '';
  width: 4px;
  height: 18px;
  background: var(--ink);
  border: 1px solid var(--surface);
  border-radius: 2px;
}
.motion-track[aria-pressed='true'] .motion-bar {
  background: var(--accent);
}
.motion-clock {
  pointer-events: none;
  position: absolute;
  inset: 0 var(--track-end) 0 var(--track-label);
}
.motion-cursor {
  position: absolute;
  inset: -10px auto 0 var(--motion-progress);
  border-left: 1px solid var(--ink);
  opacity: 0.8;
}
</style>
