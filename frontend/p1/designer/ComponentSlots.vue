<script setup lang="ts">
import { computed } from 'vue'
import { NInput, NSwitch } from 'naive-ui'
import { IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import { findNode } from './engine'
import type { DesignNode, PropValue } from './model'

const props = defineProps<{ source: DesignNode; values: PropValue[] }>()
const emit = defineEmits<{ change: [values: PropValue[]] }>()
const rows = computed(() => props.source.componentProps?.map((field) => ({
  field,
  target: findNode([props.source], field.targetId),
  value: props.values.find((item) => item.id === field.id)?.value,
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
    <div v-for="{ field, target, value } in rows" :key="field.id" class="slot-row">
      <strong class="slot-title">{{ field.name }}</strong>
      <NSwitch v-if="field.kind === 'visible'" :aria-label="'插槽显隐：' + field.name"
        :value="typeof value === 'boolean' ? value : !target?.hidden" @update:value="update(field.id, $event)" />
      <Tool class="slot-reset" :label="'重置插槽：' + field.name" :disabled="value === undefined"
        @click="update(field.id)"><IconUndo /></Tool>
      <NInput v-if="field.kind === 'text'" class="slot-input" type="textarea" size="small"
        :value="typeof value === 'string' ? value : ''" :placeholder="target?.text || '跟随源组件'"
        :input-props="{ 'aria-label': '插槽文本：' + field.name }" :maxlength="500"
        :autosize="{ minRows: 1, maxRows: 4 }" @update:value="update(field.id, $event)" />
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
