<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { NButton, NTooltip } from 'naive-ui'
import { IconClose, IconUndo } from '@arco-design/web-vue/es/icon'
import { edges, lineNames, type BorderField } from './borders'
import { ranges, replaceField } from './inspector'
import type { NodeStyle } from './model'
import AppearanceNumber from './AppearanceNumber.vue'
import InspectorColor from './InspectorColor.vue'

const props = defineProps<{ values: NodeStyle; local?: NodeStyle; inherited: boolean }>()
const emit = defineEmits<{ change: [next: NodeStyle, continuous?: BorderField] }>()
const id = useId()
const index = ref(0)
const edge = computed(() => edges[index.value])
const rows = computed(() => [
  { field: edge.value.width, label: edge.value.name + '宽度' },
  { field: edge.value.line, label: edge.value.name + '线型' },
  { field: edge.value.color, label: edge.value.name + '色' },
])
const prefix = computed(() => props.inherited ? '恢复继承：' : '清除')
function change<K extends BorderField>(field: K, value: NodeStyle[K]) {
  if (props.local?.[field] === value) return
  if (value === undefined) document.getElementById(id + field)?.focus()
  emit('change', replaceField(props.local, field, value), value === undefined || field === edge.value.line ? undefined : field)
}
</script>

<template>
  <div class="edge-panel">
    <div class="edge-choices" role="group" aria-label="边框方向">
      <NButton
        v-for="(side, i) in edges" :key="side.name" size="small"
        class="edge-choice" :aria-label="side.name" :aria-pressed="i === index"
        :type="i === index ? 'primary' : 'default'" :secondary="i === index" @click="index = i"
      >
        {{ side.name[0] }} {{ values[side.width] ?? values.borderWidth ?? 0 }}
      </NButton>
    </div>
    <div
      v-for="{ field, label } in rows" :id="id + field" :key="field" class="edge-row"
      role="group" :aria-labelledby="id + field + '-label'" tabindex="-1"
    >
      <div class="edge-caption" :class="{ 'edge-local': inherited && local?.[field] !== undefined }">
        <span :id="id + field + '-label'">{{ label }}</span>
        <NTooltip v-if="local?.[field] !== undefined" :delay="250">
          <template #trigger>
            <NButton size="tiny" circle quaternary :aria-label="prefix + label" @click="change(field, undefined)">
              <template #icon><IconUndo v-if="inherited" /><IconClose v-else /></template>
            </NButton>
          </template>
          {{ prefix + label }}
        </NTooltip>
      </div>
      <AppearanceNumber
        v-if="field === edge.width" :spec="ranges.borderWidth" :label="label" :slider-label="id + field + '-label'"
        :value="values[edge.width] ?? values.borderWidth ?? 0"
        @change="change(edge.width, Math.round($event))" @clear="change(edge.width, undefined)"
      />
      <div v-else-if="field === edge.line" class="edge-choices">
        <NButton
          v-for="(name, line) in lineNames" :key="line" size="small" class="edge-choice"
          :type="(values[edge.line] ?? 'solid') === line ? 'primary' : 'default'"
          :aria-label="label + '：' + name" :aria-pressed="(values[edge.line] ?? 'solid') === line"
          @click="change(edge.line, line)"
        >{{ name }}</NButton>
      </div>
      <InspectorColor
        v-else :label="label" placeholder="跟随文字" :value="values[edge.color] ?? values.borderColor"
        @change="change(edge.color, $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.edge-panel, .edge-row, .edge-choices {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.edge-row { gap: 4px; scroll-margin-block: 72px 16px; }
.edge-choices { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.edge-choice { min-width: 0; padding: 0 2px; font-variant-numeric: tabular-nums; }
.edge-caption { display: flex; align-items: center; min-height: 24px; gap: 4px; }
.edge-local { color: var(--accent); }
.edge-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@container (max-width: 176px) {
  .edge-choices { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
