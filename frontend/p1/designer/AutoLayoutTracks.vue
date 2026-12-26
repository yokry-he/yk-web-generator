<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NButton } from 'naive-ui'
import { mergeTracks, trackKey, trackShift, trackWeights } from './autoLayoutTracks'
import { useMotionDrag } from './useMotionDrag'
import type { LayoutWorkspace } from './layoutWorkspace'
import type { NodeStyle } from './model'

const props = defineProps<{ workspace: LayoutWorkspace; values: NodeStyle; local?: NodeStyle }>()
const emit = defineEmits<{ change: [next: NodeStyle] }>()
const grid = ref<HTMLElement>()
const { width } = useElementSize(grid)
const drag = useMotionDrag()
const active = ref<number>()
const draft = shallowRef<NodeStyle>({})
const weights = computed(() => trackWeights({ ...props.values, ...draft.value }))
const gap = computed(() => Math.max(8, Math.min(12, (props.values.columnGap ?? props.values.gap ?? 0) / 4)))
const total = computed(() => weights.value.reduce((sum, w) => sum + w, 0))
const available = computed(() => width.value - (weights.value.length - 1) * gap.value)
const section = computed(() => props.workspace.section())
const device = computed(() => props.workspace.device?.value)
watch([section, device, () => props.values, () => props.local, width], drag.abort)

const handles = computed(() => {
  // 8px 最小间隔配合三行错位，六列极端比例下仍可单独命中每个分界。
  const ends = [-Infinity, -Infinity, -Infinity]
  let x = 0
  return weights.value.slice(0, -1).map((left, i) => {
    x += left / total.value * Math.max(0, available.value) + gap.value
    const lane = ends.findIndex(end => x - end >= 23)
    ends[lane] = x
    const right = weights.value[i + 1]
    return {
      label: '网格分界：第' + (i + 1) + '、' + (i + 2) + '列',
      text: left + 'fr : ' + right + 'fr',
      percent: Math.round(left / (left + right) * 10000) / 100,
      top: [36, 12, 60][lane] + 'px',
    }
  })
})

function commit(patch?: NodeStyle) {
  if (!section.value || section.value.locked || !patch || !Object.keys(patch).length) return
  const inherited = device.value === 'desktop' ? undefined : section.value.style
  emit('change', mergeTracks(props.local, inherited, patch))
}

function begin(event: PointerEvent, index: number) {
  const size = available.value
  if (size <= 0 || !section.value || section.value.locked) return
  const initial = weights.value
  const started = drag.start(event, x => {
    draft.value = trackShift(initial, index, size, x - event.clientX)
  }, apply => {
    const patch = draft.value
    active.value = undefined
    draft.value = {}
    if (apply) commit(patch)
  })
  if (started) {
    active.value = index
    const handle = event.currentTarget as HTMLElement
    handle.focus({ preventScroll: true })
  }
}

function keydown(event: KeyboardEvent, index: number) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  const patch = trackKey(weights.value, index, event.key, event.shiftKey)
  if (!patch) return
  event.preventDefault()
  event.stopPropagation()
  if (active.value === undefined) commit(patch)
}
</script>

<template>
  <div class="track-editor" role="group" aria-label="网格轨道" :data-canvas-key-scope="active !== undefined ? '' : undefined">
    <div class="track-readout" :class="{ 'track-dragging': active !== undefined }">
      {{ weights.join(' : ') }} fr
    </div>
    <div ref="grid" class="track-grid" :style="{
      gridTemplateColumns: weights.map(w => 'minmax(0,' + w + 'fr)').join(' '),
      columnGap: gap + 'px', rowGap: Math.max(3, Math.min(12, (values.rowGap ?? values.gap ?? 0) / 4)) + 'px',
      alignItems: values.align,
    }">
      <i v-for="n in weights.length * 2" :key="n" aria-hidden="true" class="track-cell"
        :class="{ 'track-lit': active !== undefined && [active, active + 1].includes((n - 1) % weights.length) }" />
      <NButton v-for="(handle, i) in handles" :key="'divider' + i" text native-focus-behavior
        class="track-handle" role="slider" aria-orientation="horizontal"
        :aria-label="handle.label" :title="handle.label + ' · ' + handle.text"
        :aria-valuemin="0" :aria-valuemax="100" :aria-valuenow="handle.percent" :aria-valuetext="handle.text"
        :data-active="active === i || undefined"
        :style="{ gridColumn: (i + 1) + ' / ' + (i + 2), left: 'calc(100% + ' + gap / 2 + 'px)', top: handle.top }"
        @pointerdown.stop="begin($event, i)" @keydown="keydown($event, i)" @blur="active === i && drag.abort()" @click.stop>
        <span class="track-grip" aria-hidden="true" />
      </NButton>
    </div>
  </div>
</template>

<style scoped>
.track-editor {
  min-width: 0;
  padding: 0 12px 6px;
  border-radius: 5px;
  background: var(--subtle);
}
.track-readout {
  text-align: center;
  font-size: 12px;
  line-height: 26px;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.track-dragging {
  color: var(--accent);
}
.track-grid {
  position: relative;
  display: grid;
  grid-template-rows: repeat(2, 1fr);
  height: 72px;
}
.track-cell {
  min-height: 16px;
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 28%, var(--surface));
}
.track-lit {
  background: color-mix(in srgb, var(--accent) 55%, var(--surface));
}
.track-handle.n-button {
  position: absolute;
  width: 22px;
  height: 24px;
  transform: translate(-50%, -50%);
  touch-action: none;
  cursor: ew-resize;
  user-select: none;
}
.track-grip {
  width: 7px;
  height: 16px;
  border-inline: 2px solid var(--accent);
  box-sizing: border-box;
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--surface);
  border-radius: 2px;
}
.track-handle:is(:hover, :focus-visible, [data-active]) .track-grip {
  box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent);
}
</style>
