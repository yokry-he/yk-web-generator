<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconAlignCenter, IconAlignLeft, IconAlignRight, IconCaretUp, IconPlayArrow, IconSkipNext, IconSkipPrevious } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import MotionPlayer from './MotionPlayer.vue'
import MotionEasing from './MotionEasing.vue'
import { easingValue, isEntrance, motionTime, peakTime, timeline, type MotionClip, type NodeMotion } from './motion'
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
type Handle = Field | 'peak'
const emit = defineEmits<{
  select: [index: number]
  retime: [index: number, field: Field, value: number, keyboard: boolean]
  ease: [easing: MotionClip['easing'], all: boolean, curve?: MotionClip['curve']]
}>()
const player = ref<InstanceType<typeof MotionPlayer>>()
const drag = useMotionDrag()
const draft = ref<{ index: number; field: Handle; value: number; snapped: boolean }>()
const committed = computed(() => timeline(props.motion.clips))
const sequence = computed(() => {
  const clips = props.motion.clips
  if (!draft.value) return committed.value
  const { index, field, value } = draft.value
  const copy = clips.slice()
  copy[index] = { ...copy[index], [field === 'peak' ? 'duration' : field]: value }
  return timeline(copy)
})
const active = computed(() => sequence.value.tracks[draft.value?.index ?? props.index])
// 缩短时保留原刻度，避免短片段的末端反向追赶指针。
const span = computed(() => Math.max(sequence.value.total, committed.value.total))
const canSeek = computed(() => !draft.value && player.value?.available)
function hasPeak(i: number) {
  const clip = sequence.value.tracks[i]?.clip
  return clip && !isEntrance(props.motion.trigger, i, clip.effect)
}
const peak = computed(() => hasPeak(draft.value?.index ?? props.index)
  ? peakTime(active.value.start, active.value.clip.duration) : undefined)

async function ease(easing: MotionClip['easing'], all: boolean, curve?: MotionClip['curve']) {
  if (draft.value) return
  const ms = player.value?.position
  const { nodeId, index } = props
  emit('ease', easing, all, curve)
  // 在同一时刻比较两条曲线，不让写入前的旧动画继续运行。
  await nextTick()
  if (nodeId === props.nodeId && index === props.index && active.value?.clip.easing === easing &&
    ms !== undefined && ms >= active.value.start && ms <= active.value.end) player.value?.seek(ms)
}

function frameTime(track: typeof active.value, field: Handle) {
  if (field === 'peak') return Math.round(peakTime(track.start, track.clip.duration))
  return field === 'delay' ? track.start : track.end
}

// 起帧相对上一段末尾，尾帧相对本段开始。无法精确对齐时不截断到邻近值。
function alignedValue(i: number, field: Handle) {
  const ms = player.value?.position
  const track = committed.value.tracks[i]
  if (!track || ms === undefined) return
  if (field === 'peak' && (!hasPeak(i) || frameTime(track, field) === ms)) return
  const key = field === 'peak' ? 'duration' : field
  const value = field === 'delay' ? ms - (track.start - track.clip.delay) :
    (ms - track.start) * (field === 'peak' ? 2 : 1)
  if (motionTime(key, value) === value && value !== track.clip[key]) return value
}
function commitAtHead(i: number, field: Handle, value: number) {
  const node = props.nodeId
  const ms = player.value?.position
  emit('retime', i, field === 'peak' ? 'duration' : field, value, false)
  // 播放器会丢弃旧时间轴。仅对齐成功后才在新时间轴恢复同一帧。
  nextTick(() => {
    const track = committed.value.tracks[i]
    if (ms !== undefined && node === props.nodeId && i === props.index &&
      track && frameTime(track, field) === ms) player.value?.seek(ms)
  })
}
function align(field: Handle) {
  const value = alignedValue(props.index, field)
  if (!draft.value && value !== undefined) commitAtHead(props.index, field, value)
}

