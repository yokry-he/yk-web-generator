<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton } from 'naive-ui'
import { IconArrowDown, IconArrowUp, IconRefresh } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { scrollEnter, scrollExit, scrollInside, type NodeMotion } from './motion'

const props = defineProps<{ motion: NodeMotion; disabled: boolean; editing: boolean; playing: boolean }>()
const emit = defineEmits<{ play: []; turn: [entering: boolean]; reset: [] }>()
const viewport = ref<HTMLElement>()
const inside = ref(false)
const count = ref(0)
const paired = computed(() => props.motion.trigger === 'scroll-pair')
const ratio = ref(0)
const blocked = computed(() => props.disabled || props.editing)

// 两屏等高，图层紧接首屏。只在跨过边界时改状态，不测量画布或按滚动量改写时间轴。
function scroll() {
  if (blocked.value || !viewport.value) return
  const { scrollTop, clientHeight } = viewport.value
  ratio.value = Math.min(1, Math.max(0, scrollTop / (clientHeight || 1)))
  const visible = paired.value ? scrollInside(inside.value, ratio.value) : scrollTop > 0
  if (inside.value === visible) return
  inside.value = visible
  if (paired.value) {
    count.value++
    emit('turn', visible)
    return
  }
  if (!visible || props.playing || (props.motion.trigger === 'scroll' && count.value)) return
  count.value++
  emit('play')
}
function toggle() {
  if (!viewport.value || blocked.value) return
  viewport.value.scrollTop = inside.value ? 0 : viewport.value.clientHeight
  scroll()
}
function clear() {
  if (viewport.value) viewport.value.scrollTop = 0
  inside.value = false
  count.value = 0
  ratio.value = 0
}
function reset() {
  clear()
  emit('reset')
}
watch([() => props.motion, () => props.disabled], clear)
</script>

<template>
  <div class="motion-scroll" role="group" aria-label="滚入预演">
    <div v-if="paired" class="motion-scroll-thresholds">
      <span>进场 ≥ {{ scrollEnter * 100 }}% · 退场 &lt; {{ scrollExit * 100 }}%</span>
      <span>可见 {{ Math.round(ratio * 100) }}%</span>
    </div>
    <div
      ref="viewport" class="motion-scroll-window" role="region" aria-label="滚动视口"
      :aria-disabled="blocked" :tabindex="blocked ? -1 : 0" @scroll="scroll"
    >
      <div class="motion-scroll-page">视口外 <IconArrowDown aria-hidden="true" /></div>
      <div class="motion-scroll-page motion-scroll-target">视口内</div>
    </div>
    <span class="motion-scroll-count" role="status">{{ paired && count ? (inside ? '进场' : '退场') : '触发 ' + count + ' 次' }}</span>
    <NButton size="small" :disabled="blocked" @click="toggle">
      <template #icon><IconArrowUp v-if="inside" /><IconArrowDown v-else /></template>
      {{ inside ? '滚出' : '滚入' }}
    </NButton>
    <Tool label="重置滚入预演" :disabled="blocked || (!count && !ratio)" @click="reset"><IconRefresh /></Tool>
  </div>
</template>

<style scoped>
.motion-scroll {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.motion-scroll-window {
  flex: 1 0 68px;
  height: 36px;
  border: 1px dashed var(--line);
  border-radius: 5px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.motion-scroll-thresholds {
  flex: 0 0 100%;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  color: var(--muted);
}
.motion-scroll-window:focus-visible {
  outline: 2px solid var(--accent);
}
.motion-scroll-window[aria-disabled='true'] {
  overflow: hidden;
  opacity: .6;
}
.motion-scroll-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--muted);
}
.motion-scroll-target {
  background: var(--wash);
  color: var(--accent);
  font-weight: 600;
}
.motion-scroll-count {
  margin-inline: 3px;
  color: var(--body);
}
</style>
