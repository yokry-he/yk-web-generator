<script setup lang="ts">
import { useId } from 'vue'
import { NInputNumber, NSlider } from 'naive-ui'
import { vSliderLabel } from './inspector'
import { motionRanges } from './motion'

const { field, value } = defineProps<{ field: keyof typeof motionRanges; value: number }>()
const emit = defineEmits<{ change: [value: number] }>()
const id = useId()
const labels = { duration: '片段时长', delay: '开始延迟', transition: '过渡时长' }

function change(next: number | null) {
  if (next === null || !Number.isFinite(next)) return
  const { min, max } = motionRanges[field]
  emit('change', Math.min(max, Math.max(min, Math.round(next))))
}
</script>

<template>
  <div class="motion-time">
    <span :id="id" class="motion-time-label">{{ labels[field] }}</span>
    <NSlider
      v-slider-label="id"
      v-bind="motionRanges[field]"
      :value="value"
      :step="10"
      :format-tooltip="(ms) => ms + ' ms'"
      @update:value="change"
    />
    <NInputNumber
      v-bind="motionRanges[field]"
      size="small"
      :value="value"
      :input-props="{ 'aria-label': labels[field] + '（毫秒）', inputmode: 'numeric' }"
      :show-button="false"
      :precision="0"
      :update-value-on-input="false"
      @update:value="change"
    >
      <template #suffix><span class="motion-unit">ms</span></template>
    </NInputNumber>
  </div>
</template>

<style scoped>
.motion-time {
  display: grid;
  align-items: center;
  grid-template-columns: 60px minmax(0, 1fr) 84px;
  gap: 10px;
}
.motion-unit {
  font-size: 12px;
  color: var(--muted);
}
@container (max-width: 252px) {
  .motion-time {
    grid-template-columns: minmax(0, 1fr) 84px;
  }
  .motion-time-label {
    grid-column: 1 / -1;
  }
}
</style>