function begin(event: PointerEvent, i: number) {
  const lane = event.currentTarget as HTMLElement
  const width = lane.getBoundingClientRect().width
  if (!width) return
  const handle = (event.target as HTMLElement).closest('.motion-key')
  const field = handle?.classList.contains('motion-peak') ? 'peak' :
    handle?.classList.contains('motion-grip') ? 'duration' : 'delay'
  const key = field === 'peak' ? 'duration' : field
  const original = props.motion.clips[i][key]
  // 峰值是往返片段的中点，移动 1ms 对应总时长变化 2ms。
  const msPerPixel = committed.value.total / width * (field === 'peak' ? 2 : 1)
  const target = alignedValue(i, field)
  const move = (x: number) => {
    // 点击选片、触屏纵向滚动不应打断暂停帧或写入细微的时间变化。
    if (!draft.value && Math.abs(x - event.clientX) < 2) return
    const raw = original + (x - event.clientX) * msPerPixel
    const snapped = target !== undefined && !!player.value?.available && Math.abs(raw - target) <= 5 * msPerPixel
    const value = snapped ? target : motionTime(key, raw)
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
      player.value?.seek(frameTime(track, field))
    } else if (change && change.value !== original) {
      if (change.snapped) commitAtHead(i, field, change.value)
      else emit('retime', i, key, change.value, false)
    }
  })) return
  lane.closest('button')?.focus({ preventScroll: true })
}
function nudge(event: KeyboardEvent, i: number) {
  if (draft.value || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    const last = props.motion.clips.length - 1
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? last :
      Math.min(last, Math.max(0, i + (event.key === 'ArrowUp' ? -1 : 1)))
    emit('select', target)
    const group = (event.currentTarget as HTMLElement).closest('.motion-tracks')
    group?.querySelectorAll<HTMLElement>('.motion-track')[target]?.focus()
    return
  }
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
          aria-keyshortcuts="ArrowUp ArrowDown Home End ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight"
          :title="`${start} – ${end} ms`"
          @click="emit('select', i)"
          @keydown="nudge($event, i)"
        >
          <span class="motion-track-name">{{ i + 1 }} · {{ effects[clip.effect] }}</span>
          <span class="motion-lane" title="调整开始延迟" @pointerdown="begin($event, i)">
            <span
              v-if="clip.delay" class="motion-gap" aria-hidden="true"
              :style="{ left: 100 * (start - clip.delay) / span + '%', width: 100 * clip.delay / span + '%' }"
            />
            <span
              class="motion-bar"
              :style="{ left: (100 * start) / span + '%', width: (100 * clip.duration) / span + '%' }"
            >
              <span class="motion-key motion-start" title="起始帧 · 拖动调整延迟" />
              <span v-if="hasPeak(i)" class="motion-key motion-peak" title="峰值帧 · 拖动等比伸缩往返时长" />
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
      <span v-if="peak !== undefined">峰值 {{ peak }} ms</span>
      <span v-if="draft?.snapped" class="motion-snapped">已吸附</span>
      <span v-if="draft?.field === 'delay'">延迟 {{ active.clip.delay }} ms</span>
      <span v-else-if="draft || peak === undefined">时长 {{ active.clip.duration }} ms</span>
    </div>
    <div v-if="active" class="motion-keys" role="group" aria-label="关键帧">
      <span class="motion-keys-title">关键帧</span>
      <Tool label="从选中片段开始重播" :disabled="!canSeek" @click="player?.replayFrom(active.start)">
        <IconPlayArrow />
      </Tool>
      <Tool label="定位到起始帧" :disabled="!canSeek" @click="player?.seek(active.start)"><IconSkipPrevious /></Tool>
      <Tool v-if="peak !== undefined" label="定位到峰值帧" :disabled="!canSeek" @click="player?.seek(peak)"><IconCaretUp /></Tool>
      <Tool label="定位到结束帧" :disabled="!canSeek" @click="player?.seek(active.end)"><IconSkipNext /></Tool>
    </div>
    <div v-if="active" class="motion-keys" role="group" aria-label="对齐播放头">
      <span class="motion-keys-title">对齐播放头</span>
      <Tool label="起始帧对齐播放头" :disabled="!!draft || alignedValue(index, 'delay') === undefined" @click="align('delay')">
        <IconAlignLeft />
      </Tool>
      <Tool v-if="peak !== undefined" label="峰值帧对齐播放头" :disabled="!!draft || alignedValue(index, 'peak') === undefined" @click="align('peak')">
        <IconAlignCenter />
      </Tool>
      <Tool label="结束帧对齐播放头" :disabled="!!draft || alignedValue(index, 'duration') === undefined" @click="align('duration')">
        <IconAlignRight />
      </Tool>
    </div>
    <MotionEasing
      v-if="active" :clip="active.clip" :start="active.start" :returning="peak !== undefined"
      :editing="!!draft" :can-seek="!!canSeek" :position="player?.position"
      :mixed="motion.clips.some(clip => easingValue(clip) !== easingValue(active.clip))"
      @ease="ease" @scrub="player?.scrub($event, active.start, active.end)"
      @step="player?.keySeek($event, active.start, active.end)"
    />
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
.motion-gap {
  position: absolute;
  top: 15px;
  border-top: 2px dotted var(--muted);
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
.motion-peak {
  left: 50%;
  transform: translateX(-50%);
  top: -10px;
  height: 14px;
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
.motion-peak::after {
  border-radius: 50%;
  background: var(--accent);
  border-color: var(--surface);
}
@container motion-bar (max-width: 44px) {
  .motion-peak {
    display: none;
  }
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
