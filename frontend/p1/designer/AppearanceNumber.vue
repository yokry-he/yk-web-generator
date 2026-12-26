<script setup lang="ts">
import { NInputNumber, NSlider } from 'naive-ui'
import { vSliderLabel } from '../ui/sliderLabel'

const props = defineProps<{
  spec: { min: number; max: number; step: number; unit: string }
  label: string
  value: number
  sliderLabel?: string
}>()
const emit = defineEmits<{ change: [value: number]; clear: [] }>()

function update(value: number | null) {
  if (value === null) return emit('clear')
  if (!Number.isFinite(value)) return
  const { min, max } = props.spec
  emit('change', Math.min(max, Math.max(min, value)))
}
</script>

<template>
  <div class="appearance-input" :class="{ 'appearance-slider': sliderLabel }">
    <NSlider
      v-if="sliderLabel"
      v-slider-label="sliderLabel"
      :value="value"
      :min="spec.min"
      :max="spec.max"
      :step="spec.step"
      @update:value="update"
    />
    <NInputNumber
      size="small"
      :input-props="{ 'aria-label': label, inputmode: 'decimal' }"
      :value="value"
      :step="spec.step"
      :min="spec.min"
      :max="spec.max"
      :show-button="false"
      :update-value-on-input="false"
      @update:value="update"
    >
      <template #suffix><span class="appearance-unit">{{ spec.unit }}</span></template>
    </NInputNumber>
  </div>
</template>

<style scoped>
.appearance-input {
  min-width: 0;
}
.appearance-slider {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px;
  gap: 12px;
  align-items: center;
}
.appearance-unit {
  color: var(--muted);
  font-size: 12px;
}
</style>
