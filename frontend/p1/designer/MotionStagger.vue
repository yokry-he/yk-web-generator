<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { NButton, NCheckbox, NInputNumber, NSelect } from 'naive-ui'
import { IconClockCircle, IconDown, IconPlayArrow, IconRecordStop, IconRight } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { deviceStyle, labels } from './canvasStyle'
import type { Command, DesignNode, Device } from './model'
import { motionRanges } from './motion'
import { observePreference, playTimeline } from './motionRuntime'
import { staggerLimit, staggerOrders, staggerPlan, type StaggerOrder } from './motionStagger'

const props = defineProps<{ nodes: DesignNode[]; device: Device }>()
const emit = defineEmits<{ command: [command: Command] }>()
const id = useId()
const open = ref(false)
const order = ref<StaggerOrder>('forward')
const start = ref(0)
const limit = computed(() => staggerLimit(props.nodes.length, order.value, start.value))
const gap = ref(Math.min(100, limit.value))
const confirmed = ref(false)
const options = [...staggerOrders]
const plan = computed(() => open.value && props.nodes.length >= 2
  ? staggerPlan(props.nodes, order.value, start.value, gap.value) : undefined)
const canApply = computed(() => !!plan.value?.command && (!plan.value.converted || confirmed.value))
const lanes = ref<HTMLElement>()
const reduced = ref(false)
const playing = ref(false)
let animations: Animation[] = []
let unsubscribe: (() => void) | undefined

function stop() {
  for (const animation of animations) {
    animation.onfinish = null
    animation.cancel()
  }
  animations = []
  playing.value = false
}
function play() {
  const draft = plan.value
  if (!draft || reduced.value || !lanes.value) return
  stop()
  const layers = new Map(Array.from(document.querySelectorAll<HTMLElement>(
    '.yk-canvas-selected, .yk-canvas-additional',
  ), layer => [layer.dataset.nodeId, layer]))
  const samples = lanes.value.querySelectorAll<HTMLElement>('.stagger-name')
  for (const [i, { node, motion }] of draft.rows.entries()) {
    const sample = playTimeline(samples[i], motion)
    if (sample) animations.push(sample)
    const layer = layers.get(node.id)
    if (!layer || layer.isContentEditable) continue
    const actual = playTimeline(layer, motion, deviceStyle(node, props.device).opacity)
    if (actual) animations.push(actual)
  }
  const cursor = lanes.value.querySelector<HTMLElement>('.stagger-cursor')
  if (!cursor?.animate) return stop()
  const clock = cursor.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(100%)' }], draft.total)
  animations.push(clock)
  playing.value = true
  clock.onfinish = stop
}
function apply() {
  if (!canApply.value || !plan.value?.command) return
  stop()
  emit('command', plan.value.command)
}
watch([plan, () => props.device], () => {
  stop()
  confirmed.value = false
})
onMounted(() => {
  unsubscribe = observePreference(value => {
    reduced.value = value
    if (value) stop()
  })
  document.addEventListener('visibilitychange', stop)
})
onBeforeUnmount(() => {
  unsubscribe?.()
  document.removeEventListener('visibilitychange', stop)
  stop()
})
</script>

