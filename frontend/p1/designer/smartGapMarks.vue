<script setup lang="ts">
import { computed } from 'vue'
import type { SmartGap } from './smartGap'

const props = defineProps<{
  gaps: SmartGap[]
  scale: number
  origin?: { x: number; y: number }
}>()

const px = (value: number) => value + 'px'
const marks = computed(() => {
  const { gaps, scale, origin } = props
  const labels: { x: number; y: number }[] = []
  // 两轴共至多六段。缩小时先保留等距数字，放不下的只画两端刻线。
  return [...gaps].sort((a, b) => Number(b.equal) - Number(a.equal)).map(gap => {
    const horizontal = gap.axis === 'x'
    const length = (gap.end - gap.start) * scale
    const x = (origin?.x ?? 0) + (horizontal ? gap.start : gap.cross) * scale
    const y = (origin?.y ?? 0) + (horizontal ? gap.cross : gap.start) * scale
    const labelX = x + (horizontal ? length / 2 : length < 42 ? 28 : 0)
    const labelY = y + (horizontal ? -15 : length / 2)
    const visible = !labels.some(label => Math.abs(label.x - labelX) < 50 && Math.abs(label.y - labelY) < 20)
    if (visible) labels.push({ x: labelX, y: labelY })
    return {
      gap,
      value: Math.round((gap.end - gap.start) * 100) / 100,
      line: { left: px(x), top: px(y), [horizontal ? 'width' : 'height']: px(length) },
      label: visible ? { left: px(labelX - x), top: px(labelY - y) } : undefined,
    }
  })
})
</script>

<template>
  <div class="smart-gap-marks" aria-hidden="true">
    <div v-for="(mark, index) in marks" :key="index" class="smart-gap"
      :class="{ 'smart-gap-equal': mark.gap.equal, 'selection-gap': origin, 'transform-gap': !origin }"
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
.smart-gap {
  position: absolute;
  min-width: 1px;
  min-height: 1px;
  color: var(--ink);
  background: currentColor;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--surface) 70%, transparent);
}
.smart-gap-equal {
  color: var(--accent);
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
}
.smart-gap-equal .smart-gap-label {
  background: var(--accent);
  box-shadow: 0 0 0 1px var(--surface);
}
</style>
