<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NButton, NCheckbox, NRadioButton, NRadioGroup } from 'naive-ui'
import { indexLayers } from './layerMove'
import { pinnableValue, slotDisplay, slotValue } from './instanceSlots'
import type { DesignNode, NodePatch, PropValue } from './model'

const props = defineProps<{ source: DesignNode; values: PropValue[]; instance?: DesignNode; locked?: boolean }>()
const emit = defineEmits<{ change: [patch: NodePatch & { propValues: PropValue[] }] }>()
const reset = ref(false)
const checked = ref<string[]>([])
const expanded = ref(false)
const layers = computed(() => indexLayers([props.source]))
const rows = computed(() => (props.source.componentProps ?? []).map(field => {
  const layer = layers.value.get(field.targetId)
  const pin = layer?.locked ? undefined : pinnableValue(field, layer?.node)
  const { value, legacy } = props.instance ? slotValue(props.source, props.instance, field)
    : { value: props.values.find(item => item.id === field.id)?.value, legacy: false }
  const sourceValue = field.kind === 'visible' ? !layer?.node.hidden : layer?.node.text ?? ''
  const available = reset.value ? value !== undefined : value === undefined && pin !== undefined
  return { field, value, legacy, sourceValue, available, pin }
}))
const available = computed(() => rows.value.filter(row => row.available))
const selection = computed(() => available.value.filter(row => checked.value.includes(row.field.id)))
watch([reset, expanded, () => props.source, () => props.instance, () => props.values, () => props.locked],
  () => { checked.value = [] }, { flush: 'sync' })

function apply() {
  if (!expanded.value || props.locked || !selection.value.length || selection.value.length !== checked.value.length) return
  const node = props.instance
  if (node && (node.locked || node.kind !== 'instance' || node.sourceId !== props.source.id)) return
  const propValues = props.values.filter(item => !checked.value.includes(item.id))
  const patch: NodePatch = {}
  if (!reset.value) {
    for (const { field, pin } of selection.value) {
      if (pin === undefined) return
      propValues.push({ id: field.id, value: pin })
    }
  } else if (node) {
    // 只撤销所选图层对应的旧文案，保留未开放为插槽的局部值。
    const targets = new Set(selection.value.map(row => row.field.targetId))
    if (targets.has(props.source.id) && node.customText) patch.customText = ''
    if (node.textOverrides?.some(entry => targets.has(entry.id)))
      patch.textOverrides = node.textOverrides.filter(entry => !targets.has(entry.id))
  }
  emit('change', { ...patch, propValues })
  expanded.value = false
}
</script>

<template>
  <div v-if="(source.componentProps?.length ?? 0) > 1" class="slot-batch">
    <NButton type="primary" text size="small" :aria-expanded="expanded" :disabled="locked"
      @click="expanded = !expanded">{{ expanded ? '收起批量插槽' : '批量设置插槽' }}</NButton>
    <template v-if="expanded">
      <NRadioGroup v-model:value="reset" size="small" aria-label="批量插槽操作">
        <NRadioButton :value="false">固定源值</NRadioButton>
        <NRadioButton :value="true">恢复跟随</NRadioButton>
      </NRadioGroup>
      <NCheckbox :disabled="locked || !available.length" :checked="!!available.length && selection.length === available.length"
        :indeterminate="!!selection.length && selection.length < available.length"
        @update:checked="checked = $event ? available.map(row => row.field.id) : []">
        全选可用插槽（{{ available.length }}）
      </NCheckbox>
      <div v-for="row in rows" :key="row.field.id" class="slot-choice">
        <NCheckbox :disabled="locked || !row.available" :checked="checked.includes(row.field.id)"
          @update:checked="checked = $event ? [...checked, row.field.id] : checked.filter(id => id !== row.field.id)">
          <span class="slot-label">{{ row.field.name }}</span>
        </NCheckbox>
        <small class="slot-description">
          <template v-if="row.value !== undefined">{{ row.legacy ? '旧文案' : '已覆盖' }}：{{ slotDisplay(row.value) }}</template>
          <template v-else>{{ row.pin === undefined ? '不可固定' : '跟随源' }}：{{ slotDisplay(row.sourceValue) }}</template>
          <template v-if="reset && row.available"> → {{ slotDisplay(row.sourceValue) }}</template>
        </small>
      </div>
      <NButton type="primary" size="small" secondary :disabled="locked || !selection.length" @click="apply">
        {{ reset ? '恢复跟随' : '固定源值' }}（{{ selection.length }}）
      </NButton>
    </template>
  </div>
</template>

<style scoped>
.slot-batch, .slot-choice {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
  justify-items: start;
}
.slot-batch {
  padding-block: 6px;
}
.slot-choice {
  width: 100%;
  border-top: 1px solid var(--line);
  padding-top: 6px;
}
.slot-label, .slot-description {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.slot-description {
  color: var(--muted);
}
</style>
