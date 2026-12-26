<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { NButton, NInput, NInputNumber, NSlider } from 'naive-ui'
import { vSliderLabel } from '../ui/sliderLabel'
import type { Command, DesignNode, Device } from './model'
import { canBatch, multiStyleCommand, multiStyleRows, type MultiField } from './multiStyle'
import InspectorSearch from './InspectorSearch.vue'
import { focusProperty, type InspectorItem } from './inspectorSearch'
import MultiStyleColor from './MultiStyleColor.vue'
import MultiStyleValues from './MultiStyleValues.vue'

const props = defineProps<{ nodes: DesignNode[]; device: Device; sources: ReadonlyMap<string, DesignNode> }>()
const emit = defineEmits<{ command: [command: Command] }>()
const id = useId()
const panel = ref<HTMLElement>()
const prefix = ref('')
const draft = ref<number | null>(null)
const rows = computed(() => multiStyleRows(props.nodes, props.device, props.sources))
const deviceLabel = computed(() => ({ desktop: '桌面端', tablet: '平板端', mobile: '移动端' })[props.device])
function searchItems(): InspectorItem[] {
  const items = rows.value.filter((row) => row.protectedCount < props.nodes.length).map(row => ({
    key: row.key, group: '批量样式', label: row.label, control: '批量' + row.label, state: row.mixed ? '混合' : '',
  }))
  return [...items, { key: 'name', group: '图层', label: '批量重命名', control: '图层名称前缀' }]
}
async function locateProperty(item: InspectorItem) {
  await nextTick()
  if (panel.value) focusProperty(panel.value, item)
}
watch([() => props.nodes, () => props.device], () => {
  prefix.value = ''
  draft.value = null
})
const name = (i: number) => prefix.value.trim() + ' ' + String(i + 1).padStart(2, '0')
function rename() {
  if (!prefix.value.trim() || !canBatch(props.nodes)) return
  emit('command', {
    type: 'batch',
    commands: props.nodes.map((n, i) => ({ type: 'patch', id: n.id, patch: { name: name(i) } })),
  })
}
function change(field: MultiField, value: number | string | null) {
  draft.value = null
  const command = multiStyleCommand(props.nodes, props.device, field, value, props.sources)
  if (command) emit('command', command)
}
</script>
<template>
  <div v-if="rows.length" ref="panel" class="batch-panel" @keydown.delete.stop>
    <InspectorSearch :key="device" class="batch-search" :items="searchItems" @locate="locateProperty" />
    <div class="batch-title">
      <strong>批量样式</strong>
      <span class="batch-example">{{ deviceLabel }} · {{ nodes.length }} 层</span>
    </div>
    <div v-for="row in rows" :key="device + row.key" class="batch-style"
      :class="{ 'batch-wide': row.key === 'opacity' || row.protectedCount }">
      <div :id="id + row.key" class="batch-label">
        {{ row.label }}
        <span v-if="row.mixed" class="batch-mixed">混合</span>
        <span v-if="row.protectedCount" class="batch-example">令牌保护 {{ row.protectedCount }} 层</span>
      </div>
      <template v-if="row.protectedCount < nodes.length">
        <div v-if="row.range" :class="{ 'batch-line': row.key === 'opacity' }">
          <NSlider v-if="row.key === 'opacity'" v-slider-label="id + row.key"
            :value="draft ?? (typeof row.value === 'number' ? row.value : 100)"
            @update:value="draft = $event" @dragend="change('opacity', draft)"
            @keyup="change('opacity', draft)" @blur="change('opacity', draft)" />
          <NInputNumber size="small" :min="row.range.min" :max="row.range.max" :step="row.range.step"
            :show-button="false" :update-value-on-input="false" :placeholder="row.placeholder"
            :value="row.key === 'opacity' && draft !== null ? draft : typeof row.value === 'number' ? row.value : null"
            :input-props="{ 'aria-label': '批量' + row.label, 'aria-describedby': id + row.key, inputmode: 'decimal' }"
            @update:value="change(row.key, $event)">
            <template #suffix>{{ row.range.unit }}</template>
          </NInputNumber>
        </div>
        <MultiStyleColor v-else :label="'批量' + row.label" :placeholder="row.placeholder"
          :value="typeof row.value === 'string' ? row.value : undefined" @change="change(row.key, $event)" />
        <MultiStyleValues v-if="row.choices.length" :row="row" @change="change(row.key, $event)" />
      </template>
    </div>
    <label for="batch-prefix" class="batch-title">批量重命名</label>
    <div class="batch-line">
      <NInput
        v-model:value="prefix"
        placeholder="图层名称前缀"
        :maxlength="52"
        :input-props="{ id: 'batch-prefix', 'aria-label': '图层名称前缀' }"
        @keyup.enter="rename"
      />
      <NButton :disabled="!prefix.trim()" @click="rename">重命名</NButton>
    </div>
    <span v-if="prefix.trim()" class="batch-example">{{ name(0) }} … {{ name(nodes.length - 1) }}</span>
  </div>
</template>
<style scoped>
.batch-panel {
  container-type: inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  color: var(--body);
  min-width: 0;
}
.batch-search { padding-block: 6px; }
.batch-title,
.batch-label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.batch-title {
  justify-content: space-between;
  border-top: 1px solid var(--line);
  padding-top: 10px;
  margin-top: 4px;
  color: var(--ink);
  font-weight: 600;
}
.batch-mixed {
  font-size: 12px;
  color: var(--accent);
}
.batch-style {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  gap: 6px;
  align-items: center;
}
.batch-wide {
  grid-template-columns: minmax(0, 1fr);
}
@container (max-width: 224px) {
  .batch-style { grid-template-columns: minmax(0, 1fr); }
}
.batch-line {
  display: grid;
  align-items: center;
  gap: 12px;
  grid-template-columns: minmax(0, 1fr) 82px;
}
.batch-example {
  font-size: 12px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
</style>