<template>
  <section class="stagger-panel" @keydown.delete.stop>
    <NButton text native-focus-behavior :aria-controls="id" :aria-expanded="open" @click="open = !open">
      <template #icon><IconClockCircle /></template>
      错峰入场
      <component :is="open ? IconDown : IconRight" aria-hidden="true" />
    </NButton>
    <div :id="id" :hidden="!open">
      <div v-if="open && nodes.some(n => n.kind === 'instance' || n.locked)" role="status" class="stagger-note">
        锁定图层或关联实例不能参与错峰
      </div>
      <div v-else-if="open" class="stagger-body">
        <NSelect v-model:value="order" size="small" aria-label="错峰顺序" :options="options" />
        <div class="stagger-inputs">
          <label class="stagger-field">起点
            <NInputNumber size="small" :value="start" v-bind="motionRanges.delay" :precision="0"
              :input-props="{ 'aria-label': '错峰起点（毫秒）', inputmode: 'numeric' }"
              :show-button="false" @update:value="start = $event ?? 0">
              <template #suffix>ms</template>
            </NInputNumber>
          </label>
          <label class="stagger-field">间隔
            <NInputNumber size="small" :value="gap" v-bind="motionRanges.delay" :precision="0"
              :input-props="{ 'aria-label': '错峰间隔（毫秒）', inputmode: 'numeric' }"
              :show-button="false" @update:value="gap = $event ?? 0">
              <template #suffix>ms</template>
            </NInputNumber>
          </label>
        </div>
        <div v-if="!plan" role="alert">首段延迟最多 2000 ms，当前间隔上限 {{ limit }} ms</div>
        <template v-else>
          <div class="stagger-summary">
            <span>{{ nodes.length }} 层 · {{ plan.total }} ms</span>
            <Tool :label="playing ? '停止错峰试播' : '试播错峰入场'" :disabled="reduced" @click="playing ? stop() : play()">
              <IconRecordStop v-if="playing" /><IconPlayArrow v-else />
            </Tool>
          </div>
          <div ref="lanes" class="stagger-lanes" role="group" aria-label="错峰时间轴" tabindex="0">
            <div class="stagger-content">
              <div v-for="{ node, delay, tracks, total } in plan.rows" :key="node.id" class="stagger-row"
                :title="(node.name || node.text || labels[node.kind]) + ' · ' + delay + ' – ' + total + ' ms'">
                <span class="stagger-name">{{ node.name || node.text || labels[node.kind] }}</span>
                <span class="stagger-bar" aria-hidden="true">
                  <i v-for="track in tracks" :key="track.start" class="stagger-segment"
                    :style="{ left: 100 * track.start / plan.total + '%', width: 100 * track.clip.duration / plan.total + '%' }" />
                </span>
                <span class="stagger-ms">{{ delay }} ms</span>
              </div>
              <div class="stagger-cursor" :class="{ 'stagger-visible': playing }" aria-hidden="true" />
            </div>
          </div>
          <span v-if="reduced" role="status" class="stagger-note">已启用减少动态效果</span>
          <span v-if="plan.added" class="stagger-note">{{ plan.added }} 层新增上移 400 ms</span>
          <NCheckbox v-if="plan.converted" v-model:checked="confirmed">
            将 {{ plan.converted }} 层的原触发条件改为入场
          </NCheckbox>
          <NButton size="small" type="primary" :disabled="!canApply" @click="apply">
            {{ plan.command ? '应用错峰' : '已与当前编排一致' }}
          </NButton>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.stagger-panel {
  min-width: 0;
  container-type: inline-size;
  color: var(--body);
}
.stagger-body, .stagger-field, .stagger-inputs {
  display: grid;
  gap: 6px;
  grid-template-columns: minmax(0, 1fr);
}
.stagger-body, .stagger-note { padding-top: 8px; }
.stagger-inputs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.stagger-summary { display: flex; align-items: center; justify-content: space-between; }
.stagger-note, .stagger-lanes { font-size: 12px; color: var(--muted); }
.stagger-lanes { max-height: 180px; overflow: auto; font-variant-numeric: tabular-nums; }
.stagger-lanes:focus-visible { outline: 2px solid var(--accent); }
.stagger-content { position: relative; overflow: clip; }
.stagger-row {
  display: grid;
  grid-template-columns: 30% minmax(0, 1fr) 56px;
  align-items: center;
  min-height: 28px;
}
.stagger-name { color: var(--ink); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding-right: 5px; }
.stagger-ms { text-align: right; }
.stagger-bar {
  position: relative;
  height: 18px;
  background: repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 25%);
}
.stagger-segment {
  position: absolute;
  top: 4px;
  height: 10px;
  background: var(--accent);
  border-radius: 3px;
  box-shadow: inset 1px 0 var(--surface);
}
.stagger-cursor { position: absolute; inset: 0 56px 0 30%; pointer-events: none; }
.stagger-visible { border-left: 1px solid var(--ink); }
@container (max-width: 184px) {
  .stagger-inputs { grid-template-columns: minmax(0, 1fr); }
}
</style>
