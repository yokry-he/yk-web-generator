<script setup lang="ts">
import { computed, inject, nextTick, ref } from 'vue'
import { IconLocation, IconUndo } from '@arco-design/web-vue/es/icon'
import Tool from '../Tool.vue'
import type { DesignDoc, DesignNode } from './model'
import { instanceOverrides, overrideCount, type OverrideRow } from './instanceOverrides'
import { systemEditorKey } from './systemEditor'

const props = defineProps<{ doc: DesignDoc; node: DesignNode; source: DesignNode; locked: boolean }>()
const emit = defineEmits<{ locate: [id: string] }>()
const editor = inject(systemEditorKey, null)
const readOnly = computed(() => !editor || props.locked || !!props.node.locked || editor.locked.value)
const count = computed(() => overrideCount(props.node))
const rows = computed(() => instanceOverrides(props.doc, props.source, props.node))
const expanded = ref(false)
const summary = ref<HTMLElement>()
const list = ref<HTMLElement>()
async function reset(row: OverrideRow, index: number) {
  if (!editor || readOnly.value || !rows.value.includes(row)) return
  if (!editor.execute({ type: 'patch', id: props.node.id, patch: row.reset() })) return
  // 被移除的按钮不再接收焦点，键盘操作从相邻项继续。
  await nextTick()
  const buttons = list.value?.querySelectorAll<HTMLElement>('.diff-reset')
  const next = buttons?.[index] ?? buttons?.[index - 1] ?? summary.value
  next?.focus()
}
</script>

<template>
  <details class="diff-panel" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
    <summary ref="summary" class="diff-summary">覆盖差异 · {{ count }} 项</summary>
    <template v-if="expanded">
      <div v-if="!count" class="diff-empty" role="status">全部跟随源组件</div>
      <div v-else ref="list" class="diff-list" role="list" aria-label="实例覆盖差异">
        <div v-for="(row, index) in rows" :key="row.key" class="diff-row" role="listitem">
          <div class="diff-title">
            <strong class="diff-label">{{ row.label }}</strong>
            <Tool
              v-if="row.targetId !== source.id" :label="'定位源子层：' + row.label"
              @click="emit('locate', row.targetId)"
            ><IconLocation /></Tool>
            <Tool
              class="diff-reset" :label="'还原：' + row.label" :disabled="readOnly"
              native-focus-behavior @click="reset(row, index)"
            ><IconUndo /></Tool>
          </div>
          <div class="diff-value">当前：{{ row.current }}</div>
          <div class="diff-value diff-after">还原后：{{ row.restored }}</div>
        </div>
      </div>
    </template>
  </details>
</template>

<style scoped>
.diff-panel {
  min-width: 0;
  border-block: 1px solid var(--line);
}
.diff-summary {
  padding-block: 8px;
  font-weight: 600;
  cursor: pointer;
}
.diff-summary:focus-visible {
  outline: 2px solid var(--accent);
}
.diff-list {
  max-height: min(360px, 45vh);
  overflow: auto;
}
.diff-row {
  border-top: 1px solid var(--line);
  padding: 4px 2px 8px;
}
.diff-title {
  display: flex;
  align-items: center;
  gap: 4px;
}
.diff-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.diff-value {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.diff-after, .diff-empty {
  color: var(--muted);
}
.diff-empty {
  padding-block: 0 8px;
}
</style>
