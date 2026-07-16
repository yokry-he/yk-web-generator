<script setup lang="ts">
import { computed } from 'vue'
import { NButton } from 'naive-ui'

import type { BreakpointId, BuilderJsonValue, ResponsiveValue } from '../core/types'
import type { InspectorField as InspectorFieldSchema } from '../packages/types'
import InspectorField from './InspectorField.vue'
import { resolveResponsiveValue } from './value'

const props = withDefaults(defineProps<{
  breakpoint: BreakpointId
  value: ResponsiveValue<BuilderJsonValue>
  field: InspectorFieldSchema
  disabled?: boolean
  disabledReason?: string
}>(), {
  disabled: false,
  disabledReason: '',
})

const emit = defineEmits<{
  commit: [breakpoint: BreakpointId, value: string | number | boolean]
  clear: [breakpoint: Exclude<BreakpointId, 'mobile'>]
}>()

const resolved = computed(() => resolveResponsiveValue(props.value, props.breakpoint))
const hasOverride = computed(() =>
  props.breakpoint === 'mobile' || Object.hasOwn(props.value, props.breakpoint),
)
const sourceLabel: Record<BreakpointId, string> = {
  mobile: '移动端',
  tablet: '平板',
  desktop: '桌面',
}
const inheritanceLabel = computed(() =>
  resolved.value.inherited
    ? `继承${sourceLabel[resolved.value.source]}：${String(resolved.value.value)}`
    : props.breakpoint === 'mobile' ? '移动端基准值' : `已覆盖${sourceLabel[props.breakpoint]}值`,
)

function createOverride(): void {
  if (props.disabled || props.breakpoint === 'mobile') return
  const parsed = resolved.value.value
  if (typeof parsed === 'string' || typeof parsed === 'number' || typeof parsed === 'boolean') {
    emit('commit', props.breakpoint, parsed)
  }
}

function clearOverride(): void {
  if (props.disabled || props.breakpoint === 'mobile') return
  emit('clear', props.breakpoint)
}
</script>

<template>
  <div class="builder-responsive-field">
    <div class="builder-responsive-field__mode">
      <span class="builder-responsive-field__inheritance">{{ inheritanceLabel }}</span>
      <NButton
        v-if="breakpoint !== 'mobile' && !hasOverride"
        data-action="override"
        size="tiny"
        secondary
        :disabled="disabled"
        @click="createOverride"
      >
        设为覆盖
      </NButton>
      <NButton
        v-else-if="breakpoint !== 'mobile'"
        data-action="inherit"
        size="tiny"
        quaternary
        :disabled="disabled"
        @click="clearOverride"
      >
        使用继承值
      </NButton>
    </div>
    <InspectorField
      :field="field"
      :model-value="resolved.value"
      :disabled="disabled || (breakpoint !== 'mobile' && !hasOverride)"
      :disabled-reason="disabledReason || (!hasOverride ? inheritanceLabel : '')"
      @commit="emit('commit', breakpoint, $event)"
    />
  </div>
</template>

<style scoped>
.builder-responsive-field {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}

.builder-responsive-field__mode {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.builder-responsive-field__inheritance {
  color: var(--builder-muted-text, #5c6675);
  font-size: 0.75rem;
}
</style>
