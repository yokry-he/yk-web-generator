<script setup lang="ts">
import { NInputNumber, NSlider } from 'naive-ui'
import { vSliderLabel } from '../ui/sliderLabel'
import { ranges, type NumericField } from './inspector'

defineProps<{ id: string; field: NumericField; label: string; compact: boolean; value?: number }>()
const emit = defineEmits<{ change: [field: NumericField, value: number | null] }>()
</script>

<template>
  <div :class="{ 'inspector-number': !compact }">
    <span v-if="field === 'maxWidth'" :id="id + '-width-hint'" hidden> 0 表示不限宽度 </span>
    <NSlider
      v-if="!compact"
      v-slider-label="id + '-label-' + field"
      :step="ranges[field].step"
      :min="ranges[field].min"
      :max="ranges[field].max"
      :value="value ?? ranges[field].min"
      @update:value="emit('change', field, $event)"
    />
    <NInputNumber
      size="small"
      :placeholder="field === 'maxWidth' ? '不限' : '自动'"
      :input-props="{
        'aria-label': label,
        'aria-describedby': field === 'maxWidth' ? id + '-width-hint' : undefined,
        inputmode: ranges[field].step === 1 ? 'numeric' : 'decimal',
      }"
      :value="value ?? null"
      :min="ranges[field].min"
      :max="ranges[field].max"
      :show-button="false"
      :step="ranges[field].step"
      :precision="ranges[field].step === 1 ? 0 : undefined"
      :update-value-on-input="false"
      @update:value="emit('change', field, $event)"
    >
      <template #suffix>
        <span
          v-if="ranges[field].unit && (field !== 'maxWidth' || value != null)"
          class="inspector-unit"
        >
          {{ field === 'maxWidth' && value === 0 ? '不限' : ranges[field].unit }}
        </span>
      </template>
    </NInputNumber>
  </div>
</template>

<style scoped>
.inspector-number {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 92px;
  gap: 12px;
  align-items: center;
}
.inspector-unit {
  color: var(--muted);
  font-size: 12px;
  font-weight: 400;
}
</style>
