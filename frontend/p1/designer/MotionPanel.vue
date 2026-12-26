<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NPopconfirm, NSelect, NSwitch } from 'naive-ui'
import {
  IconAlignLeft, IconApps, IconArrowDown, IconArrowUp, IconClockCircle, IconCopy,
  IconDelete, IconDown, IconExpand, IconPlus, IconRight, IconShrink,
} from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignNode, Device, NodePatch } from './model'
import { deviceStyle, labels } from './canvasStyle'
import { clipLimit, type MotionClip, type MotionTransition, type NodeMotion } from './motion'
import { adjustTiming, easings } from './motionComposer'
import MotionPresets from './MotionPresets.vue'
import MotionTime from './MotionTime.vue'
import MotionTimeline from './MotionTimeline.vue'

const props = defineProps<{ node: DesignNode; device: Device }>()
const emit = defineEmits<{ patch: [patch: NodePatch, mergeKey?: string] }>()
const triggers: Record<NodeMotion['trigger'], string> = {
  enter: '图层入场',
  scroll: '首次滚入视口',
  reenter: '每次滚入视口',
  'scroll-pair': '滚入进场 · 滚出退场',
  hover: '悬停或聚焦',
  click: '点按按钮',
}
const effects: Record<MotionClip['effect'], string> = {
  fade: '淡变', rise: '上移', slide: '横移', zoom: '缩放', pulse: '脉冲', float: '浮动',
}
const states: Record<MotionTransition['effect'], string> = {
  lift: '上浮', grow: '放大', dim: '变暗', inherit: '沿用原有状态',
}
function options(labels: Record<string, string>) {
  return Object.entries(labels).map(([value, label]) => ({ value, label }))
}
const triggerOptions = computed(() =>
  options(triggers).filter(({ value }) => value !== 'click' || props.node.kind === 'button'),
)
const effectOptions = options(effects)
const stateOptions = options(states)
const easingOptions = options(easings)
const id = useId()
const open = ref(false)
const browsing = ref(false)
const readonly = computed(() => props.node.locked || props.node.kind === 'instance')
const index = ref(0)
const motion = computed<NodeMotion>(() => props.node.motion ?? { trigger: 'enter', clips: [] })
const clips = computed(() => motion.value.clips)
const active = computed(() => clips.value[index.value])
const transition = computed(() => motion.value.transition)
const style = computed(() => deviceStyle(props.node, props.device))
const label = computed(() => props.node.name || props.node.text || labels[props.node.kind])
const timing = computed(() => ({
  shorten: adjustTiming(motion.value, 'shorten'),
  lengthen: adjustTiming(motion.value, 'lengthen'),
  closeGaps: adjustTiming(motion.value, 'closeGaps'),
}))
const summary = computed(() => {
  if (!clips.value.length) return transition.value ? '状态过渡' : ''
  return clips.value.length + ' 段' + (transition.value ? ' · 过渡' : '')
})

watch(() => clips.value.length, (length) => {
  index.value = Math.min(index.value, Math.max(0, length - 1))
})
watch([() => props.node.id, readonly, open], () => {
  browsing.value = false
  index.value = 0
})
watch(() => props.node.motion, () => {
  // 撤销或外部改稿后不继续使用旧的追加位置或替换意图。
  if (browsing.value) cancelPreset()
})

