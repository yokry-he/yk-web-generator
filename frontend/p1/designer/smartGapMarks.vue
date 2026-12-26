<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import type { SmartGap } from './smartGap'
import { distributionRails, snappingMarks } from './snappingMarks'

const props = defineProps<{
  gaps: SmartGap[]
  scale: number
  origin?: { x: number; y: number }
  measuring?: boolean
}>()

const root = shallowRef<HTMLElement>()
const area = shallowRef<DOMRectReadOnly>()
useResizeObserver(root, ([entry]) => { area.value = entry.contentRect })
const marks = computed(() => snappingMarks(props.gaps, props.scale, props.origin, area.value, props.measuring))
const rails = computed(() => props.gaps.some(g => g.equal)
  ? distributionRails(props.gaps, props.scale, props.origin) : [])
</script>

<template>
  <div ref="root" class="smart-gap-marks" aria-hidden="true">
    <div v-for="(rail, index) in rails" :key="'rail' + index" class="smart-gap-rail"
      :class="{ 'smart-gap-vertical': rail.height }" :style="rail" />
    <div v-for="(mark, index) in marks" :key="index"
      :class="measuring ? 'measure-axis' : ['smart-gap', origin ? 'selection-gap' : 'transform-gap', { 'smart-gap-equal': mark.gap.equal }]"
      :data-axis="mark.gap.axis" :style="mark.line">
      <span v-if="mark.label" class="smart-gap-label" :class="{ 'selection-distance': origin }"
        :style="mark.label">{{ mark.value }}</span>
    </div>
  </div>
</template>

<style scoped>
.smart-gap-marks {
  position: absolute;
  inset: 0;
  overflow: clip;
  pointer-events: none;
  zoom: var(--inverse, 1);
}
.measure-axis, .smart-gap {
  position: absolute;
}
.smart-gap-rail {
  position: absolute;
  border-top: 1px dashed var(--accent);
  opacity: 0.75;
}
.smart-gap-vertical {
  border-top: 0;
  border-left: 1px dashed var(--accent);
}
.smart-gap {
  min-width: 1px;
  min-height: 1px;
  color: var(--ink);
  background: currentColor;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--surface) 70%, transparent);
}
.smart-gap-equal {
  color: var(--accent);
  outline: 0.5px solid currentColor;
}
.smart-gap::before, .smart-gap::after {
  content: '';
  position: absolute;
  background: currentColor;
  width: 1px;
  height: 9px;
  top: 50%;
  transform: translate(-50%, -50%);
}
.smart-gap::after {
  left: 100%;
}
.smart-gap[data-axis="y"]::before, .smart-gap[data-axis="y"]::after {
  left: 50%;
  width: 9px;
  height: 1px;
  top: 0;
}
.smart-gap[data-axis="y"]::after {
  top: 100%;
}
.smart-gap-label {
  position: absolute;
  transform: translate(-50%, -50%);
  padding: 1px 4px;
  border-radius: 3px;
  background: var(--ink);
  color: var(--surface);
  font: 600 11px/16px var(--font);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 0 0 1px var(--surface);
}
.smart-gap-equal .smart-gap-label {
  background: var(--accent);
}
.smart-gap-equal .smart-gap-label::before {
  content: '= ';
}
</style>
