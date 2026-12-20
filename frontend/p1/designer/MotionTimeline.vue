<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconAlignLeft, IconAlignRight, IconSkipNext, IconSkipPrevious } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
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
const draft = ref<{ index: number; field: Field; value: number; snapped: boolean }>()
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
const canSeek = computed(() => !draft.value && player.value?.available)

// 起帧相对上一段末尾，尾帧相对本段开始。无法精确对齐时不截断到邻近值。
function alignedValue(i: number, field: Field) {
  const ms = player.value?.position
  const track = committed.value.tracks[i]
  if (!track || ms === undefined) return
  const value = field === 'delay' ? ms - (track.start - track.clip.delay) : ms - track.start
  if (motionTime(field, value) === value && value !== track.clip[field]) return value
}
function commitAtHead(i: number, field: Field, value: number) {
  const node = props.nodeId
  const ms = player.value?.position
  emit('retime', i, field, value, false)
  // 播放器会丢弃旧时间轴。仅对齐成功后才在新时间轴恢复同一帧。
  nextTick(() => {
    const track = committed.value.tracks[i]
    if (ms !== undefined && node === props.nodeId && i === props.index &&
      (field === 'delay' ? track?.start : track?.end) === ms) player.value?.seek(ms)
  })
}
function align(field: Field) {
  const value = alignedValue(props.index, field)
  if (!draft.value && value !== undefined) commitAtHead(props.index, field, value)
}

function begin(event: PointerEvent, i: number) {
  const lane = event.currentTarget as HTMLElement
  const width = lane.getBoundingClientRect().width
  if (!width) return
  const handle = (event.target as HTMLElement).closest('.motion-key')
  const field = handle?.classList.contains('motion-grip') ? 'duration' : 'delay'
  const original = props.motion.clips[i][field]
  const msPerPixel = committed.value.total / width
  const target = alignedValue(i, field)
  const move = (x: number) => {
    // 点击选片、触屏纵向滚动不应打断暂停帧或写入细微的时间变化。
    if (!draft.value && Math.abs(x - event.clientX) < 2) return
    const raw = original + (x - event.clientX) * msPerPixel
    const snapped = target !== undefined && !!player.value?.available && Math.abs(raw - target) <= 5 * msPerPixel
    const value = snapped ? target : motionTime(field, raw)
    if (draft.value?.value !== value || draft.value.snapped !== snapped) {
      draft.value = { index: i, field, value, snapped }
    }
  }
  if (!drag.start(event, move, (commit) => {
    const change = draft.value
    draft.value = undefined
    if (!commit) return
    emit('select', i)
    if (!change && handle) {
      const track = committed.value.tracks[i]
      player.value?.seek(field === 'delay' ? track.start : track.end)
    } else if (change && change.value !== original) {
      if (change.snapped) commitAtHead(i, field, change.value)
      else emit('retime', i, field, change.value, false)
    }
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
      :total="committed.total"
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
              <span class="motion-key motion-start" title="起始帧 · 拖动调整延迟" />
              <span class="motion-key motion-grip" title="结束帧 · 拖动调整时长" />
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
      <span v-if="draft?.snapped" class="motion-snapped">已吸附</span>
      <span v-if="draft?.field === 'delay'">延迟 {{ active.clip.delay }} ms</span>
      <span v-else>时长 {{ active.clip.duration }} ms</span>
    </div>
    <div v-if="active" class="motion-keys" role="group" aria-label="关键帧">
      <span class="motion-keys-title">关键帧</span>
      <Tool label="定位到起始帧" :disabled="!canSeek" @click="player?.seek(active.start)"><IconSkipPrevious /></Tool>
      <Tool label="定位到结束帧" :disabled="!canSeek" @click="player?.seek(active.end)"><IconSkipNext /></Tool>
      <span class="motion-keys-divider" />
      <Tool label="起始帧对齐播放头" :disabled="!!draft || alignedValue(index, 'delay') === undefined" @click="align('delay')">
        <IconAlignLeft />
      </Tool>
      <Tool label="结束帧对齐播放头" :disabled="!!draft || alignedValue(index, 'duration') === undefined" @click="align('duration')">
        <IconAlignRight />
      </Tool>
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
.motion-keys {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
.motion-keys-title {
  margin-right: auto;
  font-weight: 600;
}
.motion-keys-divider {
  margin-inline: 4px;
  height: 16px;
  border-left: 1px solid var(--line);
}
.motion-snapped {
  color: var(--accent);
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
  top: 10px;
  height: 12px;
  container: motion-bar / inline-size;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 52%, var(--surface));
}
.motion-key {
  position: absolute;
  top: -10px;
  height: 32px;
  display: grid;
  place-items: center;
  width: 22px;
  cursor: ew-resize;
}
.motion-start {
  left: -11px;
}
.motion-grip {
  right: -11px;
}
.motion-key::after {
  content: '';
  width: 10px;
  height: 10px;
  transform: rotate(45deg);
  background: var(--surface);
  border: 2px solid var(--accent);
}
.motion-grip::after {
  background: var(--ink);
  border-color: var(--surface);
}
@container motion-bar (max-width: 16px) {
  .motion-start::after {
    display: none;
  }
  .motion-grip::after {
    width: 8px;
    height: 8px;
  }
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