function apply(value: NodeMotion, key?: string) {
  if (readonly.value || value.clips.length > clipLimit) return
  const motion = value.clips.length || value.transition ? value : undefined
  emit('patch', { motion }, key && props.node.id + ':motion:' + key)
}
function cancelPreset() {
  browsing.value = false
  nextTick(() => document.getElementById(id)?.querySelector<HTMLElement>('.motion-browse')?.focus())
}
function applyPreset(value: NodeMotion, first: number) {
  if (!browsing.value || readonly.value) return
  browsing.value = false
  apply(value)
  index.value = first
  focusTrack()
}
function focusTrack() {
  nextTick(() => {
    const panel = document.getElementById(id)
    const target = panel?.querySelector<HTMLElement>('.motion-track[aria-pressed="true"]') ??
      panel?.querySelector<HTMLElement>('.motion-add')
    target?.focus({ preventScroll: true })
  })
}
function setTrigger(trigger: NodeMotion['trigger']) {
  if (clips.value.length) apply({ ...motion.value, trigger })
  else add(trigger)
}
function add(trigger = motion.value.trigger) {
  const length = clips.value.length
  if (length >= clipLimit) return
  const effect = length || trigger === 'hover' || trigger === 'click' ? 'pulse' : 'rise'
  const clip: MotionClip = { effect, duration: 400, delay: 0, easing: 'ease-out' }
  apply({ ...motion.value, trigger, clips: [...clips.value, clip] })
  index.value = length
  focusTrack()
}
function duplicate() {
  if (!active.value || clips.value.length >= clipLimit) return
  const next = index.value + 1
  const copy = clips.value.slice()
  copy.splice(next, 0, { ...active.value })
  apply({ ...motion.value, clips: copy })
  index.value = next
  focusTrack()
}
function move(offset: -1 | 1) {
  reorder(index.value, index.value + offset)
}
function reorder(from: number, next: number) {
  if (from === next || !clips.value[from] || !clips.value[next]) return
  const copy = clips.value.slice()
  copy.splice(next, 0, ...copy.splice(from, 1))
  apply({ ...motion.value, clips: copy })
  index.value = next
  focusTrack()
}
function remove() {
  const copy = clips.value.filter((_, i) => i !== index.value)
  apply({ ...motion.value, trigger: copy.length ? motion.value.trigger : 'enter', clips: copy })
  focusTrack()
}
function edit(change: Partial<MotionClip>, key?: string) {
  const copy = clips.value.slice()
  copy[index.value] = { ...active.value, ...change }
  apply({ ...motion.value, clips: copy }, key && index.value + ':' + key)
}
function retime(i: number, field: 'delay' | 'duration', value: number, keyboard: boolean) {
  if (!clips.value[i]) return
  index.value = i
  // 拖动只在抬起时提交，独立撤销；连续按键与数字框共用合并策略。
  edit({ [field]: value }, keyboard ? field : undefined)
}
function ease(easing: MotionClip['easing'], all: boolean, curve?: MotionClip['curve']) {
  const next = clips.value.map((clip,i) => {
    if (!all && i !== index.value) return clip
    const updated = { ...clip, easing }
    if (curve) updated.curve = [...curve]
    else delete updated.curve
    return updated
  })
  apply({ ...motion.value, clips: next })
}
function toggleTransition(on: boolean) {
  const next = { ...motion.value }
  if (on) {
    const hover = style.value.hover
    next.transition = { effect: hover && hover !== 'none' ? 'inherit' : 'lift', duration: 180, easing: 'ease-out' }
  } else delete next.transition
  apply(next)
}
function updateTransition(change: Partial<MotionTransition>, key?: string) {
  if (transition.value) apply({ ...motion.value, transition: { ...transition.value, ...change } }, key)
}
</script>

