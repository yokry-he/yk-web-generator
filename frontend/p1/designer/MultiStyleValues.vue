<script setup lang="ts">
import { computed, ref } from 'vue'
import { NButton, NDropdown } from 'naive-ui'
import { IconMore } from '@arco-design/web-vue/es/icon'
import type { multiStyleRows } from './multiStyle'
import { focusProperty } from './inspectorSearch'

type Row = ReturnType<typeof multiStyleRows>[number]
const props = defineProps<{ row: Row }>()
const emit = defineEmits<{ change: [value: number | string] }>()
const group = ref<HTMLElement>()
const options = computed(() => props.row.choices.map(({ value, count }) => ({
  key: value,
  label: String(value) + (props.row.range?.unit ?? '') + ' · ' + count + ' 层',
})))
function apply(value: number | string) {
  if (!options.value.some((option) => option.key === value)) return
  // 统一后候选区会卸载，先把焦点还给该行保留的输入框。
  const scope = group.value?.parentElement
  if (scope) focusProperty(scope, { key: props.row.key, label: '批量' + props.row.label, group: '批量样式' })
  emit('change', value)
}
</script>

<template>
  <div v-if="options.length" ref="group" class="multi-values" role="group" :aria-label="row.label + '可用值'">
    <NButton v-for="item in options.slice(0, 2)" :key="item.key" size="tiny" secondary
      :aria-label="'统一' + row.label + '为 ' + item.label" @click="apply(item.key)">
      <template v-if="typeof item.key === 'string'" #icon>
        <span class="multi-value-swatch" :style="{ backgroundColor: item.key }" />
      </template>
      {{ item.label }}
    </NButton>
    <NDropdown v-if="options.length > 2" trigger="click" placement="bottom-end" :options="options.slice(2)"
      :scrollable="true" @select="apply">
      <NButton quaternary size="tiny" :aria-label="'更多' + row.label + '值'" :title="'更多' + row.label + '值'">
        <template #icon><IconMore /></template>
      </NButton>
    </NDropdown>
  </div>
</template>

<style scoped>
.multi-values {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.multi-value-swatch {
  display: block;
  width: 12px;
  height: 12px;
  flex: none;
  box-shadow: inset 0 0 0 1px var(--line);
  border-radius: 3px;
}
</style>
