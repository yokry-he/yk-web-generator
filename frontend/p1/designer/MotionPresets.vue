<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NRadioButton, NRadioGroup } from 'naive-ui'
import { clipLimit, sameMotion, timeline, type MotionClip, type NodeMotion } from './motion'
import { composeMotion, motionPresets } from './motionComposer'
import MotionPlayer from './MotionPlayer.vue'

const props = defineProps<{
  motion: NodeMotion
  triggerLabel: string
  effects: Record<MotionClip['effect'], string>
  nodeId: string
  label: string
  opacity?: number
}>()
const emit = defineEmits<{ apply: [motion: NodeMotion, index: number]; cancel: [] }>()
const selected = ref(0)
const count = computed(() => props.motion.clips.length)
const mode = ref(count.value ? 'append' : 'replace')
const append = computed(() => mode.value === 'append')
const preset = computed(() => motionPresets[selected.value])
const candidate = computed(() => composeMotion(props.motion, preset.value, append.value))
const unchanged = computed(() => sameMotion(candidate.value, props.motion))
const total = computed(() => timeline(candidate.value?.clips ?? []).total)
const action = computed(() => {
  if (!count.value) return '应用组合'
  if (unchanged.value) return '与当前相同'
  return append.value ? '追加 ' + preset.value.clips.length + ' 段' : '替换原有 ' + count.value + ' 段'
})
function apply() {
  if (candidate.value && !unchanged.value) emit('apply', candidate.value, append.value ? count.value : 0)
}
</script>

<template>
  <div class="motion-presets" role="group" aria-label="组合动画预设" @keydown.esc.stop.prevent="emit('cancel')">
    <div class="motion-presets-grid">
      <NButton
        v-for="(item, i) in motionPresets" :key="item.name"
        class="motion-preset" native-focus-behavior
        :aria-pressed="selected === i" :aria-label="item.name + '，' + item.total + ' 毫秒'"
        :type="selected === i ? 'primary' : 'default'" :secondary="selected === i"
        @click="selected = i"
      >
        <span class="motion-preset-face">
          <span class="motion-preset-name">{{ item.name }}</span>
          <span>{{ item.total }} ms</span>
          <span class="motion-mini" aria-hidden="true">
            <span
              v-for="({ start, clip }, j) in item.tracks" :key="j" class="motion-mini-bar"
              :style="{ left: start * 100 / item.total + '%', width: clip.duration * 100 / item.total + '%', top: j * 4 + 'px' }"
            />
          </span>
        </span>
      </NButton>
    </div>
    <div class="motion-preset-details" role="status">
      {{ preset.clips.map(clip => effects[clip.effect]).join(' → ') }}
    </div>
    <NRadioGroup v-if="count" v-model:value="mode" size="small" aria-label="组合应用方式">
      <NRadioButton value="append">追加到末尾</NRadioButton>
      <NRadioButton value="replace">替换全部</NRadioButton>
    </NRadioGroup>
    <div v-if="candidate" class="motion-preset-summary">
      <span>{{ triggerLabel }}</span>
      <span>共 {{ candidate.clips.length }} 段 · {{ total }} ms</span>
    </div>
    <MotionPlayer
      v-if="candidate" :motion="candidate" :node-id="nodeId" :label="label" :opacity="opacity"
      :total="total" :span="total" :editing="false"
    />
    <span v-else role="status" class="motion-preset-limit">
      还可追加 {{ clipLimit - count }} 段，此组合需要 {{ preset.clips.length }} 段。
    </span>
    <div class="motion-preset-actions">
      <NButton size="small" @click="emit('cancel')">取消</NButton>
      <NButton size="small" type="primary" :disabled="!candidate || unchanged" @click="apply">{{ action }}</NButton>
    </div>
  </div>
</template>

<style scoped>
.motion-presets {
  --track-label: 52px;
  --track-end: 10px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.motion-presets-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 100px), 1fr));
  gap: 6px;
}
.motion-preset {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  height: 70px;
  padding: 0 10px;
  font-size: 12px;
}
.motion-preset:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.motion-preset-face {
  width: 100%;
  display: grid;
  text-align: left;
  gap: 4px;
}
.motion-preset-name {
  font-weight: 600;
}
.motion-mini {
  position: relative;
  height: 12px;
  background: repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 25%);
}
.motion-mini-bar {
  position: absolute;
  height: 4px;
  border-radius: 2px;
  background: currentColor;
}
.motion-mini-bar:nth-child(even) {
  opacity: .6;
}
.motion-preset-details {
  color: var(--ink);
  font-weight: 600;
}
.motion-preset-summary {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: space-between;
}
.motion-preset-summary,
.motion-preset-limit {
  color: var(--muted);
}
.motion-preset-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
}
</style>
