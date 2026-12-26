<script setup lang="ts">
import { computed } from 'vue'
import { NButton, NInput, NPopconfirm, NSwitch } from 'naive-ui'
import { IconPushpin, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import ComponentSlotBatch from './ComponentSlotBatch.vue'
import { findNode } from './engine'
import { pinnableValue, slotDisplay } from './instanceSlots'
import type { DesignNode, PropValue } from './model'

const props = defineProps<{ source: DesignNode; values: PropValue[] }>()
const emit = defineEmits<{ change: [values: PropValue[]] }>()
const targets = computed(() => props.source.componentProps?.map(field => {
  const target = findNode([props.source], field.targetId)
  return { field, target, pin: pinnableValue(field, target) }
}))
const rows = computed(() => targets.value?.map(row => ({
  ...row, value: props.values.find(item => item.id === row.field.id)?.value,
})))
function update(id: string, value?: string | boolean) {
  const values = props.values.filter((item) => item.id !== id)
  if (typeof value === 'boolean' || value?.trim()) values.push({ id, value })
  emit('change', values)
}
</script>

<template>
  <details class="slot-values">
    <summary class="slot-summary">内容插槽 · 已覆盖 {{ values.length }} / {{ rows?.length }}</summary>
    <ComponentSlotBatch :source="source" :values="values" @change="emit('change', $event.propValues)" />
    <NPopconfirm v-if="values.length" positive-text="重置" negative-text="取消" @positive-click="emit('change', [])">
      <template #trigger>
        <NButton text type="primary" size="small" class="slot-clear">重置全部插槽</NButton>
      </template>
      重置预览中的 {{ values.length }} 个插槽？
    </NPopconfirm>
    <div v-for="{ field, target, value, pin } in rows" :key="field.id" class="slot-row">
      <strong class="slot-title">{{ field.name }}</strong>
      <NSwitch v-if="field.kind === 'visible'" :aria-label="'插槽显隐：' + field.name"
        :value="typeof value === 'boolean' ? value : !target?.hidden" @update:value="update(field.id, $event)" />
      <Tool class="slot-reset" native-focus-behavior
        :label="(value === undefined && pin !== undefined ? '固定插槽源值：' : '重置插槽：') + field.name"
        :disabled="value === undefined && pin === undefined" @click="update(field.id, value === undefined ? pin : undefined)">
        <IconPushpin v-if="value === undefined && pin !== undefined" />
        <IconUndo v-else />
      </Tool>
      <NInput v-if="field.kind === 'text'" class="slot-input" type="textarea" size="small"
        :value="typeof value === 'string' ? value : ''" :placeholder="target?.text || '跟随源组件'"
        :input-props="{ 'aria-label': '插槽文本：' + field.name }" :maxlength="500"
        :autosize="{ minRows: 1, maxRows: 4 }" @update:value="update(field.id, $event)" />
      <small v-if="value !== undefined && target" class="slot-change">
        <template v-if="value === pin">已固定：{{ slotDisplay(value) }}</template>
        <template v-else>源值：{{ slotDisplay(field.kind === 'visible' ? !target.hidden : target.text) }} → {{ slotDisplay(value) }}</template>
      </small>
    </div>
  </details>
</template>

<style scoped>
.slot-values {
  font-size: 13px;
}
.slot-summary {
  color: var(--accent);
  cursor: pointer;
}
.slot-clear {
  margin-top: 8px;
}
.slot-change {
  grid-column: 1 / -1;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.slot-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.slot-title {
  overflow-wrap: anywhere;
}
.slot-reset {
  grid-column: 3;
}
.slot-input {
  grid-column: 1 / -1;
}
</style>