<template>
  <section class="motion-panel">
    <h3 class="motion-heading">
      <NButton
        text
        native-focus-behavior
        class="motion-toggle"
        aria-label="动效与时间轴"
        :aria-expanded="open"
        :aria-controls="id"
        @click="open = !open"
      >
        <IconClockCircle class="motion-icon" aria-hidden="true" />
        动效与时间轴
        <span class="motion-summary">{{ summary }}</span>
        <component :is="open ? IconDown : IconRight" class="motion-chevron" aria-hidden="true" />
      </NButton>
    </h3>
    <div :id="id" :hidden="!open">
      <div v-if="open && readonly" class="motion-fields" role="status">
        {{ node.locked ? '图层已锁定' : '动效跟随源组件' }}
      </div>
      <div v-else-if="open" class="motion-fields">
        <NButton
          size="small" class="motion-browse" native-focus-behavior
          :aria-expanded="browsing" :secondary="browsing" @click="browsing = !browsing"
        >
          <template #icon><IconApps /></template>组合动画预设
        </NButton>
        <MotionPresets
          v-if="browsing" :node-id="node.id" :motion="motion" :label="label"
          :opacity="style.opacity" :effects="effects" :trigger-label="triggers[motion.trigger]"
          @apply="applyPreset" @cancel="cancelPreset"
        />
      </div>
      <div v-if="open && !readonly && !browsing" class="motion-fields">
        <div class="motion-row">
          <span>触发条件</span>
          <NSelect
            size="small"
            aria-label="动效触发条件"
            :options="triggerOptions"
            :value="active ? motion.trigger : null"
            placeholder="选择并添加"
            @update:value="setTrigger"
          />
        </div>
        <template v-if="active">
          <MotionTimeline
            :node-id="node.id"
            :label="label"
            :opacity="style.opacity"
            :effects="effects"
            :motion="motion"
            :index="index"
            @select="index = $event"
            @reorder="reorder"
            @retime="retime"
            @ease="ease"
          />
          <div class="motion-actions" role="group" aria-label="整体节奏">
            <span class="motion-count">整体节奏</span>
            <Tool label="缩短全部时长和延迟至 80%" :disabled="!timing.shorten" @click="timing.shorten && apply(timing.shorten)">
              <IconShrink />
            </Tool>
            <Tool label="延长全部时长和延迟至 125%" :disabled="!timing.lengthen" @click="timing.lengthen && apply(timing.lengthen)">
              <IconExpand />
            </Tool>
            <Tool label="清除全部延迟" :disabled="!timing.closeGaps" @click="timing.closeGaps && apply(timing.closeGaps)">
              <IconAlignLeft />
            </Tool>
          </div>
          <div class="motion-actions">
            <span class="motion-count" role="status">片段 {{ index + 1 }} / {{ clips.length }}</span>
            <Tool label="复制动效片段" :disabled="clips.length >= clipLimit" @click="duplicate"><IconCopy /></Tool>
            <Tool label="上移动效片段" :disabled="index === 0" @click="move(-1)"><IconArrowUp /></Tool>
            <Tool label="下移动效片段" :disabled="index === clips.length - 1" @click="move(1)"><IconArrowDown /></Tool>
            <NPopconfirm positive-text="删除" negative-text="取消" @positive-click="remove">
              <template #trigger>
                <NButton quaternary class="icon-tool" aria-label="删除动效片段" title="删除动效片段">
                  <template #icon><IconDelete /></template>
                </NButton>
              </template>
              删除第 {{ index + 1 }} 段「{{ effects[active.effect] }}」？
            </NPopconfirm>
          </div>
          <div class="motion-row">
            <span>动效</span>
            <NSelect size="small" aria-label="片段动效" :options="effectOptions" :value="active.effect"
              @update:value="edit({ effect: $event })" />
          </div>
          <MotionTime field="duration" :value="active.duration" @change="edit({ duration: $event }, 'duration')" />
          <MotionTime field="delay" :value="active.delay" @change="edit({ delay: $event }, 'delay')" />
        </template>
        <NButton dashed class="motion-add" :disabled="clips.length >= clipLimit" @click="add()">
          <template #icon><IconPlus /></template>
          {{ clips.length >= clipLimit ? '已达 8 段上限' : '添加动效片段' }}
        </NButton>
        <div class="motion-switch">
          <span>状态过渡</span>
          <NSwitch size="small" aria-label="状态过渡" :value="!!transition" @update:value="toggleTransition" />
        </div>
        <template v-if="transition">
          <div class="motion-row">
            <span>悬停聚焦</span>
            <NSelect size="small" aria-label="悬停与聚焦过渡" :options="stateOptions" :value="transition.effect"
              @update:value="updateTransition({ effect: $event })" />
          </div>
          <MotionTime field="transition" :value="transition.duration"
            @change="updateTransition({ duration: $event }, 'transition')" />
          <div class="motion-row">
            <span>缓动曲线</span>
            <NSelect size="small" aria-label="过渡缓动曲线" :options="easingOptions" :value="transition.easing"
              @update:value="updateTransition({ easing: $event })" />
          </div>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.motion-panel {
  padding: 5px 14px;
  border-bottom: 1px solid var(--line);
  scroll-margin-top: 112px;
}
.motion-heading {
  margin: 0;
}
.motion-toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  min-height: 34px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}
.motion-toggle:focus-visible {
  outline: 2px solid var(--accent);
}
.motion-icon,
.motion-chevron {
  width: 16px;
  height: 16px;
  flex: none;
}
.motion-icon {
  color: var(--accent);
  margin-right: 7px;
}
.motion-chevron {
  margin-left: auto;
  color: var(--muted);
}
.motion-summary {
  color: var(--muted);
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
}
.motion-fields {
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr);
  padding: 6px 0 10px;
}
.motion-actions,
.motion-switch {
  display: flex;
  align-items: center;
}
.motion-actions {
  flex-wrap: wrap;
  border-top: 1px solid var(--line);
  padding-top: 6px;
  font-weight: 600;
}
.motion-count {
  margin-right: auto;
}
.motion-switch {
  justify-content: space-between;
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
.motion-row {
  display: grid;
  grid-template-columns: 60px minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}
@container (max-width: 252px) {
  .motion-summary {
    display: none;
  }
  .motion-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }
}
</style>
